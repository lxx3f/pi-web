# Compact Next-Prompt Suggestion Buttons

## Goal

Keep long next-prompt suggestions from making the command-status buttons excessively wide, while preserving the full suggestion on hover and when accepted. Make generated suggestions shorter and more conversational.

## Approved approach

- Maintain a small fork of `@agegr/pi-web` at `https://github.com/lxx3f/pi-web`; local repository: `C:/Users/liuxin/work/pi-web`. Changes stay in the user's fork; no upstream PR.
- In `app/globals.css`, limit `.extension-status-command` to `320px`, hide overflow, and use an ellipsis. Keep the existing complete `title` and `aria-label` in `components/ExtensionStatusBar.tsx` unchanged.
- Partition only `command:/next accept ...` statuses from the other extension statuses and render those suggestion buttons directly above the editor. Other extension statuses and widgets remain in the existing footer. Prefer explicit component/data-flow changes over visually reordering the whole footer with CSS.
- Do not truncate the suggestion string in the Pi extension. Accepting a button must still insert the complete suggestion without auto-sending.
- In `C:/Users/liuxin/pi-web-next-prompt/src/prediction.ts`, ask for casual, concise, human-like follow-ups rather than exhaustive or overly precise instructions. Match the conversation language and keep the existing three-line output contract.
- No unrelated WebUI behavior changes.

## Approaches considered

- **Component partition (selected):** identify next-prompt command keys and render that group above the composer. This gives a stable layout and leaves unrelated statuses untouched, at the cost of a small fork-specific component API.
- **CSS visual reordering:** move the entire status shelf with flex order or absolute positioning. Rejected because it would also move unrelated statuses and makes editor spacing and mobile behavior fragile.
- **Browser userscript:** rejected because the user now maintains a fork and wants the behavior built in.

## Verification

- A CSS regression test pins the `320px` maximum width, hidden overflow, ellipsis, and nowrap behavior.
- Component tests prove that only next-prompt commands move above the editor, other statuses stay below, and full labels/commands are rendered.
- Browser verification checks the suggestion row's position immediately above the editor on desktop and a narrow viewport.
- Extension tests pin the conversational prompt requirements; all previous tests must remain green.
- Build the fork and verify in a real browser that a long label is visually constrained, its full text remains in `title`, and acceptance inserts the full text.
- Run targeted tests and lint. Record unrelated baseline Windows test failures separately rather than modifying them.
