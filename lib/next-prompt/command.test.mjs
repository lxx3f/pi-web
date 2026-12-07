import assert from "node:assert/strict";
import test from "node:test";
import { parseNextPromptCommand } from "./command.ts";

test("parses native next-prompt commands without confusing similar slash commands", () => {
  assert.equal(parseNextPromptCommand("/nextish"), null);
  assert.equal(parseNextPromptCommand("hello"), null);
  assert.deepEqual(parseNextPromptCommand("/next"), { kind: "command", command: { type: "next_prompt", action: "generate" } });
  assert.deepEqual(parseNextPromptCommand("/next auto"), { kind: "command", command: { type: "next_prompt", action: "auto" } });
  assert.deepEqual(parseNextPromptCommand("/next off"), { kind: "command", command: { type: "next_prompt", action: "off" } });
  assert.deepEqual(parseNextPromptCommand("/next status"), { kind: "command", command: { type: "next_prompt", action: "status" } });
  assert.deepEqual(parseNextPromptCommand("/next accept 2"), { kind: "command", command: { type: "next_prompt", action: "accept", index: 2 } });
});

test("distinguishes the model picker, default model, and explicit override", () => {
  assert.deepEqual(parseNextPromptCommand("/next model"), { kind: "model_picker" });
  assert.deepEqual(parseNextPromptCommand("/next model default"), { kind: "command", command: { type: "next_prompt", action: "model" } });
  assert.deepEqual(parseNextPromptCommand("/next model zs/zs deepseek"), { kind: "command", command: { type: "next_prompt", action: "model", provider: "zs/zs", modelId: "deepseek" } });
});

test("reports malformed input instead of sending it to the model", () => {
  assert.equal(parseNextPromptCommand("/next nope").kind, "error");
  assert.equal(parseNextPromptCommand("/next accept 0").kind, "error");
  assert.equal(parseNextPromptCommand("/next model only-provider").kind, "error");
});
