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

function harness(options = {}) {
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
    handleSessionOpen: () => calls.push(["open"]),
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
    ...options,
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

test("opening an idle session triggers automatic prediction from get_state", async () => {
  const { wrapper, calls } = harness();
  try {
    await wrapper.send({ type: "get_state" });
    assert.deepEqual(calls, [["open"]]);
  } finally { wrapper.destroy(); }
});

test("opening a busy or disabled session does not trigger prediction", async () => {
  const busy = harness();
  try {
    busy.wrapper.pendingPromptCount = 1;
    await busy.wrapper.send({ type: "get_state" });
    assert.deepEqual(busy.calls, []);
  } finally { busy.wrapper.destroy(); }

  const disabled = harness({ nextPromptEnabled: false });
  try {
    await disabled.wrapper.send({ type: "get_state" });
    assert.deepEqual(disabled.calls, []);
  } finally { disabled.wrapper.destroy(); }
});

test("settled starts detached prediction and emits native state", async () => {
  const { wrapper, service, events, calls, pending, emit } = harness();
  let release;
  service.pending = new Promise((resolve) => { release = resolve; });
  try {
    emit({ type: "agent_settled", aborted: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, [["settled", false]]);
    assert.equal(events.at(-1).type, "agent_settled");
    release();
    await service.pending;
  } finally { pending.resolve(); wrapper.destroy(); }
});

test("settled prediction waits until the prompt admission releases its busy count", async () => {
  const { wrapper, calls, emit } = harness();
  try {
    wrapper.pendingPromptCount = 1;
    emit({ type: "agent_settled", aborted: false });
    assert.deepEqual(calls, []);
    wrapper.pendingPromptCount = 0;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, [["settled", false]]);
  } finally { wrapper.destroy(); }
});

test("chat-only wrappers do not automatically predict", async () => {
  const { wrapper, calls, emit } = harness({ nextPromptEnabled: false });
  try {
    emit({ type: "agent_settled", aborted: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, []);
  } finally { wrapper.destroy(); }
});

test("direct subagent wrappers do not automatically predict", async () => {
  const { wrapper, calls, emit } = harness({ nextPromptEnabled: false });
  try {
    emit({ type: "agent_settled", aborted: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, []);
  } finally { wrapper.destroy(); }
});

test("settled does not predict while a child run is unsettled", async () => {
  const previous = globalThis.__piSubagentRuns;
  globalThis.__piSubagentRuns = new Map([["child-1", { run: { sessionId: "child-1", parentSessionId: "session-1" } }]]);
  const { wrapper, calls, emit } = harness();
  try {
    emit({ type: "agent_settled", aborted: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, []);
  } finally {
    wrapper.destroy();
    if (previous === undefined) delete globalThis.__piSubagentRuns;
    else globalThis.__piSubagentRuns = previous;
  }
});

test("prompt invalidates and destroy disposes", async () => {
  const { wrapper, calls } = harness();
  try {
    await wrapper.send({ type: "prompt", message: "hello" });
    assert.equal(calls[0], "invalidate");
  } finally { wrapper.destroy(); }
  assert.ok(calls.includes("dispose"));
});
