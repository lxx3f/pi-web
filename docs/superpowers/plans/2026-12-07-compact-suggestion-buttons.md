# Compact Suggestion Buttons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Constrain command-status button width without losing full suggestion text, and make next-prompt suggestions concise and conversational.

**Architecture:** The pi-web fork owns presentation: a CSS maximum width and ellipsis on existing command-status buttons, plus explicit partitioning that renders only next-prompt acceptance commands above the composer. Other extension statuses and widgets remain in the footer. The separate Pi extension owns generation wording and preserves complete suggestion strings for tooltips and acceptance.

**Tech Stack:** Next.js 16, React 19, CSS, Node test runner, TypeScript Pi extension.

**Spec:** `docs/superpowers/specs/2026-12-07-compact-suggestion-buttons.md`

## Global Constraints

- Maximum button width is exactly `320px`; full `title` and `aria-label` remain unchanged.
- Do not truncate accepted suggestion text.
- Keep the existing three-suggestion output contract and conversation-language matching.
- No unrelated WebUI changes.

## Review Focus

- Long CJK and Latin labels: width stays at most 320px while overflow is hidden with an ellipsis; browser check in Task 1.
- Full label and command remain available to hover and accessibility; existing component test in Task 1.
- Short labels do not grow to 320px; `max-width`, not `width`, pinned in Task 1.
- Suggestions remain useful despite more casual wording; browser inspection in Task 2.
- Accepted text remains complete; existing extension acceptance tests in Task 2.

---

### Task 1: Constrain command-status buttons

**Files:**
- Create: `app/extension-status-css.test.mjs`
- Modify: `app/globals.css` (`.extension-status-command`)
- Test: `components/ExtensionStatusBar.test.mjs`

**Interfaces:**
- Consumes: existing `.extension-status-command` buttons and their full `title`/`aria-label`.
- Produces: visual ellipsis without changing component or extension APIs.

- [ ] **Step 1: Write the failing CSS regression test**

Read `app/globals.css`, extract the `.extension-status-command` rule, and assert it contains `max-width: 320px`, `overflow: hidden`, `text-overflow: ellipsis`, and `white-space: nowrap`.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --experimental-strip-types --test app/extension-status-css.test.mjs`
Expected: missing `max-width: 320px`, `overflow: hidden`, and `text-overflow: ellipsis` assertions fail.

- [ ] **Step 3: Add the minimal CSS declarations**

Add only the three missing declarations to `.extension-status-command`; retain its existing nowrap rule.

- [ ] **Step 4: Verify targeted tests and build**

Run: `node --experimental-strip-types --test app/extension-status-css.test.mjs components/ExtensionStatusBar.test.mjs && npm run build`
Expected: tests pass and production build succeeds.

- [ ] **Step 5: Browser-check long and short labels**

Run the fork on an isolated port. For a long command label, assert computed `maxWidth === "320px"`, `clientWidth <= 320`, `scrollWidth > clientWidth`, and full text remains in `title`. Assert a short label remains narrower than 320px.

- [ ] **Step 6: Commit**

```bash
git add app/globals.css app/extension-status-css.test.mjs docs/superpowers
git commit -m "fix: constrain command status button width"
```

### Task 2: Place next-prompt suggestions above the composer

**Files:**
- Modify: `components/ChatWindow.tsx`
- Modify: `components/ExtensionStatusBar.tsx`
- Modify: `app/globals.css`
- Test: `components/ChatWindow.next-prompt.test.mjs`
- Test: `components/ExtensionStatusBar.test.mjs`
- Test: `app/extension-status-css.test.mjs`

**Interfaces:**
- `partitionNextPromptStatuses(statuses)` returns `{ nextPromptStatuses, footerStatuses }`.
- `ExtensionStatusBar` accepts an optional `className`.
- Only exact `command:/next accept 1`, `2`, and `3` keys move above the editor.

- [x] Write failing partition, placement, and above-editor CSS tests.
- [x] Render the suggestion-only bar before `{chatInputElement}` and the remaining statuses/widgets after it.
- [x] Verify 22 targeted tests, ESLint, and production build.
- [x] Browser-verify desktop and 390px layouts, full acceptance, no auto-send, and no footer duplication.

### Task 3: Make generated suggestions conversational

**Files:**
- Modify: `C:/Users/liuxin/pi-web-next-prompt/src/prediction.ts`
- Test: `C:/Users/liuxin/pi-web-next-prompt/test/prediction.test.ts`

**Interfaces:**
- Consumes: existing `PREDICTION_SYSTEM_PROMPT` and `cleanSuggestions(raw: string): string[]`.
- Produces: the same parser and controller APIs; only generation wording changes.

- [ ] **Step 1: Write the failing prompt regression test**

Assert `PREDICTION_SYSTEM_PROMPT` requires casual, conversational wording and avoids exhaustive or overly precise instructions while retaining exactly three distinct prompts and conversation-language matching.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test test/prediction.test.ts` in `C:/Users/liuxin/pi-web-next-prompt`
Expected: the new conversational-style assertions fail.

- [ ] **Step 3: Update only the prediction prompt**

Require natural, concise messages that sound typed by a person; prefer a short next action over comprehensive specifications. Keep output to three distinct one-line prompts in the conversation language.

- [ ] **Step 4: Verify the extension**

Run: `npm test && npm run typecheck`
Expected: all tests and typecheck pass. In the browser, inspect generated suggestions for concise natural wording and verify clicking still inserts the complete selected text without auto-sending.

- [ ] **Step 5: Commit and push both repositories**

Commit the extension with `feat: make next prompt suggestions more conversational`. Push the pi-web branch to `origin` and report both commit hashes and verification evidence.
