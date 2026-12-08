import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
const rule = css.match(/(?:^|\n)\.extension-status-command\s*\{([^}]+)\}/)?.[1];

test("next-prompt suggestions form a spacious aligned card above the composer", () => {
  const shelf = css.match(/(?:^|\n)\.next-prompt-suggestions\s*\{([^}]+)\}/)?.[1];
  const inner = css.match(/\.next-prompt-suggestions-inner\s*\{([^}]+)\}/)?.[1];
  const list = css.match(/\.next-prompt-suggestions-list\s*\{([^}]+)\}/)?.[1];
  const command = css.match(/\.next-prompt-suggestion\s*\{([^}]+)\}/)?.[1];
  assert.match(shelf ?? "", /padding:\s*8px 16px 10px\s*;/);
  assert.match(inner ?? "", /max-width:\s*var\(--chat-content-max-width, 820px\)\s*;/);
  assert.match(inner ?? "", /margin:\s*0 auto\s*;/);
  assert.match(inner ?? "", /border-radius:\s*12px\s*;/);
  assert.match(list ?? "", /display:\s*grid\s*;/);
  assert.match(list ?? "", /gap:\s*6px\s*;/);
  assert.match(command ?? "", /min-height:\s*40px\s*;/);
  assert.match(command ?? "", /padding:\s*9px 12px\s*;/);
  assert.match(command ?? "", /border-radius:\s*8px\s*;/);
});

test("suggestion text uses the available width and keeps long labels readable", () => {
  const suggestionRule = css.match(/\.next-prompt-suggestion\s*\{([^}]+)\}/)?.[1];
  const textRule = css.match(/\.next-prompt-suggestion-text\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule, "base command status rule exists");
  assert.match(rule, /white-space:\s*nowrap\s*;/);
  assert.match(suggestionRule ?? "", /width:\s*100%\s*;/);
  assert.match(textRule ?? "", /overflow:\s*hidden\s*;/);
  assert.match(textRule ?? "", /text-overflow:\s*ellipsis\s*;/);
  assert.match(textRule ?? "", /white-space:\s*nowrap\s*;/);
});

test("next-prompt buttons keep a 44px hit target on coarse pointers", () => {
  const touchBlock = css.match(/@media \(pointer: coarse\)\s*\{\r?\n  \.extension-status-shelf\.has-commands[\s\S]*?\r?\n\}/)?.[0];
  const touchRule = touchBlock?.match(/\.next-prompt-suggestion\s*\{([^}]+)\}/)?.[1];
  assert.match(touchRule ?? "", /min-height:\s*44px\s*;/);
});
