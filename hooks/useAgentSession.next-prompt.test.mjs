import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./useAgentSession.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("tracks native next-prompt snapshots and SSE events", () => {
  assert.match(source, /NextPromptPublicState/);
  assert.match(source, /case "next_prompt_state"/);
  assert.match(source, /setNextPrompt\(event\.state\)/);
  assert.match(source, /setNextPrompt\(liveState\.nextPrompt/);
});

test("native command results use the same notices as other builtin commands", () => {
  assert.match(source, /if \(\/\^\\\/next[\s\S]*?return complete\(await onNextPromptCommandRef\.current\(text\)\);/);
});

test("maps native generation and model failures to visible command results", () => {
  assert.match(source, /case "busy": return "Next prompt is already generating"/);
  assert.match(source, /case "no-context": return result\.message/);
  assert.match(source, /result\?\.status === "error"/);
  assert.match(source, /result\?\.status === "no-model"/);
  assert.match(source, /result\?\.modelOverride/);
  assert.match(source, /if \(!result\?\.text\) return \{ handled: true, error:/);
});

test("routes native commands and inserts accepted text without sending, replacing, or adding a separator", () => {
  assert.match(source, /handleNextPromptCommand/);
  assert.match(source, /type: "next_prompt"/);
  assert.match(source, /action: "accept"/);
  assert.match(source, /chatInputRef\.current\?\.pasteText\(result\.text\)/);
  assert.doesNotMatch(source, /chatInputRef\.current\?\.(?:insertText|setText)\(result\.text\)/);
  assert.match(source, /sessionIdRef\.current !== sid/);
  assert.match(source, /sessionHookMountedRef\.current/);
  assert.match(source, /onNextPromptCommandRef/);
});
