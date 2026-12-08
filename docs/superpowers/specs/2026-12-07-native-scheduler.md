# Native Scheduler Design

**Date:** 2026-12-07
**Status:** Implemented; targeted verification passed

## Goal

Add native scheduled prompts to the pi-web fork. Jobs run in a specified existing session, preserve that session's context, survive pi-web restarts, and are manageable from the WebUI without a Pi extension.

## Confirmed Product Rules

- Support one-shot ISO/date-time jobs and recurring cron jobs.
- The user selects an existing session; its cwd and model are reused when the job executes.
- A busy session queues the prompt through the existing session queue.
- A recurring job has at most one pending execution. If its previous execution is still queued or running, later occurrences are skipped.
- Skip every occurrence missed while pi-web or the machine was stopped/asleep. Never backfill. A missed one-shot is marked `missed`.
- Save the creator browser's IANA timezone, such as `Asia/Shanghai`, with each cron job.
- Support create, list, pause, resume, and delete in the WebUI.
- Persist jobs and restore them after restart. No automatic execution during Next.js build or in a second scheduler owner.

## Architecture

### Global scheduler owner

Create `lib/scheduler/` with focused modules:

- `types.ts`: `ScheduleJob`, `ScheduleExecution`, public DTOs, and validation types.
- `store.ts`: atomic JSON persistence, corruption-safe reads, and job/execution updates.
- `cron.ts`: cron validation and next-occurrence calculation using a timezone-aware cron library (`croner`).
- `service.ts`: global lifecycle, due-job scanning, missed-job advancement, single-pending guards, and execution dispatch.
- `session.ts`: adapter around `startRpcSession`/`getRpcSession`, session liveness, busy inspection, and queued prompt submission.

`instrumentation.ts` calls `startScheduler()` once on server startup. The singleton key includes cwd and `PI_WEB_CONFIG_ROOT`; Next.js build workers return without starting timers. The service owns one timer and all job transitions in that process.

The first version supports one pi-web scheduler process per configuration root. Multiple browser tabs are safe because they use the same service. Running two independent pi-web processes against the same store is unsupported until cross-process leases are added; the UI/documentation must state this rather than claiming distributed locking.

### Persistence

Store JSON under the pi-web config root, defaulting to `~/.pi/web/schedules.json`. Writes use a temporary file, flush, and atomic rename. A malformed store is preserved for diagnosis and surfaced as a scheduler error; it is not silently overwritten.

Each job contains:

```ts
interface ScheduleJob {
  id: string;
  name: string;
  prompt: string;
  sessionId: string;
  cwd: string;
  modelId?: string;
  kind: "once" | "cron";
  dueAt?: string;
  cron?: string;
  timeZone: string;
  enabled: boolean;
  nextRunAt?: string;
  pendingExecution?: { id: string; dueAt: string };
  lastRunAt?: string;
  lastStatus?: "completed" | "failed" | "missed" | "skipped";
  lastError?: string;
  skippedCount: number;
  createdAt: string;
  updatedAt: string;
}
```

Keep a bounded recent execution list for the manager UI. Do not write scheduler management commands into the target session history.

### Recovery and missed jobs

On startup and after a timer resumes from sleep:

1. Load and validate jobs.
2. A one-shot whose due time is past becomes `missed`; do not execute it.
3. For cron, advance `nextRunAt` to the first occurrence strictly after now, counting skipped occurrences. Never enumerate an unbounded backlog; calculate/advance efficiently and cap reported counts if necessary.
4. Clear stale pending/running execution markers from the previous process and record them as missed/interrupted according to the stored execution state.
5. Schedule only future occurrences.

A job paused before downtime remains paused. Pausing clears a queued-but-not-submitted pending execution; an already submitted session prompt cannot be withdrawn and must be shown as running.

### Session execution

The session adapter uses the existing `startRpcSession` path with `autoOpen: false`, `createIfMissing: true`, stored cwd/model, and a scheduler liveness provider so idle eviction cannot kill an active/queued job. It reuses an already running wrapper when present.

The create route derives cwd from the live wrapper or the selected session file header (`authoritativeCwd`), never from a browser-supplied path; a missing target returns 404.

At dispatch, verify the job is still enabled and its execution is still the current pending one. If the stored model is unavailable, fail that execution visibly rather than silently selecting another model. Use the session's current model when no override was saved.

If the wrapper is busy, retain exactly one pending execution and let the existing prompt queue preserve order. Additional occurrences for that job increment `skippedCount`. If the session cannot start or accept the prompt, record `failed` with the error and schedule the next future cron occurrence.

### HTTP and authorization

Add thin routes using the existing local pi-web authentication/authorization checks:

- `GET/POST /api/schedules`
- `PATCH/DELETE /api/schedules/[jobId]`

POST validates prompt, session, kind, due date/cron, and IANA timezone. PATCH supports pause/resume only. DELETE removes the job and any unsubmitted pending execution. Routes call the same global service and return sanitized DTOs; they never expose provider credentials.

### WebUI

Add a Scheduler entry to the main menu immediately after Generate title:

- Create form: name, prompt, searchable existing-session picker (session name/id/cwd), one-shot/cron selector, date-time or cron expression, and timezone defaulting to `Intl.DateTimeFormat().resolvedOptions().timeZone`.
- Job list: full saved prompt, next run, target session, schedule, enabled/paused state, last result/error, and skipped count.
- Pause/resume and delete actions with confirmation for delete.
- Refresh after mutations and poll while the panel is open; no new global socket protocol is required for the first version.

The manager follows existing dialog/panel, responsive, localization, and touch-target patterns.

## Verification

Targeted scheduler/service/route/component tests, typecheck, production build, and browser checks for menu placement, session search, and saved-prompt display passed.

1. Store tests: atomic writes, reload, malformed data, pause/delete, and bounded history.
2. Cron tests with fake time: IANA timezone validation, DST transitions, far-past recovery, and no backfill.
3. Service tests: one-shot execution, missed one-shot, recurring recovery, sleep resume, single pending, busy queue, pause/delete races, and restart recovery.
4. Session adapter tests: existing wrapper reuse, autoOpen false, liveness, unavailable model failure, and no duplicate prompt submission.
5. Route/UI tests: validation, authorization, CRUD, timezone default, status rendering, and responsive controls.
6. Run targeted tests, typecheck, ESLint, and production build.
7. Browser acceptance: create a short one-shot for an existing session, verify it appears in history and runs once; verify busy queue, pause/resume/delete, restart recovery, and that a job due during a stopped server is marked missed without running.
