import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { NextPromptSuggestions } = await jiti.import("./NextPromptSuggestions.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

function renderSuggestions(suggestions = ["Check the scheduler", "Review the tests", "Explain this error"]) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(NextPromptSuggestions, {
        state: { suggestions },
        onAccept: () => {},
      }),
    ),
  );
}

test("renders a spacious grouped suggestion card with a heading and full-text labels", () => {
  const html = renderSuggestions();
  assert.match(html, /next-prompt-suggestions-inner/);
  assert.match(html, /next-prompt-suggestions-header/);
  assert.match(html, />Suggestions</);
  assert.match(html, /next-prompt-suggestions-list/);
  assert.equal((html.match(/class="next-prompt-suggestion"/g) ?? []).length, 3);
  assert.match(html, /class="next-prompt-suggestion-text"/);
  assert.match(html, /title="Check the scheduler"/);
  assert.match(html, /aria-label="Check the scheduler"/);
  assert.match(html, /next-prompt-suggestion-arrow/);
});

test("renders nothing without suggestions", () => {
  assert.equal(renderSuggestions([]), "");
});
