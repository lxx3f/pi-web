import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("renders native next-prompt suggestions above the composer and all extension UI below", () => {
  const above = source.indexOf("        <NextPromptSuggestions");
  const input = source.indexOf("        {chatInputElement}", above);
  const below = source.indexOf("        <ExtensionStatusBar", input);
  assert.ok(above !== -1, "native above-editor suggestion bar exists");
  assert.ok(input > above, "suggestions precede the composer");
  assert.ok(below > input, "footer status bar follows the composer");
  assert.match(source.slice(above, input), /state=\{nextPrompt\}/);
  assert.match(source.slice(below), /statuses=\{extensionStatuses\}/);
  assert.match(source.slice(below), /widgets=\{extensionWidgets\}/);
  assert.doesNotMatch(source, /partitionNextPromptStatuses/);
});
