import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("renders next-prompt suggestions above the composer and all other extension UI below", () => {
  const above = source.indexOf('        <ExtensionStatusBar\n          className="next-prompt-suggestions"');
  const input = source.indexOf("        {chatInputElement}", above);
  const below = source.indexOf("        <ExtensionStatusBar\n          statuses={footerExtensionStatuses}", input);

  assert.ok(above !== -1, "above-editor suggestion bar exists");
  assert.ok(input > above, "suggestion bar precedes the composer");
  assert.ok(below > input, "footer status bar follows the composer");
  assert.match(source.slice(above, input), /statuses=\{nextPromptStatuses\}/);
  assert.doesNotMatch(source.slice(above, input), /widgets=/);
  assert.match(source.slice(below), /widgets=\{extensionWidgets\}/);
});
