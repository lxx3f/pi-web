# Native Next Prompt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Replace the standalone next-prompt Pi extension with a native per-session pi-web service, command path, SSE state, and React suggestion UI.

**Architecture:** Port the pure prediction logic, then inject a native `NextPromptService` into `AgentSessionWrapper`. Native commands reuse the existing agent POST and response envelope; snapshots/SSE and a composer callback feed a native above-editor component.

**Tech Stack:** Next.js 16, React 19, TypeScript, Pi `ModelRuntime`/`streamSimple`, Node test runner, existing pi-web CSS/UI patterns.

**Spec:** `docs/superpowers/specs/2026-12-07-native-next-prompt.md`

**Execution status:** Completed and verified on 2026-12-07; see README and the native acceptance evidence.

## Global Constraints

- No `InlineExtension`, extension factory, extension-status command, or separate `pi install`.
- Never auto-send or write prediction/control/accept commands into session history.
- Generation never changes the draft; accept replaces it with the full selected text.
- Preserve automatic/manual generation, auto/off/status/model, three concise suggestions, cancellation, stale-result protection, and bounded context.
- Automatic generation must not hold `agent_settled`; provider credentials remain server-side.

## Review Focus

- Late provider settlement after abort must not clear a newer generation; Task 1 pins identity/epoch behavior.
- A native command falling through to extension handling would leak `/next` into history; Tasks 2–3 pin server and composer routing.
- Reconnecting after a state event would otherwise lose suggestions; Task 2 pins `runGetState()` snapshots and Task 3 pins reconciliation.
- Virtual/unavailable models and resolved provider errors must not publish partial text; Task 1 pins routing and stop reasons.
- Removing the compatibility partition must not hide unrelated extension statuses; Task 4 pins footer preservation and native-only width CSS.

---

### Task 1: Pure Prediction and Native Service

**Files:**
- Create: `lib/next-prompt/prediction.ts`, `lib/next-prompt/service.ts`
- Create: `lib/next-prompt/prediction.test.mjs`, `lib/next-prompt/service.test.mjs`
- Reference: `C:/Users/liuxin/pi-web-next-prompt/src/prediction.ts`, `C:/Users/liuxin/pi-web-next-prompt/src/controller.ts`

**Interfaces:**
- Produces: `NextPromptPublicState`, `NextPromptService.getState()`, `generate(): Promise<GenerateResult>`, `setAuto(boolean)`, `setModel(provider?, modelId?)`, `accept(index): string | null`, `invalidate()`, `handleSettled(aborted)`, `dispose()`.
- Service dependencies: session id, branch reader, current-model reader, `ModelRuntime`, idle reader, and `publish(NextPromptPublicState)`.

- [x] **Step 1: Port/write failing pure tests** for three clean suggestions, reasoning/preamble filtering, language preservation, 12 messages, 4,000/24,000 characters, tool-name-only transcripts, and empty input.
- [x] **Step 2: Run prediction tests and verify RED** on missing native module.
- [x] **Step 3: Implement the pure port**, then run prediction tests GREEN.
- [x] **Step 4: Write failing service tests** for auto default, manual generation, busy, no model/context, virtual routing, `reasoning:"minimal"` with a low-reasoning fallback, `maxTokens:512`, every stop reason, stale epoch/idle checks, accept clearing, abort-insensitive providers, and detached settled generation.
- [x] **Step 5: Run service tests and verify RED**, then implement the minimal service and re-run all next-prompt tests GREEN.
- [x] **Step 6: Commit** `feat: add native next prompt service`.

### Task 2: Wrapper Commands, Lifecycle, Snapshots, and Events

**Files:**
- Modify: `lib/agent-session-wrapper.ts`, `lib/agent-events.ts`, `lib/types.ts`
- Create: `lib/agent-session-wrapper.next-prompt.test.mjs`, `lib/agent-events.next-prompt.test.mjs`

**Interfaces:**
- Consumes: Task 1 service.
- Produces: `{type:"next_prompt", action:"generate"|"auto"|"off"|"status"|"model"|"accept", provider?, modelId?, index?}`; `{type:"next_prompt_state", state:NextPromptPublicState}`; `runGetState().nextPrompt`; accept response `{text:string|null}`.

- [x] **Step 1: Write failing wrapper/event tests** for command-rule metadata, no extension wait/history write, all actions, model-not-found errors, accept response, event pass-through, snapshot restore, non-blocking settled, and invalidation on prompt/steer/follow-up/bash/fork/clone/tree/shutdown/destroy.
- [x] **Step 2: Run the new tests and verify RED** on missing command/event/state integration.
- [x] **Step 3: Implement thin wrapper wiring** and typed event/command records; emit native state through the existing bus and await no prediction inside SDK event dispatch.
- [x] **Step 4: Run next-prompt + existing wrapper/event tests and verify GREEN.**
- [x] **Step 5: Commit** `feat: wire native next prompt sessions`.

### Task 3: Browser State and Native Slash Routing

**Files:**
- Modify: `hooks/useAgentSession.ts`, `lib/composer-slash-commands.ts`
- Create: `hooks/useAgentSession.next-prompt.test.mjs`, `lib/composer-slash-commands.next-prompt.test.mjs`

**Interfaces:**
- Consumes: Task 2 snapshots/events/commands.
- Produces: hook `nextPrompt` state and `handleNextPromptCommand(text): Promise<{handled:boolean}>`; optional `onNextPromptCommand` option; native `/next` palette entry.

- [x] **Step 1: Write failing tests** for initial/snapshot state, SSE updates, stale-session event rejection, generate/auto/off/status/model actions, exact `/next` parsing, and routing before built-in/extension handling.
- [x] **Step 2: Run the tests and verify RED** on missing state/routing.
- [x] **Step 3: Implement hook state/actions and parser integration**; `/next model` without an argument opens native picker state, while `default` and explicit provider/model call the server.
- [x] **Step 4: Re-run hook/parser and existing command tests GREEN.**
- [x] **Step 5: Commit** `feat: route native next prompt commands`.

### Task 4: Native Suggestion Component and Compatibility Removal

**Files:**
- Create: `components/NextPromptSuggestions.tsx`, `components/NextPromptSuggestions.test.mjs`
- Modify: `components/ChatWindow.tsx`, `components/ChatInput.tsx`, `components/ExtensionStatusBar.tsx`, `app/globals.css`, locale message files
- Modify/remove obsolete cases: `components/ChatWindow.next-prompt.test.mjs`, `components/ExtensionStatusBar.test.mjs`

**Interfaces:**
- Consumes: hook state/actions and `ChatInputHandle.setText()`.
- Produces: native above-editor suggestions and model picker; generic extension statuses remain in the footer.

- [x] **Step 1: Write failing component/source tests** for up to three buttons, full title/aria text, 320px ellipsis, 44px coarse target, model picker, click accept → response text → `setText`, no auto-submit, and no command-status partition/footer duplication.
- [x] **Step 2: Run component tests and verify RED** on missing native component/integration.
- [x] **Step 3: Implement the component and ChatWindow/ChatInput wiring**, remove only the temporary next-prompt compatibility partition, and scope compact CSS to the native component.
- [x] **Step 4: Run component tests, typecheck, and ESLint; verify GREEN.**
- [x] **Step 5: Commit** `feat: add native next prompt suggestions ui`.

### Task 5: Migration, Browser Acceptance, and Documentation

**Files:**
- Modify: `README.md` or fork usage documentation
- Create: `e2e/next-prompt-native.mjs` or a focused temporary CDP acceptance script
- Modify outside repo after acceptance: `C:/Users/liuxin/.pi/agent/settings.json` to remove the obsolete standalone package

**Interfaces:**
- Consumes: all previous tasks.
- Produces: native-only installation and reproducible acceptance evidence.

- [x] **Step 1: Add a failing isolated-browser acceptance script** covering automatic/manual generation, auto/off/status/model, draft preservation, click-to-edit/no auto-send, reconnect, stale session switching, narrow/touch layout, and unrelated extension statuses.
- [x] **Step 2: Run against an isolated pi-web port and confirm any missing integration fails for the expected reason; complete it with regression tests.**
- [x] **Step 3: Run targeted tests, `npm run build`, typecheck, and ESLint; record exact results and unrelated baseline failures separately.**
- [x] **Step 4: Remove the standalone package/settings entry after native acceptance**, verify no duplicate model requests or extension command statuses, and document the native behavior.
- [x] **Step 5: Commit** `docs: document native next prompt`.
