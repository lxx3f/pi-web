# Native Next Prompt Design

**Date:** 2026-12-07
**Status:** Proposed for review

## Goal

Make next-prompt a native pi-web feature. It must not be loaded as a Pi extension or require a separate `pi install`.

Preserve the approved behavior: automatic prediction after a session becomes idle, manual `/next`, `/next auto`, `/next off`, `/next status`, `/next model`, up to three concise suggestions above the editor, click-to-fill only, and never auto-send.

## Architecture

Use a per-session native server service with thin hooks in the existing wrapper, command route, SSE state, and React composer. Do not use `InlineExtension`, `ExtensionFactory`, extension statuses, or a second provider/auth client.

### Server modules

- `lib/next-prompt/prediction.ts`: port the pure system prompt, bounded transcript builder, and suggestion cleaner. Keep the 12-message, 4,000-character per-entry, 24,000-character total, tool-name-only limits.
- `lib/next-prompt/service.ts`: native `NextPromptService`, owned by `AgentSessionWrapper`. It owns auto/model settings, suggestions, epoch, and the optional `AbortController`.
- `lib/next-prompt/service.test.mjs` and `lib/next-prompt/prediction.test.mjs`: port the standalone behavioral tests to pi-web's test layout.

The service receives only explicit native dependencies: session id, branch-entry reader, current-model reader, per-session `ModelRuntime`, idle reader, and state publisher. Model resolution catches `ModelRuntime.getModel()` not-found errors and returns `no-model`; an override stores only `{provider, modelId}` and resolves at generation time. The service must not import browser code or write session history.

### Session integration

`lib/agent-session-wrapper.ts` creates and destroys one service per wrapper.

- Automatic generation starts detached after `agent_settled`, in a microtask, only when the wrapper confirms idle, not aborted, no queued run, and no unsettled subagents. The wrapper never awaits model generation inside event dispatch.
- Prompt, steer, follow-up, bash, fork, clone, tree navigation, shutdown, and destroy invalidate pending work and clear suggestions.
- Invalidation increments the epoch and clears active state before aborting, so an abort-insensitive provider cannot leave the service busy or let a late result overwrite new state.
- Generation uses the session's existing `ModelRuntime` and routing-capable `streamSimple(...).result()` with `reasoning: "minimal"` (retrying with `"low"` for providers that reject minimal), `maxTokens: 512`, session id, and the service abort signal. API keys remain server-side.
- Only a latest assistant message with `stopReason === "stop"` is eligible. Suggestion lines longer than 240 characters are discarded so provider reasoning cannot become a giant bubble. Resolved provider errors, aborted responses, length/tool-use responses, stale epochs, and non-idle sessions never publish suggestions.

### Commands and public state

Reuse `POST /api/agent/[id]`; no additional HTTP route is required.

Add typed native next-prompt command records and handling in `AgentSessionWrapper.send()` for manual generation, auto/off, status, model selection/default, and accept. Add their command-rule metadata so they do not wait for extension handlers and never enter Pi's conversation history. Accept returns its text through the existing agent-command response envelope; no second transport is introduced.

Expose `nextPrompt` in `runGetState()` and publish a `next_prompt_state` event directly through the wrapper's event bus whenever public state changes. Add it to `PiWebAgentEvent` so `toClientAgentEvent()` passes it through unchanged:

```ts
interface NextPromptPublicState {
  autoEnabled: boolean;
  generating: boolean;
  suggestions: string[];
  modelOverride?: string;
}
```

Accept is session-bound and server-authoritative. The client requests accept for an index; the wrapper atomically clears state, invalidates pending generation, and returns the selected full text. The client then calls `ChatInputHandle.setText(text)`, which replaces the draft but does not submit it.

### Client UI

- `hooks/useAgentSession.ts`: hold/reconcile native next-prompt state from snapshots and SSE; expose generate/auto/off/model/accept actions. Accept an `onNextPromptCommand` callback and route exact `/next` input before built-in and extension command handling; ChatWindow supplies the native callback instead of letting the text fall through to Pi.
- `components/NextPromptSuggestions.tsx`: render up to three native buttons above the composer, with ellipsis, full `title`/accessible label, and a small native model picker when requested.
- `components/ChatWindow.tsx`: render the native component immediately before `chatInputElement`; wire accept to `ChatInputHandle.setText`.
- `components/ChatInput.tsx` and `lib/composer-slash-commands.ts`: add the native `/next` palette/parser path without sending slash text to the model.
- `lib/agent-events.ts`, `lib/types.ts`, and the four locale message files: add typed state/events and localized command labels.
- `app/globals.css`: retain the approved 320px maximum, full-text tooltip, above-editor alignment, and 44px coarse-pointer target.

Remove the temporary `command:/next accept N` compatibility partition from `ExtensionStatusBar.tsx` and its old tests. Generic extension statuses remain in the footer and are not width-limited by next-prompt CSS.

## Migration and duplicate prevention

After the native path passes acceptance, remove `C:/Users/liuxin/pi-web-next-prompt` from `C:/Users/liuxin/.pi/agent/settings.json` and uninstall the standalone package. Do not disable other extensions globally. Chat-only sessions and subagents remain unsupported unless separately designed.

## Verification

1. Port the pure cleaner/transcript and controller tests, including virtual-model routing, all stop reasons, busy, abort-insensitive providers, stale writes, and lifecycle cancellation.
2. Add wrapper tests proving automatic generation does not block `agent_settled`, native commands do not enter history, and reconnect restores public state.
3. Add hook/component tests for SSE reconciliation, exact accept behavior, model selection, and generic extension-status isolation.
4. Run targeted tests, typecheck, ESLint, and production build.
5. Browser-accept automatic/manual generation, auto/off, model override, draft preservation during generation, click-to-edit/no auto-send, session-switch stale protection, reconnect, and narrow/touch layouts.
