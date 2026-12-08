import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { SchedulerSessionAdapter } = await jiti.import("./session.ts");

function job(overrides = {}) {
  return {
    id: "job-1", name: "Test", prompt: "Run the scheduled check", sessionId: "session-1",
    cwd: "C:/work", kind: "once", timeZone: "UTC", enabled: true, skippedCount: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...overrides,
  };
}
function execution() {
  return { id: "exec-1", jobId: "job-1", status: "running", trigger: "schedule", dueAt: new Date().toISOString() };
}
function fakeWrapper() {
  let listener;
  const commands = [];
  return {
    sessionId: "session-1", sessionFile: "C:/session.jsonl", commands,
    onEvent(fn) { listener = fn; return () => { listener = undefined; }; },
    async send(command) { commands.push(command); return {}; },
    emit(event) { listener?.(event); },
  };
}

test("reuses the selected wrapper, queues its prompt, and registers liveness until prompt_done", async () => {
  const wrapper = fakeWrapper();
  let liveness;
  let released = false;
  const adapter = new SchedulerSessionAdapter({
    getSession: (id) => id === "session-1" ? wrapper : undefined,
    startSession: () => { throw new Error("must reuse existing wrapper"); },
    registerLiveness(provider) { liveness = provider; return () => { released = true; }; },
  });
  const pending = adapter.submit(job(), execution());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(wrapper.commands, [{ type: "prompt", message: "Run the scheduled check", promptId: "exec-1" }]);
  assert.equal(liveness.sessionId, "session-1");
  assert.equal(liveness.isActive(), true);
  wrapper.emit({ type: "agent_settled" }); // An earlier busy run is not this prompt's completion.
  wrapper.emit({ type: "prompt_done", promptId: "exec-1" });
  assert.deepEqual(await pending, { sessionId: "session-1" });
  assert.equal(liveness.isActive(), false);
  assert.equal(released, true);
  await adapter.dispose();
});

test("ignores prompt events from an older run until this execution completes", async () => {
  const wrapper = fakeWrapper();
  const adapter = new SchedulerSessionAdapter({ getSession: () => wrapper, registerLiveness: () => () => {} });
  const pending = adapter.submit(job(), execution());
  let settled = false;
  void pending.finally(() => { settled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  wrapper.emit({ type: "prompt_done", promptId: "older-prompt" });
  wrapper.emit({ type: "prompt_error", promptId: "older-prompt", errorMessage: "old failure" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  wrapper.emit({ type: "prompt_done", promptId: "exec-1" });
  assert.deepEqual(await pending, { sessionId: "session-1" });
});

test("cancels a submission while its session is still starting, without prompting later", async () => {
  const wrapper = fakeWrapper();
  let resolveStart;
  let liveness;
  const adapter = new SchedulerSessionAdapter({
    getSession: () => undefined,
    resolvePath: async () => "C:/stored.jsonl",
    startSession: () => new Promise((resolve) => { resolveStart = () => resolve({ session: wrapper, realSessionId: wrapper.sessionId }); }),
    registerLiveness(provider) { liveness = provider; return () => {}; },
  });
  const pending = adapter.submit(job(), execution());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(liveness.isActive(), true);
  assert.equal(adapter.cancel("exec-1"), true);
  resolveStart();
  await assert.rejects(pending, /cancelled/i);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(wrapper.commands.some((command) => command.type === "prompt"), false);
});

test("reopens the stored session path with its cwd and exact model, without fallback", async () => {
  const wrapper = fakeWrapper();
  let startArgs;
  const adapter = new SchedulerSessionAdapter({
    getSession: () => undefined,
    resolvePath: async (id) => id === "session-1" ? "C:/stored.jsonl" : null,
    startSession: async (...args) => { startArgs = args; return { session: wrapper, realSessionId: wrapper.sessionId }; },
    registerLiveness: () => () => {},
  });
  const pending = adapter.submit(job({ modelProvider: "zs", modelId: "kimi" }), execution());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(startArgs[0], "session-1");
  assert.equal(startArgs[1], "C:/stored.jsonl");
  assert.equal(startArgs[2], "C:/work");
  assert.deepEqual(startArgs[3], { allowInitialModelFallback: false });
  assert.deepEqual(wrapper.commands, [
    { type: "set_model", provider: "zs", modelId: "kimi" },
    { type: "prompt", message: "Run the scheduled check", promptId: "exec-1" },
  ]);
  wrapper.emit({ type: "prompt_done", promptId: "exec-1" });
  await pending;
});

test("applies a model override to an already open session before prompting", async () => {
  const wrapper = fakeWrapper();
  const adapter = new SchedulerSessionAdapter({ getSession: () => wrapper, registerLiveness: () => () => {} });
  const pending = adapter.submit(job({ modelProvider: "zs", modelId: "deepseek" }), execution());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(wrapper.commands, [
    { type: "set_model", provider: "zs", modelId: "deepseek" },
    { type: "prompt", message: "Run the scheduled check", promptId: "exec-1" },
  ]);
  wrapper.emit({ type: "prompt_done", promptId: "exec-1" });
  await pending;
});

test("fails missing sessions, prompt errors, aborted runs, and unavailable models", async () => {
  const missing = new SchedulerSessionAdapter({ getSession: () => undefined, resolvePath: async () => null });
  await assert.rejects(missing.submit(job(), execution()), /Session not found/);

  const wrapper = fakeWrapper();
  const adapter = new SchedulerSessionAdapter({ getSession: () => wrapper, registerLiveness: () => () => {} });
  const failed = adapter.submit(job(), execution());
  await new Promise((resolve) => setImmediate(resolve));
  wrapper.emit({ type: "prompt_error", promptId: "exec-1", errorMessage: "Model is not available" });
  await assert.rejects(failed, /Model is not available/);

  const aborted = adapter.submit(job(), { ...execution(), id: "exec-2" });
  await new Promise((resolve) => setImmediate(resolve));
  wrapper.emit({ type: "prompt_done", promptId: "exec-2", aborted: true });
  await assert.rejects(aborted, /aborted/);
});

test("dispose rejects pending submissions and releases liveness without destroying the user's session", async () => {
  const wrapper = fakeWrapper();
  let released = false;
  const adapter = new SchedulerSessionAdapter({
    getSession: () => wrapper,
    registerLiveness: () => () => { released = true; },
  });
  const pending = adapter.submit(job(), execution());
  await new Promise((resolve) => setImmediate(resolve));
  await adapter.dispose();
  await assert.rejects(pending, /Scheduler stopped/);
  assert.equal(released, true);
  await assert.rejects(adapter.submit(job(), execution()), /Scheduler is stopped/);
});
