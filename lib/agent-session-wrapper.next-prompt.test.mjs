import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { AgentSessionWrapper } = await jiti.import("./agent-session-wrapper.ts");

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function harness() {
  const events = [];
  const calls = [];
  const pending = deferred();
  let listener;
  const service = {
    getState: () => ({ autoEnabled: true, status: "ready", suggestions: ["one"], modelOverride: null, error: null }),
    generate: async () => { calls.push("generate"); return { kind: "ok", suggestions: ["one"] }; },
    setAuto: (value) => calls.push(["auto", value]),
    setModel: async (provider, modelId) => calls.push(["model", provider, modelId]),
    accept: (index) => index === 1 ? "one" : null,
    invalidate: () => calls.push("invalidate"),
    handleSettled: (aborted) => calls.push(["settled", aborted]),
    dispose: () => calls.push("dispose"),
    pending: pending.promise,
  };
  const inner = {
    sessionId: "session-1", sessionFile: "", model: { provider: "p", id: "m" },
    agent: { state: { thinkingLevel: "medium", systemPrompt: "" } },
    sessionManager: { getCwd: () => process.cwd(), getBranch: () => [], getEntries: () => [], getSessionName: () => "test" },
    settingsManager: { getShellPath: () => process.env.ComSpec || "cmd.exe" },
    isStreaming: false, isCompacting: false, isBashRunning: false, pendingMessageCount: 0,
    autoCompactionEnabled: true, autoRetryEnabled: true,
    getContextUsage: () => null, getSteeringMessages: () => [], getFollowUpMessages: () => [],
    getAllTools: () => [], getActiveToolNames: () => [],
    subscribe: (callback) => { listener = callback; return () => {}; },
    extensionRunner: { hasExtensions: false, getPendingMessages: () => [] },
    prompt: async () => {},
    dispose: () => calls.push("inner-dispose"),
  };
  const wrapper = new AgentSessionWrapper(inner, {
    sessionId: "session-1", cwd: process.cwd(), sessionFile: "", chatOnly: false,
    nextPromptService: service,
  });
  wrapper.onEvent((event) => events.push(event));
  wrapper.start();
  return { wrapper, service, events, calls, pending, emit: (event) => listener(event) };
}

test("native commands bypass extension waiting and accept returns text", async () => {
  const { wrapper, calls } = harness();
  try {
    const accepted = await wrapper.send({ type: "next_prompt", action: "accept", index: 1 });
    assert.deepEqual(accepted, { text: "one" });
    await wrapper.send({ type: "next_prompt", action: "off" });
    assert.deepEqual(calls.at(-1), ["auto", false]);
    await wrapper.send({ type: "next_prompt", action: "model", provider: "p", modelId: "m2" });
    assert.deepEqual(calls.at(-1), ["model", "p", "m2"]);
  } finally { wrapper.destroy(); }
});

test("get_state includes a native snapshot", async () => {
  const { wrapper } = harness();
  try {
    const state = await wrapper.send({ type: "get_state" });
    assert.equal(state.nextPrompt.suggestions[0], "one");
  } finally { wrapper.destroy(); }
});

test("settled starts detached prediction and emits native state", async () => {
  const { wrapper, service, events, calls, pending, emit } = harness();
  let release;
  service.pending = new Promise((resolve) => { release = resolve; });
  try {
    emit({ type: "agent_settled", aborted: false });
    assert.deepEqual(calls, [["settled", false]]);
    assert.equal(events.at(-1).type, "agent_settled");
    release();
    await service.pending;
  } finally { pending.resolve(); wrapper.destroy(); }
});

test("prompt invalidates and destroy disposes", async () => {
  const { wrapper, calls } = harness();
  try {
    await wrapper.send({ type: "prompt", message: "hello" });
    assert.equal(calls[0], "invalidate");
  } finally { wrapper.destroy(); }
  assert.ok(calls.includes("dispose"));
});
