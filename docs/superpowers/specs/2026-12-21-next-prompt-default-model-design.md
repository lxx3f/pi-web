# Next-prompt default model in Settings

**Date:** 2026-12-21
**Status:** Proposed — awaiting approval

## Intent and why

`/next` predicts the user's next message with the session's model. A prediction is short
(≤512 tokens, `reasoning: "minimal"`), so a small cheap model is the natural choice. Today
the only way to use another model is `/next model <provider> <modelId>`, an in-memory
per-session override that is gone when the session's wrapper restarts and never applies to
new sessions. The user wants a persistent default prediction model, picked in Settings ›
General, so every session (new, reopened, after a server restart) predicts with it.

## Goals, non-goals

Goals:

- A Settings › General row picks the default model for next-prompt prediction, saved on the
  server, effective for every session at once.
- Unset means "use the current session model", today's behavior.
- `/next model <provider> <modelId>` and `/next model default` keep working unchanged as the
  per-session override, which wins over the global default.
- `/next status` and `/next model` stay as they are.

Non-goals:

- No per-project setting. The key is global only.
- No change to the prediction prompt, transcript limits, reasoning fallback, auto/off
  behavior, submit-on-accept, or the composer's `/next model` picker.
- No new slash command.

## Approaches

- **A — persist the `/next model` override, no UI.** Cheapest, but the user asked for a
  Settings row; dropped.
- **B — global default in `settings.json` + Settings › General row (picked).** One saved
  value; the existing `/next model` remains the session override.
- **C — hardcode a cheap model in code.** No universal cheap model across providers; dropped.

## Design

### 1. Storage — `lib/next-prompt/model-preference.ts`

- Global key `nextPromptModel: { provider: string, modelId: string }` in
  `~/.pi/agent/settings.json`.
- `readNextPromptModel(): NextPromptModelOverride | undefined` — synchronous read of the
  file (`readFileSync`), returning `undefined` for a missing file, unparsable JSON, or a value
  that is not two non-empty strings. Called on the generation path, so no lock wait and no
  throw: a broken file must not break suggestions. Other keys are never touched.
- Write helpers use `updateGlobalSettings` / `readGlobalSettings`
  (`lib/global-settings-file.ts`) under the lock pi's `SettingsManager` takes; clearing
  deletes only `nextPromptModel`. pi's `SettingsManager` persists only the fields it modified
  and merges them over the current file (`persistScopedSettings`), so this pi-web key
  survives pi CLI writes.

### 2. Resolution order — `NextPromptService.generate()`

Read fresh on every generation, so a Settings change reaches open sessions with no push or
reload:

1. session override `modelOverride` (set by `/next model <provider> <modelId>`);
2. global default `getDefaultModel()` — a new injectable option on `NextPromptServiceOptions`,
   wired by `AgentSessionWrapper` to `readNextPromptModel()`;
3. `getCurrentModel()` — the session's model.

A configured level (1 or 2) that `modelRuntime.getModel()` cannot resolve (provider or model
removed, provider signed out) falls back to the next level instead of reporting `no-model`;
only an unresolvable session model reports `no-model`, as today. Reason: a stale saved model
must not silently kill suggestions, while a session with no model still says so.

### 3. Route — `app/api/next-prompt/model/route.ts`

- `GET` → `{ model: { provider, modelId } | null }`.
- `PUT` `{ model: { provider, modelId } | null }` → saves (both non-empty after trim) or
  clears (`null`, deletes the key), answers the saved state. Refusals like the other
  settings routes: 403 untrusted, 415 non-JSON, 400 bad shape. No model existence check: that
  would build a `ModelRuntime` for a settings read; an unknown model falls back per §2.
- Added to the API route list in `AGENTS.md`.

### 4. Settings UI — General › Chat

- One row in `GeneralSettings` (`components/SettingsPanel.tsx`), after the send-key/queue-mode
  rows: label `settings.nextPromptModel`, `ModelSelector variant="field"` with
  `value` = saved model, `onClear` = clear, `emptyLabel` = "Current session model"
  (`settings.nextPromptModelCurrent`), `ariaLabel` names the row. Saves immediately via PUT
  (no draft, no dirty report), error text under the row as the queue-mode rows do.
- Options: `GET /api/models?scope=all&cwd=<cwd>` (no `cwd` when unset), mapped like the
  composer's `allOptions`; one saved model the list lacks still shows by value. No scoped/all
  toggle: a prediction model need not be in `enabledModels`.
- The row shows the persisted default only; it does not read a session's in-memory override.
- i18n keys in all four message files (`en`, `zh-CN`, `zh-TW`, `ko`). No extra description
  line beyond the empty label (UI copy rule).

### 5. Docs

- `README.md` next-prompt bullet (default model in Settings › General).
- `docs/agents/sessions.md` and `docs/agents/chat-transcript.md` next-prompt bullets.
- `docs/agents/settings-ui.md` General entry for the row.
- `AGENTS.md` API route table.

## Verification

- New `lib/next-prompt/model-preference.test.mjs`: missing file, read, write, clear, invalid
  shapes, other keys preserved.
- `lib/next-prompt/service.test.mjs`: global default beats session model; session override
  beats global default; unresolvable global default falls back to the session model; unset
  uses the session model.
- `node_modules/.bin/tsc --noEmit`, `npm run lint`.
- Browser: open Settings › General, pick a model, reload (value persists), predict a session
  and see the chosen model used, clear, back to the session model.
