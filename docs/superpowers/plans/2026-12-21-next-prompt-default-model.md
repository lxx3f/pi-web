# Next-Prompt Default Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user choose a persistent global default model for `/next` prediction in Settings › General, falling back to the session model when unset.

**Architecture:** A pi-web key `nextPromptModel` in `~/.pi/agent/settings.json` (`lib/next-prompt/model-preference.ts`) is written by a small route (`/api/next-prompt/model`) and read fresh on each generation by `NextPromptService`, after the in-memory session override and before the session's current model. Settings › General's Chat section renders a `ModelSelector` row for it.

**Tech Stack:** Next.js route handlers, TypeScript, `node:test` + `jiti`, React settings panel.

**Spec:** `docs/superpowers/specs/2026-12-21-next-prompt-default-model-design.md`

## Global Constraints

- Model resolution order per generation: session override (`/next model <p> <m>`), then global `nextPromptModel` setting, then session Current model. An unresolvable configured model (steps 1–2) falls back to the next step; only an unresolvable session model reports `no-model`.
- Storage: global `~/.pi/agent/settings.json` only, key `nextPromptModel: { provider, modelId }`; clearing deletes only that key and does not create the file when it is missing. Reads never throw; writes use `updateGlobalSettings`/`readGlobalSettings` (`lib/global-settings-file.ts`).
- Route refusals like sibling settings routes: 403 untrusted request, 415 non-JSON Content-Type, 400 bad shape, 500 on unreadable settings file.
- i18n keys go in all four files (`lib/i18n/messages/en.ts`, `zh-CN.ts`, `zh-TW.ts`, `ko.ts`); `lib/i18n/registry.test.mjs` enforces key parity.
- UI copy: no extra description line; the picker's empty label is "Current session model".
- Never write a RegExp lookbehind in client code (old Safari).
- Run single test files with `node --experimental-strip-types --test <file>`; typecheck `node_modules/.bin/tsc --noEmit`; lint `npm run lint`. Never run `next build`.
- The working tree currently has an unrelated uncommitted `reasoning_effort` fix in `lib/next-prompt/service.ts` and `lib/next-prompt/service.test.mjs`. Commit it on its own before Task 2 so Task 2's commit is clean.

## Review Focus

- A hand-edited or foreign value under `nextPromptModel` (wrong shape, array, empty strings) reads as unset, prediction still runs on the session model, Settings shows "Current session model" — Task 1 test, Task 2 chain.
- A truncated/unparsable `settings.json` never breaks suggestion generation (read returns undefined) and a Settings save reports an error instead of wiping the file — Task 1 tests, Task 3 test.
- A saved prediction model the runtime no longer resolves (provider removed or signed out) falls back silently to the next choice — Task 2 test.
- Settings changed between two predictions in one open session: the second generation uses the new default (read fresh per generate, no push) — Task 2 test.
- Settings › General opened while `/api/models` fails or the saved model is not in the list: the row still shows the saved id (`ModelSelector` falls back to `value.modelId`) and can clear — Task 4.

---

### Task 1: Model preference module

**Files:**
- Create: `lib/next-prompt/model-preference.ts`
- Test: `lib/next-prompt/model-preference.test.mjs`

**Interfaces:**
- Consumes: `getGlobalSettingsPath`, `updateGlobalSettings` from `../global-settings-file`; `isRecord` from `../is-record`.
- Produces:
  - `export type NextPromptModelOverride = { provider: string; modelId: string }`
  - `export function nextPromptModelOf(settings: Record<string, unknown>): NextPromptModelOverride | undefined`
  - `export function readNextPromptModel(settingsPath = getGlobalSettingsPath()): NextPromptModelOverride | undefined`
  - `export function writeNextPromptModel(model: NextPromptModelOverride | null, settingsPath = getGlobalSettingsPath()): Promise<NextPromptModelOverride | undefined>`

- [ ] **Step 1: Write the failing test**

```js
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { readNextPromptModel, writeNextPromptModel } = await jiti.import("./model-preference.ts");

async function tempSettings(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-web-next-prompt-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, "settings.json");
}

test("a missing file reads as unset and clearing creates no file", async (t) => {
  const settingsPath = await tempSettings(t);
  assert.equal(readNextPromptModel(settingsPath), undefined);
  assert.equal(await writeNextPromptModel(null, settingsPath), undefined);
  await assert.rejects(readFile(settingsPath), { code: "ENOENT" });
});

test("writing trims, keeps other keys, and clearing removes only the key", async (t) => {
  const settingsPath = await tempSettings(t);
  await writeFile(settingsPath, JSON.stringify({ theme: "dark", defaultModel: "m" }));
  assert.deepEqual(
    await writeNextPromptModel({ provider: " test ", modelId: " cheap " }, settingsPath),
    { provider: "test", modelId: "cheap" },
  );
  assert.deepEqual(readNextPromptModel(settingsPath), { provider: "test", modelId: "cheap" });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    theme: "dark",
    defaultModel: "m",
    nextPromptModel: { provider: "test", modelId: "cheap" },
  });
  assert.equal(await writeNextPromptModel(null, settingsPath), undefined);
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { theme: "dark", defaultModel: "m" });
});

test("invalid stored shapes and broken files read as unset without throwing", async (t) => {
  const settingsPath = await tempSettings(t);
  for (const stored of ["next", { provider: "p" }, { provider: "", modelId: "m" }, { provider: "p", modelId: "  " }, ["p", "m"], null]) {
    await writeFile(settingsPath, JSON.stringify({ nextPromptModel: stored }));
    assert.equal(readNextPromptModel(settingsPath), undefined);
  }
  await writeFile(settingsPath, "{ not json");
  assert.equal(readNextPromptModel(settingsPath), undefined);
});

test("writing refuses a broken settings file and leaves it untouched", async (t) => {
  const settingsPath = await tempSettings(t);
  await writeFile(settingsPath, "{ not json");
  await assert.rejects(writeNextPromptModel({ provider: "p", modelId: "m" }, settingsPath), SyntaxError);
  assert.equal(await readFile(settingsPath, "utf8"), "{ not json");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --experimental-strip-types --test lib/next-prompt/model-preference.test.mjs`
Expected: FAIL, module `./model-preference.ts` not found.

- [ ] **Step 3: Implement `lib/next-prompt/model-preference.ts`**

- `nextPromptModelOf`: return trimmed `{ provider, modelId }` only when `settings.nextPromptModel` is a record whose `provider` and `modelId` are strings that are non-empty after `trim()`; otherwise `undefined`.
- `readNextPromptModel`: if `!existsSync(settingsPath)` return `undefined`; read the file (`readFileSync(..., "utf8")`, strip a leading `\uFEFF`), `JSON.parse`, return `isRecord(parsed) ? nextPromptModelOf(parsed) : undefined`; any thrown error returns `undefined`.
- `writeNextPromptModel`: when `model === null` and `!existsSync(settingsPath)`, return `undefined` without creating the file. Otherwise `return updateGlobalSettings(settingsPath, (settings) => { if (model) settings.nextPromptModel = { provider: model.provider.trim(), modelId: model.modelId.trim() }; else delete settings.nextPromptModel; return nextPromptModelOf(settings); })`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --experimental-strip-types --test lib/next-prompt/model-preference.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/next-prompt/model-preference.ts lib/next-prompt/model-preference.test.mjs
git commit -m "feat(next-prompt): persist a global default prediction model"
```

---

### Task 2: Resolution order in `NextPromptService` and wrapper wiring

**Files:**
- Modify: `lib/next-prompt/service.ts` (`NextPromptServiceOptions` ~line 46, `generate()` ~line 140)
- Modify: `lib/agent-session-wrapper.ts` (`new NextPromptService({...})` ~line 483)
- Test: `lib/next-prompt/service.test.mjs`

**Interfaces:**
- Consumes: `NextPromptModelOverride`, `readNextPromptModel` from `./model-preference` (Task 1).
- Produces: `NextPromptServiceOptions.getDefaultModel: () => NextPromptModelOverride | undefined` (required); `service.ts` imports and re-exports `NextPromptModelOverride` from `./model-preference` (drop its own definition).

- [ ] **Step 0: Commit the unrelated working-tree fix on its own**

```bash
git add lib/next-prompt/service.ts lib/next-prompt/service.test.mjs
git commit -m "fix(next-prompt): retry with low reasoning when providers reject reasoning_effort"
```

- [ ] **Step 1: Write the failing tests and update the helper**

In `lib/next-prompt/service.test.mjs`:
- Add to `makeService`'s `new NextPromptService({...})` options: `getDefaultModel: options.getDefaultModel ?? (() => undefined),`.
- Replace the test `"missing or unavailable models do not call the provider"` with:

```js
test("missing or unavailable models do not call the provider", async () => {
  const missing = makeService({ currentModel: null });
  assert.equal((await missing.service.generate()).status, "no-model");
  assert.equal(missing.calls.length, 0);
});

test("an unavailable override falls back to the global default, then the session model", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const withDefault = makeService({ models: { "test/cheap": cheap }, getDefaultModel: () => ({ provider: "test", modelId: "cheap" }) });
  withDefault.service.setModel("test", "missing");
  assert.equal((await withDefault.service.generate()).status, "ok");
  assert.equal(withDefault.calls[0].model, cheap);

  const withSession = makeService({ models: {} });
  withSession.service.setModel("test", "missing");
  assert.equal((await withSession.service.generate()).status, "ok");
  assert.equal(withSession.calls[0].model, currentModel);

  const unavailable = makeService({ models: {}, currentModel: null });
  unavailable.service.setModel("test", "missing");
  assert.equal((await unavailable.service.generate()).status, "no-model");
  assert.equal(unavailable.calls.length, 0);

  const throwing = makeService({ modelError: new Error("model catalog unavailable") });
  throwing.service.setModel("test", "broken");
  assert.equal((await throwing.service.generate()).status, "ok");
  assert.equal(throwing.calls[0].model, currentModel);
});

test("the global default prediction model is used when no session override is set", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const { service, calls } = makeService({ models: { "test/cheap": cheap }, getDefaultModel: () => ({ provider: "test", modelId: "cheap" }) });
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, cheap);
});

test("a session override beats the global default", async () => {
  const cheap = { provider: "test", id: "cheap", api: "test-api" };
  const chosen = { provider: "test", id: "chosen", api: "test-api" };
  const { service, calls } = makeService({
    models: { "test/cheap": cheap, "test/chosen": chosen },
    getDefaultModel: () => ({ provider: "test", modelId: "cheap" }),
  });
  service.setModel("test", "chosen");
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, chosen);
});

test("an unavailable global default falls back to the session model", async () => {
  const { service, calls } = makeService({ models: {}, getDefaultModel: () => ({ provider: "test", modelId: "gone" }) });
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, currentModel);
});

test("the global default is read fresh on each generation", async () => {
  const first = { provider: "test", id: "first", api: "test-api" };
  const second = { provider: "test", id: "second", api: "test-api" };
  let current = "first";
  const { service, calls } = makeService({
    models: { "test/first": first, "test/second": second },
    getDefaultModel: () => ({ provider: "test", modelId: current }),
  });
  assert.equal((await service.generate()).status, "ok");
  current = "second";
  assert.equal((await service.generate()).status, "ok");
  assert.equal(calls[0].model, first);
  assert.equal(calls[1].model, second);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --experimental-strip-types --test lib/next-prompt/service.test.mjs`
Expected: FAIL — new tests see `calls[0].model === currentModel` instead of the cheap model, and the fallback tests see `no-model`.

- [ ] **Step 3: Implement the resolution chain**

- In `lib/next-prompt/service.ts`: replace the local `NextPromptModelOverride` definition with `import type { NextPromptModelOverride } from "./model-preference";` and `export type { NextPromptModelOverride } from "./model-preference";`. Add `getDefaultModel: () => NextPromptModelOverride | undefined;` to `NextPromptServiceOptions`.
- Add a private method `resolveModel(): { model?: Model<Api>; message?: string }` whose body walks `[this.modelOverride, this.options.getDefaultModel()]`, skips `undefined`, and for each candidate returns `this.options.modelRuntime.getModel(candidate.provider, candidate.modelId)` when truthy, swallowing a throw and continuing; then tries `this.options.getCurrentModel()` (catching a throw into `message`) and returns `No prediction model is available` when it is `undefined`.
- In `generate()`, replace the `model` lookup + `if (!model)` block (lines ~144–155) with `const { model, message } = this.resolveModel(); if (!model) return this.finish("no-model", this.epoch, message);`.
- In `lib/agent-session-wrapper.ts`: import `readNextPromptModel` from `./next-prompt/model-preference` and add `getDefaultModel: () => readNextPromptModel(),` to the `new NextPromptService({...})` options.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --experimental-strip-types --test lib/next-prompt/service.test.mjs lib/next-prompt/command.test.mjs lib/next-prompt/prediction.test.mjs lib/agent-session-wrapper.next-prompt.test.mjs`
Expected: PASS. Then `node_modules/.bin/tsc --noEmit` — no errors.

- [ ] **Step 5: Commit**

```bash
git add lib/next-prompt/service.ts lib/next-prompt/service.test.mjs lib/agent-session-wrapper.ts
git commit -m "feat(next-prompt): resolve the global default prediction model"
```

---

### Task 3: Settings route `/api/next-prompt/model`

**Files:**
- Create: `app/api/next-prompt/model/route.ts`
- Test: `app/api/next-prompt/model/route.test.mjs`
- Modify: `AGENTS.md` (API Routes table, near `models/default/route.ts`)

**Interfaces:**
- Consumes: `readNextPromptModel`, `writeNextPromptModel` from `@/lib/next-prompt/model-preference` (Task 1); `hasJsonContentType`, `isApiRequestAllowed` from `@/lib/request-security`; `errorMessage` from `@/lib/errors`.
- Produces: `GET(): Promise<Response>` → `200 { model: { provider: string; modelId: string } | null }`; `PUT(req: Request): Promise<Response>` accepting `{ model: { provider, modelId } | null }` and answering the saved state in the same shape.

- [ ] **Step 1: Write the failing test**

```js
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(join(tmpdir(), "pi-web-next-prompt-route-"));
const settingsPath = join(agentDir, "settings.json");
const original = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
test.after(async () => {
  if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = original;
  await rm(agentDir, { recursive: true, force: true });
});

const { GET, PUT } = await createJiti(import.meta.url, { alias: { "@": process.cwd() } }).import("./route.ts");

function put(body, headers = { host: "localhost", "Content-Type": "application/json" }) {
  return PUT(new Request("http://localhost/api/next-prompt/model", {
    method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

test("reads unset and saves, preserves other settings, and clears", async (t) => {
  await rm(settingsPath, { force: true });
  assert.deepEqual(await (await GET()).json(), { model: null });

  await writeFile(settingsPath, JSON.stringify({ theme: "dark" }));
  const saved = await put({ model: { provider: " test ", modelId: " cheap " } });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { model: { provider: "test", modelId: "cheap" } });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    theme: "dark",
    nextPromptModel: { provider: "test", modelId: "cheap" },
  });
  assert.deepEqual(await (await GET()).json(), { model: { provider: "test", modelId: "cheap" } });

  const cleared = await put({ model: null });
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), { model: null });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { theme: "dark" });

  await rm(settingsPath, { force: true });
  assert.equal((await put({ model: null })).status, 200);
  await assert.rejects(readFile(settingsPath), { code: "ENOENT" });
});

test("refuses bad shapes, content types, and untrusted hosts", async () => {
  for (const body of [{}, { model: "p/m" }, { model: { provider: "", modelId: "m" } }, { model: { provider: "p" } }]) {
    assert.equal((await put(body)).status, 400);
  }
  assert.equal((await put("{ not json")).status, 400);
  assert.equal((await put({ model: null }, { host: "localhost", "Content-Type": "text/plain" })).status, 415);
  assert.equal((await put({ model: null }, { host: "evil.example", "Content-Type": "application/json" })).status, 403);
});

test("a broken settings file answers 500 and stays untouched", async () => {
  await writeFile(settingsPath, "{ not json");
  const response = await put({ model: { provider: "p", modelId: "m" } });
  assert.equal(response.status, 500);
  assert.equal(await readFile(settingsPath, "utf8"), "{ not json");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --experimental-strip-types --test app/api/next-prompt/model/route.test.mjs`
Expected: FAIL, `./route.ts` not found.

- [ ] **Step 3: Implement `app/api/next-prompt/model/route.ts`**

- `export const dynamic = "force-dynamic";`
- `GET`: answers `NextResponse.json({ model: readNextPromptModel() ?? null })`; a read error answers `500 { error }`.
- `PUT`: run `isApiRequestAllowed(req)` (403 `{ error: "Untrusted API request" }`) and `hasJsonContentType(req)` (415 `{ error: "Content-Type must be application/json" }`); parse JSON (bad JSON → 400 `{ error: "Invalid JSON body" }`); require an object body with an own `model` property: `null` clears, an object with `provider` and `modelId` strings non-empty after trim saves, anything else → 400 `{ error: "model must be { provider, modelId } or null" }`. Save with `writeNextPromptModel(model)`, answer `{ model: saved ?? null }`; errors → 500 `{ error: errorMessage(error) }`.
- In `AGENTS.md` add under API Routes, after `models/default/route.ts`:
  `next-prompt/model/route.ts      GET/PUT { model } the global default next-prompt prediction model (null = session model)`

- [ ] **Step 4: Run test to verify it passes**

Run: `node --experimental-strip-types --test app/api/next-prompt/model/route.test.mjs`
Expected: PASS (3 tests). Then `node_modules/.bin/tsc --noEmit`.

- [ ] **Step 5: Commit**

```bash
git add app/api/next-prompt/model/route.ts app/api/next-prompt/model/route.test.mjs AGENTS.md
git commit -m "feat(api): add /api/next-prompt/model for the prediction default"
```

---

### Task 4: Settings › General row, i18n, styles and docs

**Files:**
- Modify: `components/SettingsPanel.tsx` (`GeneralSettings` ~line 97, Chat section ~line 396–461, call site ~line 931)
- Modify: `app/settings.css` (after `.settings-chat-switch-option`, ~line 1993)
- Modify: `lib/i18n/messages/en.ts`, `zh-CN.ts`, `zh-TW.ts`, `ko.ts`
- Modify: `README.md` (Next-prompt suggestions bullet), `docs/agents/sessions.md` and `docs/agents/chat-transcript.md` (next-prompt bullets), `docs/agents/settings-ui.md` (General › Chat bullet)

**Interfaces:**
- Consumes: `/api/next-prompt/model` (Task 3); `ModelSelector` (props `options`, `value`, `onChange`, `onClear`, `emptyLabel`, `ariaLabel`, `variant="field"`, `placement="auto"`, `disabled`, `busy`); `GET /api/models?scope=all` (+ `&cwd=` when set) returning `ModelsData` (`modelList` rows `{ id, name, provider, providerName }`).

- [ ] **Step 1: Add the i18n keys**

Add to all four message files:

| key | en | zh-CN | zh-TW | ko |
|---|---|---|---|---|
| `settings.nextPromptModel` | `Next-prompt model` | `下一条提示词模型` | `下一條提示詞模型` | `다음 프롬프트 모델` |
| `settings.nextPromptModelCurrent` | `Current session model` | `当前会话模型` | `目前工作階段模型` | `현재 세션 모델` |

- [ ] **Step 2: Wire the General row**

In `components/SettingsPanel.tsx`:
- Import `ModelSelector` from `./ModelSelector` and `type { ModelsData }` from `@/lib/models-cache`.
- Give `GeneralSettings` a `cwd: string | null` prop (add to its `Pick<Props, ...>` and pass `cwd={cwd}` at the call site ~line 931).
- Add state in `GeneralSettings`: `nextPromptModel: { provider: string; modelId: string } | null | undefined` (start `undefined` = loading), `nextPromptSaving: boolean`, `nextPromptError: string | null`, `nextPromptModels: NonNullable<ModelsData["modelList"]>` (start `[]`).
- Two effects on mount (cancel-guarded like the queue-modes effect): `GET /api/next-prompt/model` → `setNextPromptModel(data.model)`; `GET /api/models?scope=all${cwd ? `&cwd=${encodeURIComponent(cwd)}` : ""}` → `setNextPromptModels(data.modelList ?? [])`. Errors go to `nextPromptError`; a failed models load leaves the saved value visible.
- `nextPromptModelOptions = useMemo(() => nextPromptModels.map((m) => ({ provider: m.provider, providerName: m.providerName, modelId: m.id, name: m.name })), [nextPromptModels])`.
- `saveNextPromptModel(model: { provider: string; modelId: string } | null)`: PUT `/api/next-prompt/model` with `{ model }`, set state from the reply, clear/record `nextPromptError`, toggle `nextPromptSaving` in `finally`.
- In the Chat section inside `.settings-chat-options`, after the `QUEUE_MODE_SETTINGS` rows:

```tsx
<div className="settings-chat-option settings-next-prompt-model-option">
  <span>{t("settings.nextPromptModel")}</span>
  <div className="settings-next-prompt-model-control">
    <ModelSelector
      options={nextPromptModelOptions}
      value={nextPromptModel ?? null}
      onChange={(provider, modelId) => void saveNextPromptModel({ provider, modelId })}
      onClear={() => void saveNextPromptModel(null)}
      emptyLabel={t("settings.nextPromptModelCurrent")}
      ariaLabel={t("settings.nextPromptModel")}
      variant="field"
      placement="auto"
      disabled={nextPromptModel === undefined}
      busy={nextPromptSaving}
    />
  </div>
</div>
```

- Render `{nextPromptError && <p role="alert" className="settings-general-error">{nextPromptError}</p>}` beside the existing `queueModesError` line under `.settings-chat-options`.

- [ ] **Step 3: Style the row**

In `app/settings.css`, after `.settings-chat-switch-option`:

```css
.settings-next-prompt-model-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 34px;
}

.settings-next-prompt-model-control {
  flex: 0 1 220px;
  min-width: 0;
}
```

- [ ] **Step 4: Update the docs**

- `README.md` next-prompt bullet: add that Settings › General's **Next-prompt model** row picks a global default prediction model (unset uses the session model), and `/next model` overrides it for one session.
- `docs/agents/sessions.md` next-prompt bullet: add the resolution order (session override → global `nextPromptModel` setting via `lib/next-prompt/model-preference.ts`, read fresh on each generation → session model) and that an unresolvable configured model falls back down the chain.
- `docs/agents/chat-transcript.md` next-prompt bullet: add that the default prediction model is set in Settings › General and `/next model` stays the session override.
- `docs/agents/settings-ui.md` General › Chat bullet: add one sentence: the **Next-prompt model** row (`ModelSelector`, field variant, empty label "Current session model") saves the global `nextPromptModel` through `/api/next-prompt/model`, lists `/api/models?scope=all&cwd=…`, and saves immediately without a draft.

- [ ] **Step 5: Verify**

Run: `node_modules/.bin/tsc --noEmit`, `npm run lint`, `node --experimental-strip-types --test lib/i18n/registry.test.mjs components/SettingsPanel.test.mjs`
Expected: all pass. Then in the browser (`npm run dev` if not already running on 30141): open Settings › General, pick a cheap model in **Next-prompt model**, reload the page and confirm the value is still shown, trigger a prediction (`/next` in a chat) and confirm the chosen model wrote the suggestion (no error), clear the row and confirm it reads "Current session model" and prediction works on the session model.

- [ ] **Step 6: Commit**

```bash
git add components/SettingsPanel.tsx app/settings.css lib/i18n/messages/en.ts lib/i18n/messages/zh-CN.ts lib/i18n/messages/zh-TW.ts lib/i18n/messages/ko.ts README.md docs/agents/sessions.md docs/agents/chat-transcript.md docs/agents/settings-ui.md
git commit -m "feat(settings): pick the default next-prompt model in Settings"
```
