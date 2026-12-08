# Native Scheduler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add persistent one-shot and cron prompts that execute in selected existing pi-web sessions and are manageable from the WebUI.

**Architecture:** A single native scheduler service owns timers, atomic JSON state, missed-job recovery, and session dispatch. Thin API routes and a React manager expose it; the existing session wrapper supplies model/auth, queuing, and liveness.

**Tech Stack:** Next.js 16, React 19, TypeScript, Node test runner, `croner`, existing pi-web session/API/UI patterns.

**Spec:** `docs/superpowers/specs/2026-12-07-native-scheduler.md`

## Global Constraints

- Node.js >=22.19.0; do not add a Pi extension or expose provider credentials.
- Existing sessions only; busy prompts use the existing queue.
- One pending execution per cron job; skip all downtime/sleep occurrences and never backfill.
- Save an IANA timezone at creation; pause/resume/delete and restart recovery are required.
- One scheduler process per configuration root in this version; multiple tabs share it.

## Review Focus

- A far-past cron or system sleep must not create an unbounded catch-up loop; Task 2 pins bounded advancement and skipped counts.
- Pause/delete/shutdown racing a due dispatch must not submit a stale prompt; Task 2 pins execution identity checks.
- A session evicted while a job is queued would lose the run; Task 3 pins scheduler liveness and wrapper reuse.
- Restarting during a pending/running execution must not duplicate it; Task 2 pins stale execution recovery.
- Invalid cron/timezone/session input must not create an executable job; Tasks 1 and 4 pin validation at service and route boundaries.

---

### Task 1: Persistent Job Model and Time Calculations

**Files:**
- Create: `lib/scheduler/types.ts`, `lib/scheduler/store.ts`, `lib/scheduler/cron.ts`
- Create: `lib/scheduler/store.test.mjs`, `lib/scheduler/cron.test.mjs`
- Modify: `package.json`, `package-lock.json`

**Interfaces:**
- Produces: `ScheduleJob`, `ScheduleExecution`, `ScheduleStore.load(): Promise<ScheduleState>`, `ScheduleStore.update(mutator): Promise<ScheduleState>`, `validateScheduleInput(input): ValidatedScheduleInput`, `nextCronRun(cron, timeZone, after): string | null`.

- [x] **Step 1: Write failing store/cron tests** for atomic create/reload, malformed JSON preservation, required prompt/session, one-shot validation, invalid cron/timezone, `Asia/Shanghai`, DST transitions, and next-run calculation.
- [x] **Step 2: Run tests and verify RED** with `node --experimental-strip-types --test lib/scheduler/store.test.mjs lib/scheduler/cron.test.mjs`; expect missing modules/exports.
- [x] **Step 3: Implement the minimal model/store/cron helpers** and add `croner`; writes use temp-file + rename and all public times are ISO strings.
- [x] **Step 4: Re-run tests and verify GREEN**, including no silent overwrite of malformed state.
- [x] **Step 5: Commit** `feat: add persistent scheduler job model`.

### Task 2: Scheduler Lifecycle and Execution Rules

**Files:**
- Create: `lib/scheduler/service.ts`, `lib/scheduler/service.test.mjs`
- Test: `lib/scheduler/store.test.mjs`, `lib/scheduler/cron.test.mjs`

**Interfaces:**
- Consumes: Task 1 store/types/cron APIs.
- Produces: `SchedulerService.start(): Promise<void>`, `stop(): Promise<void>`, `list()`, `create(input)`, `setEnabled(id, enabled)`, `delete(id)`, and an injected `SchedulerSessionAdapter`.

- [x] **Step 1: Write failing fake-clock tests** for future one-shot dispatch, missed one-shot, cron recovery after downtime, sleep resume, no backfill, single pending while busy, skipped-count increments, pause/delete races, and stale running markers after restart.
- [x] **Step 2: Run `node --experimental-strip-types --test lib/scheduler/service.test.mjs` and verify RED** on missing service behavior.
- [x] **Step 3: Implement `SchedulerService`** with injected clock/timer/adapter, one owner timer, execution ids, atomic transitions, and bounded cron advancement.
- [x] **Step 4: Re-run all scheduler tests and verify GREEN**; assert no due job submits twice across stop/start.
- [x] **Step 5: Commit** `feat: implement scheduler lifecycle and recovery`.

### Task 3: Existing-Session Adapter and Server Startup

**Files:**
- Create: `lib/scheduler/session.ts`, `lib/scheduler/session.test.mjs`
- Modify: `instrumentation-node.ts`, `lib/rpc-manager.ts` only where existing session lifecycle hooks are required
- Create: `lib/scheduler/instrumentation.test.mjs`

**Interfaces:**
- Consumes: `SchedulerService` and existing `startRpcSession`, `getRpcSession`, wrapper prompt/idle APIs.
- Produces: production `SchedulerSessionAdapter`, `startScheduler(): Promise<SchedulerService>`, `stopScheduler(): Promise<void>`.

- [x] **Step 1: Write failing tests** for existing-wrapper reuse, stored cwd/model, unavailable-model failure, busy queueing, scheduler liveness, and no startup in build workers.
- [x] **Step 2: Run the new tests and verify RED** on missing adapter/startup hooks.
- [x] **Step 3: Implement the adapter and singleton startup** keyed by cwd + `PI_WEB_CONFIG_ROOT`; register shutdown cleanup without starting timers during build.
- [x] **Step 4: Run scheduler + existing rpc lifecycle tests and verify GREEN** (scheduler 19/19; six pre-existing rpc shutdown expectations still require native next-prompt event updates).
- [x] **Step 5: Commit** `feat: connect scheduler to pi sessions`.

### Task 4: Scheduler HTTP API

**Files:**
- Create: `app/api/schedules/route.ts`, `app/api/schedules/[jobId]/route.ts`
- Create: `app/api/schedules/route.test.mjs`, `app/api/schedules/[jobId]/route.test.mjs`

**Interfaces:**
- Consumes: global scheduler service and existing request authentication helpers.
- Produces: `GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/[jobId]` with sanitized job DTOs.

- [x] **Step 1: Write failing route tests** for list/create, defaults, invalid body/cron/timezone/session, pause/resume, delete, not-found, and unauthorized requests.
- [x] **Step 2: Run both route test files and verify RED** on missing routes.
- [x] **Step 3: Implement thin routes** using existing auth/error response conventions; PATCH accepts enabled state only.
- [x] **Step 4: Re-run route and scheduler tests and verify GREEN.**
- [x] **Step 5: Commit** `feat: add scheduler management api`.

### Task 5: WebUI Scheduler Manager

**Files:**
- Create: `components/SchedulerManager.tsx`, `components/SchedulerManager.test.mjs`
- Modify: the existing session-controls/sidebar component, locale message files, and `app/globals.css` as needed

**Interfaces:**
- Consumes: Task 4 API.
- Produces: create/list/pause/resume/delete UI with browser-timezone default and target-session picker.

- [x] **Step 1: Write failing UI/source tests** for form fields, `Intl.DateTimeFormat().resolvedOptions().timeZone`, once/cron switching, job status/error/skipped count, actions, delete confirmation, and responsive/touch classes.
- [x] **Step 2: Run the component test and verify RED** on missing manager/integration.
- [x] **Step 3: Implement the manager and sidebar entry** using existing dialog/panel, localization, and session-list patterns; refresh after mutations and poll only while open.
- [x] **Step 4: Run component tests, typecheck, and ESLint; verify GREEN.**
- [x] **Step 5: Commit** `feat: add scheduler manager ui`.

### Task 6: End-to-End Verification and Documentation

**Files:**
- Modify: `README.md` or fork usage documentation
- Create: `e2e/scheduler.mjs` or a focused temporary CDP acceptance script
- Test: all scheduler/route/component tests

**Interfaces:**
- Consumes: all previous tasks.
- Produces: documented scheduler behavior and reproducible acceptance evidence.

- [x] **Step 1: Add a failing browser acceptance script** for a short one-shot in an existing session, busy queue, pause/resume/delete, restart recovery, and downtime-missed behavior.
- [x] **Step 2: Run against an isolated pi-web port and confirm the unintegrated path fails for the expected reason.**
- [x] **Step 3: Complete any missing integration revealed by the browser run**, retaining the automated tests as the primary regression gate.
- [x] **Step 4: Run targeted tests, `npm run build`, typecheck, and ESLint; record exact results and unrelated baseline failures separately.**
- [x] **Step 5: Document storage, timezone, missed-job, single-process limitations and commit** `docs: document native scheduler`.

## Final verification

- Scheduler/API/UI/compaction/RPC targeted suite: 105/105 before the final once-pending regression; final scheduler/API/UI/compaction suite: 33/33.
- `npm run build` and `npx tsc --noEmit --pretty false`: passed.
- Isolated browser acceptance on port 30142: one-shot completed in the selected existing session; cron pause/resume passed; mobile width 390 had no overflow; temporary jobs were deleted.
- Full `npm test` retains unrelated pre-existing Windows ESM/MCP baseline failures; no upstream PR was created.
