import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
const rule = css.match(/(?:^|\n)\.extension-status-command\s*\{([^}]+)\}/)?.[1];

test("next-prompt suggestions form a compact aligned row above the composer", () => {
  const shelf = css.match(/\.extension-status-shelf\.next-prompt-suggestions\s*\{([^}]+)\}/)?.[1];
  const line = css.match(/\.next-prompt-suggestions \.extension-status-line\s*\{([^}]+)\}/)?.[1];
  const text = css.match(/\.next-prompt-suggestions \.extension-status-text\s*\{([^}]+)\}/)?.[1];
  const command = css.match(/\.next-prompt-suggestions \.extension-status-command\s*\{([^}]+)\}/)?.[1];
  assert.match(shelf ?? "", /border-top:\s*0\s*;/);
  assert.match(shelf ?? "", /padding:\s*4px 16px\s*;/);
  assert.match(line ?? "", /max-width:\s*var\(--chat-content-max-width, 820px\)\s*;/);
  assert.match(line ?? "", /margin:\s*0 auto\s*;/);
  assert.match(text ?? "", /gap:\s*6px\s*;/);
  assert.match(command ?? "", /border-radius:\s*6px\s*;/);
});

test("only next-prompt buttons ellipsize long labels without forcing short labels wide", () => {
  const suggestionRule = css.match(/\.next-prompt-suggestions \.extension-status-command\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule, "base command status rule exists");
  assert.match(rule, /white-space:\s*nowrap\s*;/);
  assert.doesNotMatch(rule, /max-width|overflow|text-overflow/);
  assert.match(suggestionRule ?? "", /max-width:\s*320px\s*;/);
  assert.match(suggestionRule ?? "", /overflow:\s*hidden\s*;/);
  assert.match(suggestionRule ?? "", /text-overflow:\s*ellipsis\s*;/);
  assert.doesNotMatch(suggestionRule ?? "", /(?:^|;)\s*width:\s*320px\s*;/);
});

test("next-prompt buttons keep a 44px hit target on coarse pointers", () => {
  const touchBlock = css.match(/@media \(pointer: coarse\)\s*\{\r?\n  \.extension-status-shelf\.has-commands[\s\S]*?\r?\n\}/)?.[0];
  const touchRule = touchBlock?.match(/\.next-prompt-suggestions \.extension-status-command\s*\{([^}]+)\}/)?.[1];
  assert.match(touchRule ?? "", /min-height:\s*44px\s*;/);
});
