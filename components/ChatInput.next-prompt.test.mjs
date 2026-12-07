import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./ChatInput.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("routes native next-prompt commands before built-in or extension commands", () => {
  assert.match(source, /parseNextPromptCommand/);
  assert.match(source, /onNextPromptCommand/);
  assert.ok(source.indexOf("parseNextPromptCommand(msg)") < source.indexOf("runLockedBuiltinCommand(msg,"));
});

test("uses the notice-producing built-in command path for non-picker next commands", () => {
  assert.match(source, /return await onBuiltinCommand\?\.\(msg\) \?\? \{ handled: false \}/);
  assert.doesNotMatch(source, /return await onNextPromptCommand\?\.\(msg\)/);
  assert.match(source, /\(onBuiltinCommand \?\? onNextPromptCommand\)\?\.\(`\/next model/);
  assert.match(source, /\(onBuiltinCommand \?\? onNextPromptCommand\)\?\.\("\/next model default"\)/);
  assert.match(source, /if \(parsed\.kind === "error"\)[\s\S]*?return await onBuiltinCommand\?\.\(msg\)/);
});

test("opens a dedicated model picker for bare /next model", () => {
  assert.match(source, /kind === "model_picker"/);
  assert.match(source, /setNextPromptModelOpen\(true\)/);
  assert.match(source, /open=\{nextPromptModelOpen \? true : undefined\}/);
  assert.match(source, /nextPrompt\?\.modelOverride/);
  assert.match(source, /\/next model default/);
});
