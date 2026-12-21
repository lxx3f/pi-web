import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { NextPromptService } = await jiti.import("./service.ts");

const currentModel = { provider: "test", id: "current", api: "test-api" };

function assistantResponse(text, stopReason = "stop") {
  return {
    role: "assistant",
    content: text ? [{ type: "text", text }] : [],
    stopReason,
    timestamp: 1,
  };
}

function assistantEntry(stopReason = "stop", id = "assistant-1") {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: "2026-12-07T00:00:00.000Z",
    message: assistantResponse("The implementation is ready", stopReason),
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeService(options = {}) {
  const calls = [];
  const states = [];
  const complete = options.complete ?? (async () => assistantResponse("Run the tests\nInspect the diff\nCommit the changes"));
  const modelRuntime = {
    getModel: (provider, modelId) => {
      if (options.modelError) throw options.modelError;
      return options.models?.[`${provider}/${modelId}`];
    },
    streamSimple: (model, context, requestOptions) => {
      const call = { model, context, options: requestOptions };
      calls.push(call);
      return { result: () => complete(call) };
    },
  };
  const service = new NextPromptService({
    sessionId: "session-1",
    getEntries: options.getEntries ?? (() => options.entries ?? [assistantEntry()]),
    getCurrentModel: () => options.currentModel === undefined ? currentModel : options.currentModel,
    getDefaultModel: options.getDefaultModel ?? (() => undefined),
    modelRuntime,
    isIdle: options.isIdle ?? (() => true),
    publish: (state) => states.push(structuredClone(state)),
  });
  return { service, calls, states };
}

test("automatic prediction defaults to enabled with an idle public state", () => {
  const { service } = makeService();
  assert.deepEqual(service.getState(), {
    autoEnabled: true,
    status: "idle",
    suggestions: [],
    modelOverride: undefined,
    error: undefined,
  });
});

test("successful generation publishes three suggestions without changing session entries", async () => {
  const entries = [assistantEntry()];
  const snapshot = structuredClone(entries);
  const { service, calls, states } = makeService({ entries });
  const result = await service.generate();
  assert.deepEqual(result, {
    status: "ok",
    suggestions: ["Run the tests", "Inspect the diff", "Commit the changes"],
  });
  assert.equal(service.getState().status, "ready");
  assert.deepEqual(service.getState().suggestions, result.suggestions);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.sessionId, "session-1");
  assert.equal(calls[0].options.maxTokens, 512);
  assert.equal(calls[0].options.reasoning, "minimal");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.match(calls[0].context.systemPrompt, /exactly three distinct/);
  assert.deepEqual(entries, snapshot);
  assert.deepEqual(states.map((state) => state.status), ["generating", "ready"]);
});

test("models that reject minimal reasoning retry with low reasoning", async () => {
  let attempts = 0;
  const { service, calls } = makeService({
    complete: async () => {
      attempts += 1;
      if (attempts === 1) return {
        ...assistantResponse("", "error"),
        errorMessage: "This model supports thinking_effort values: low, medium, high, max (value=minimal)",
      };
      return assistantResponse("Run the tests");
    },
  });
  const result = await service.generate();
  assert.equal(result.status, "ok");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.reasoning, "minimal");
  assert.equal(calls[1].options.reasoning, "low");
});

test("a rejected reasoning_effort retries with low reasoning", async () => {
  let attempts = 0;
  const { service, calls } = makeService({
    complete: async () => {
      attempts += 1;
      if (attempts === 1) return {
        ...assistantResponse("", "error"),
        errorMessage: `400: {"message":"litellm.BadRequestError: OpenAIException - DeepSeek V4.1 reasoning_effort must be low, high, xhigh, max, or an integer within [1, 100] in chat_template_kwargs\n\nLiteLLM: model group 'zs/deepseek' failed with the error above. No fallback was attempted.","type":"BadRequestError","param":"reasoning_effort","code":"400"}`,
      };
      return assistantResponse("Run the tests");
    },
  });
  const result = await service.generate();
  assert.equal(result.status, "ok");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.reasoning, "low");
});

test("model overrides resolve virtual models through the runtime at generation time", async () => {
  const virtualModel = { provider: "test", id: "auto", api: "pi-virtual" };
  const { service, calls } = makeService({ models: { "test/auto": virtualModel } });
  assert.deepEqual(service.setModel("test", "auto"), { status: "ok" });
  const result = await service.generate();
  assert.equal(result.status, "ok");
  assert.equal(calls[0].model, virtualModel);
  assert.deepEqual(service.getState().modelOverride, { provider: "test", modelId: "auto" });
  service.setModel();
  assert.equal(service.getState().modelOverride, undefined);
});

test("missing or unavailable models do not call the provider", async () => {
  const missing = makeService({ currentModel: null });
  assert.equal((await missing.service.generate()).status, "no-model");
  assert.equal(missing.calls.length, 0);
});

test("an unavailable override falls back to the global default, then the session model", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const withDefault = makeService({ models: { "test/cheap": cheap }, getDefaultModel: () => ({ provider: "test", modelId: "cheap" }) });
  withDefault.service.setModel("test", "missing");
  assert.equal((await withDefault.service.generate()).status, "ok");
  assert.equal(withDefault.calls[0].model, cheap);

  const withSession = makeService({ models: {} });
  withSession.service.setModel("test", "missing");
  assert.equal((await withSession.service.generate()).status, "ok");
  assert.equal(withSession.calls[0].model, currentModel);

  const unavailable = makeService({ models: {}, currentModel: null });
  unavailable.service.setModel("test", "missing");
  assert.equal((await unavailable.service.generate()).status, "no-model");
  assert.equal(unavailable.calls.length, 0);

  const throwing = makeService({ modelError: new Error("model catalog unavailable") });
  throwing.service.setModel("test", "broken");
  assert.equal((await throwing.service.generate()).status, "ok");
  assert.equal(throwing.calls[0].model, currentModel);
});

test("the global default prediction model is used when no session override is set", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const { service, calls } = makeService({ models: { "test/cheap": cheap }, getDefaultModel: () => ({ provider: "test", modelId: "cheap" }) });
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, cheap);
});

test("a session override beats the global default", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const chosen = { provider: "test", id: "chosen", api: "test-api" };
  const { service, calls } = makeService({
    models: { "test/cheap": cheap, "test/chosen": chosen },
    getDefaultModel: () => ({ provider: "test", modelId: "cheap" }),
  });
  service.setModel("test", "chosen");
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, chosen);
});

test("an unavailable global default falls back to the session model", async () => {
  const { service, calls } = makeService({ models: {}, getDefaultModel: () => ({ provider: "test", modelId: "gone" }) });
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, currentModel);
});

test("the global default is read fresh on each generation", async () => {
  const first = { provider: "test", id: "first", api: "test-api" };
  const second = { provider: "test", id: "second", api: "test-api" };
  let current = "first";
  const { service, calls } = makeService({
    models: { "test/first": first, "test/second": second },
    getDefaultModel: () => ({ provider: "test", modelId: current }),
  });
  assert.equal((await service.generate()).status, "ok");
  current = "second";
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, first);
  assert.equal(calls[1].model, second);
});

test("missing context and an unsuccessful last assistant do not call the provider", async () => {
  for (const entries of [[], [assistantEntry("error")], [assistantEntry("aborted")]]) {
    const { service, calls } = makeService({ entries });
    assert.equal((await service.generate()).status, "no-context");
    assert.equal(calls.length, 0);
  }
});

for (const [stopReason, expected] of [["error", "error"], ["aborted", "stale"], ["length", "empty"], ["toolUse", "empty"]]) {
  test(`resolved prediction ${stopReason} responses never publish partial text`, async () => {
    const { service } = makeService({
      complete: async () => ({
        ...assistantResponse("Partial suggestion", stopReason),
        errorMessage: stopReason === "error" ? "provider failed" : undefined,
      }),
    });
    const result = await service.generate();
    assert.equal(result.status, expected);
    assert.deepEqual(service.getState().suggestions, []);
  });
}

test("provider rejection and empty output produce contained results", async () => {
  const rejected = makeService({ complete: async () => { throw new Error("provider unavailable"); } });
  assert.deepEqual(await rejected.service.generate(), { status: "error", message: "provider unavailable" });
  assert.equal(rejected.service.getState().status, "error");

  const empty = makeService({ complete: async () => assistantResponse("") });
  assert.equal((await empty.service.generate()).status, "empty");
  assert.equal(empty.service.getState().status, "idle");
});

test("concurrent generation returns busy and only one request runs", async () => {
  const pending = deferred();
  const { service, calls } = makeService({ complete: () => pending.promise });
  const first = service.generate();
  assert.equal((await service.generate()).status, "busy");
  assert.equal(calls.length, 1);
  pending.resolve(assistantResponse("Inspect the diff"));
  assert.equal((await first).status, "ok");
});

test("invalidation aborts pending work, clears suggestions, and discards late results", async () => {
  const pending = deferred();
  const { service, calls } = makeService({ complete: () => pending.promise });
  const generation = service.generate();
  service.invalidate();
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(service.getState().status, "idle");
  pending.resolve(assistantResponse("Stale suggestion"));
  assert.equal((await generation).status, "stale");
  assert.deepEqual(service.getState().suggestions, []);
});

test("an abort-insensitive old provider cannot clear or overwrite a fresh generation", async () => {
  const pending = deferred();
  let request = 0;
  const { service } = makeService({
    complete: () => ++request === 1 ? pending.promise : Promise.resolve(assistantResponse("Fresh suggestion")),
  });
  const stale = service.generate();
  service.invalidate();
  const fresh = await service.generate();
  pending.resolve(assistantResponse("Stale suggestion"));
  assert.equal((await stale).status, "stale");
  assert.equal(fresh.status, "ok");
  assert.deepEqual(service.getState().suggestions, ["Fresh suggestion"]);
});

test("a newer assistant turn invalidates a prediction based on the old transcript", async () => {
  let entries = [assistantEntry("stop", "assistant-a")];
  const pending = deferred();
  const { service } = makeService({ getEntries: () => entries, complete: () => pending.promise });
  const generation = service.generate();
  entries = [assistantEntry("stop", "assistant-b")];
  pending.resolve(assistantResponse("Old suggestion"));
  assert.equal((await generation).status, "stale");
  assert.deepEqual(service.getState().suggestions, []);
});

test("settled replaces a busy old-context prediction with a fresh automatic one", async () => {
  let entries = [assistantEntry("stop", "assistant-a")];
  const requests = [];
  const { service, calls } = makeService({
    getEntries: () => entries,
    complete: () => {
      const pending = deferred();
      requests.push(pending);
      return pending.promise;
    },
  });
  service.handleSettled(false);
  assert.equal(calls.length, 1);
  entries = [assistantEntry("stop", "assistant-b")];
  service.handleSettled(false);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.signal.aborted, true);
  requests[1].resolve(assistantResponse("Fresh suggestion"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(service.getState().status, "ready");
  assert.deepEqual(service.getState().suggestions, ["Fresh suggestion"]);
  requests[0].resolve(assistantResponse("Old suggestion"));
});

test("a non-idle session makes a completed result stale", async () => {
  const { service } = makeService({ isIdle: () => false });
  assert.equal((await service.generate()).status, "stale");
  assert.equal(service.getState().status, "idle");
});

test("accept returns the complete selected text exactly once and clears public suggestions", async () => {
  const { service } = makeService();
  await service.generate();
  assert.equal(service.accept(1), "Run the tests");
  assert.deepEqual(service.getState().suggestions, []);
  assert.equal(service.accept(1), null);
});

test("opening an idle session automatically generates once for the latest assistant", async () => {
  const { service, calls } = makeService();
  assert.equal(service.handleSessionOpen(), undefined);
  assert.equal(calls.length, 1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(service.getState().status, "ready");
  service.handleSessionOpen();
  assert.equal(calls.length, 1);
});

test("opening does not generate while busy, aborted, disabled, or without a completed assistant", async () => {
  const busy = makeService({ isIdle: () => false });
  busy.service.handleSessionOpen();
  assert.equal(busy.calls.length, 0);

  const aborted = makeService({ entries: [assistantEntry("aborted")] });
  aborted.service.handleSessionOpen();
  assert.equal(aborted.calls.length, 0);

  const disabled = makeService();
  disabled.service.setAuto(false);
  disabled.service.handleSessionOpen();
  assert.equal(disabled.calls.length, 0);

  const empty = makeService({ entries: [] });
  empty.service.handleSessionOpen();
  assert.equal(empty.calls.length, 0);
});

test("accepting a suggestion does not cause the next state read to regenerate it", async () => {
  const { service, calls } = makeService();
  service.handleSessionOpen();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(service.accept(1), "Run the tests");
  service.handleSessionOpen();
  assert.equal(calls.length, 1);
});

test("settled automatic generation is detached and respects abort and auto off", async () => {
  const pending = deferred();
  const { service, calls } = makeService({ complete: () => pending.promise });
  assert.equal(service.handleSettled(false), undefined);
  assert.equal(calls.length, 1);
  assert.equal(service.getState().status, "generating");
  assert.equal(service.handleSettled(true), undefined);
  assert.equal(calls.length, 1);
  service.setAuto(false);
  assert.equal(calls[0].options.signal.aborted, true);
  service.handleSettled(false);
  assert.equal(calls.length, 1);
  pending.resolve(assistantResponse("Late suggestion"));
  await Promise.resolve();
});

test("dispose invalidates pending work and prevents future generation", async () => {
  const pending = deferred();
  const { service, calls } = makeService({ complete: () => pending.promise });
  const generation = service.generate();
  service.dispose();
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal((await service.generate()).status, "stale");
  pending.resolve(assistantResponse("Late suggestion"));
  assert.equal((await generation).status, "stale");
});
