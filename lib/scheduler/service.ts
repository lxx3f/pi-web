import { randomUUID } from "node:crypto";
import { nextCronRun, nextRunAt } from "./cron";
import { SchedulerStore } from "./store";
import type { ScheduleExecution, ScheduleJob, ScheduleJobInput, ScheduleState, SchedulerAdapter } from "./types";

export type SchedulerClock = {
  now: () => Date;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export type SchedulerSessionAdapter = SchedulerAdapter;

const MAX_CRON_ADVANCE = 1000;
const MAX_TIMER_DELAY = 60_000;

export class SchedulerService {
  private readonly store: SchedulerStore;
  private readonly adapter: SchedulerSessionAdapter;
  private readonly clock: SchedulerClock;
  private started = false;
  private timer: unknown;
  private timerDueAt: number | undefined;
  private ticking = false;

  constructor(options: { store: SchedulerStore; adapter: SchedulerSessionAdapter; clock?: SchedulerClock }) {
    this.store = options.store;
    this.adapter = options.adapter;
    this.clock = options.clock ?? {
      now: () => new Date(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.recover();
    this.scheduleTimer();
  }

  async stop(): Promise<void> {
    this.started = false;
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.timerDueAt = undefined;
    await this.adapter.dispose?.();
  }

  list(): ScheduleState {
    return this.store.getState();
  }

  create(input: ScheduleJobInput): ScheduleJob {
    const job = this.store.createJob(input);
    this.scheduleTimer();
    return job;
  }

  setEnabled(id: string, enabled: boolean): ScheduleJob {
    let result: ScheduleJob | undefined;
    this.store.update((state) => {
      const job = state.jobs.find((item) => item.id === id);
      if (!job) throw new Error("Schedule job not found");
      job.enabled = enabled;
      job.updatedAt = this.clock.now().toISOString();
      if (!enabled) {
        job.nextRunAt = undefined;
        this.cancelPending(state, job);
      } else {
        job.nextRunAt = nextRunAt(job, this.clock.now());
        if (job.kind === "once" && !job.nextRunAt) {
          job.enabled = false;
          job.lastStatus = "missed";
        }
      }
      result = structuredClone(job);
    });
    this.scheduleTimer();
    return result!;
  }

  delete(id: string): void {
    this.store.update((state) => {
      const job = state.jobs.find((item) => item.id === id);
      if (!job) throw new Error("Schedule job not found");
      this.cancelPending(state, job);
      state.jobs = state.jobs.filter((item) => item.id !== id);
    });
    this.scheduleTimer();
  }

  async runNow(id: string): Promise<ScheduleExecution> {
    const job = this.store.getState().jobs.find((item) => item.id === id);
    if (!job) throw new Error("Schedule job not found");
    if (job.pendingExecution) {
      const pending = this.store.getState().executions.find((item) => item.id === job.pendingExecution?.id);
      if (pending) return pending;
    }
    const execution = await this.dispatch(job, this.clock.now().toISOString(), "manual");
    if (!execution) throw new Error("Schedule job could not be dispatched");
    return execution;
  }

  /** Run one due-job scan. The production timer and tests both use this single path. */
  async tick(): Promise<void> {
    if (!this.started || this.ticking) return;
    this.ticking = true;
    try {
      const now = this.clock.now();
      // A timer that wakes long after its scheduled deadline indicates sleep or
      // a suspended process. Advance missed work before considering dispatch;
      // ordinary event-loop delays still run a due prompt normally.
      if (this.timerDueAt !== undefined && now.getTime() - this.timerDueAt > MAX_TIMER_DELAY) {
        this.recoverMissed(now);
      }
      const jobs = this.store.getState().jobs;
      for (const job of jobs) {
        if (!job.enabled || !job.nextRunAt) continue;
        if (new Date(job.nextRunAt).getTime() > now.getTime()) continue;
        if (job.pendingExecution) {
          this.skipDue(job, now);
          continue;
        }
        void this.dispatch(job, job.nextRunAt, "schedule").catch(() => undefined);
      }
      // A slow session must not stop the owner timer from observing later
      // occurrences and applying the single-pending/skip policy.
      await Promise.resolve();
    } finally {
      this.ticking = false;
      this.scheduleTimer();
    }
  }

  private recoverMissed(now: Date): void {
    this.store.update((state) => {
      for (const job of state.jobs) {
        if (!job.enabled || !job.nextRunAt) continue;
        if (job.pendingExecution) {
          if (job.kind === "cron" && new Date(job.nextRunAt).getTime() < now.getTime()) this.skipDueInState(state, job, now);
          continue;
        }
        if (new Date(job.nextRunAt).getTime() >= now.getTime()) continue;
        if (job.kind === "once") {
          job.enabled = false;
          job.nextRunAt = undefined;
          job.lastStatus = "missed";
          job.lastRunAt = now.toISOString();
          state.executions.push(this.execution(job, "missed", job.dueAt ?? now.toISOString()));
        } else {
          this.advanceCron(job, now, state);
        }
      }
      this.trimExecutions(state);
    });
  }

  private recover(): void {
    const now = this.clock.now();
    this.store.update((state) => {
      for (const execution of state.executions) {
        if (execution.status === "running" || execution.status === "queued") {
          execution.status = "failed";
          execution.finishedAt = now.toISOString();
          execution.error = "Scheduler restarted before execution completed";
        }
      }
      for (const job of state.jobs) {
        if (job.pendingExecution) {
          const pending = state.executions.find((item) => item.id === job.pendingExecution?.id);
          if (pending?.status === "failed") {
            job.pendingExecution = undefined;
            job.lastStatus = "failed";
            job.lastError = pending.error;
          }
        }
        if (!job.enabled) continue;
        if (job.kind === "once") {
          if (job.nextRunAt && new Date(job.nextRunAt).getTime() <= now.getTime()) {
            job.enabled = false;
            job.nextRunAt = undefined;
            job.lastStatus = "missed";
            job.lastRunAt = now.toISOString();
            state.executions.push(this.execution(job, "missed", job.dueAt ?? now.toISOString()));
          }
        } else if (job.nextRunAt && new Date(job.nextRunAt).getTime() <= now.getTime()) {
          this.advanceCron(job, now, state);
        }
      }
      this.trimExecutions(state);
    });
  }

  private async dispatch(job: ScheduleJob, dueAt: string, trigger: "schedule" | "manual"): Promise<ScheduleExecution | undefined> {
    const execution = this.execution(job, "queued", dueAt, trigger);
    this.store.update((state) => {
      const current = state.jobs.find((item) => item.id === job.id);
      if (!current || (!current.enabled && trigger === "schedule") || current.pendingExecution) return;
      current.pendingExecution = { id: execution.id, dueAt };
      if (current.kind === "once") {
        current.enabled = false;
        current.nextRunAt = undefined;
      } else {
        current.nextRunAt = nextCronRun(current.cron ?? "", current.timeZone, new Date(dueAt)) ?? undefined;
      }
      state.executions.push(execution);
      this.trimExecutions(state);
    });
    const current = this.store.getState().jobs.find((item) => item.id === job.id);
    if (!current?.pendingExecution || current.pendingExecution.id !== execution.id) return undefined;
    this.markExecution(execution.id, "running");
    try {
      const result = await this.adapter.submit(structuredClone(current), structuredClone(execution));
      this.store.update((state) => {
        const item = state.executions.find((entry) => entry.id === execution.id);
        const owner = state.jobs.find((entry) => entry.id === job.id);
        if (!item || item.status === "cancelled" || (owner && owner.pendingExecution?.id !== execution.id)) return;
        item.status = "completed";
        item.startedAt ??= this.clock.now().toISOString();
        item.finishedAt = this.clock.now().toISOString();
        item.sessionId = result.sessionId;
        if (owner) {
          owner.pendingExecution = undefined;
          owner.lastRunAt = item.finishedAt;
          owner.lastStatus = "completed";
          owner.lastError = undefined;
        }
      });
    } catch (error) {
      this.store.update((state) => {
        const item = state.executions.find((entry) => entry.id === execution.id);
        const owner = state.jobs.find((entry) => entry.id === job.id);
        if (!item || item.status === "cancelled" || (owner && owner.pendingExecution?.id !== execution.id)) return;
        item.status = "failed";
        item.finishedAt = this.clock.now().toISOString();
        item.error = error instanceof Error ? error.message : String(error);
        if (owner) {
          owner.pendingExecution = undefined;
          owner.lastRunAt = item.finishedAt;
          owner.lastStatus = "failed";
          owner.lastError = item.error;
        }
      });
    }
    return this.store.getState().executions.find((item) => item.id === execution.id);
  }

  private skipDue(job: ScheduleJob, now: Date): void {
    this.store.update((state) => {
      const current = state.jobs.find((item) => item.id === job.id);
      if (current) this.skipDueInState(state, current, now);
    });
  }

  private skipDueInState(state: ScheduleState, current: ScheduleJob, now: Date): void {
    if (!current.pendingExecution || current.kind === "once") return;
    const dueAt = current.nextRunAt ?? now.toISOString();
    const skipped = current.kind === "cron" ? this.advanceCron(current, now, state) : 1;
    if (current.kind !== "cron") current.nextRunAt = undefined;
    if (skipped > 0) {
      current.lastStatus = "skipped";
      state.executions.push(this.execution(current, "skipped", dueAt));
    }
    this.trimExecutions(state);
  }

  private advanceCron(job: ScheduleJob, now: Date, state: ScheduleState): number {
    let cursor = job.nextRunAt;
    let skipped = 0;
    while (cursor && new Date(cursor).getTime() <= now.getTime() && skipped < MAX_CRON_ADVANCE) {
      skipped += 1;
      cursor = nextCronRun(job.cron ?? "", job.timeZone, new Date(cursor)) ?? undefined;
    }
    if (cursor && new Date(cursor).getTime() <= now.getTime()) {
      cursor = nextCronRun(job.cron ?? "", job.timeZone, now) ?? undefined;
    }
    job.skippedCount += skipped;
    job.nextRunAt = cursor;
    if (skipped) job.lastStatus = "skipped";
    this.trimExecutions(state);
    return skipped;
  }

  private cancelPending(state: ScheduleState, job: ScheduleJob): void {
    if (!job.pendingExecution) return;
    const executionId = job.pendingExecution.id;
    const execution = state.executions.find((item) => item.id === executionId);
    const cancelledBeforeAdmission = this.adapter.cancel?.(executionId) ?? false;
    // A running/submitted prompt belongs to the target session and cannot be
    // withdrawn. Queued or still-starting submissions can be cancelled safely.
    if (execution?.status === "queued" || cancelledBeforeAdmission) {
      if (execution) {
        execution.status = "cancelled";
        execution.finishedAt = this.clock.now().toISOString();
      }
      job.lastStatus = "cancelled";
      job.pendingExecution = undefined;
    }
  }

  private markExecution(id: string, status: "running"): void {
    this.store.update((state) => {
      const execution = state.executions.find((item) => item.id === id);
      if (execution) {
        execution.status = status;
        execution.startedAt = this.clock.now().toISOString();
      }
    });
  }

  private execution(job: ScheduleJob, status: ScheduleExecution["status"], dueAt: string, trigger: "schedule" | "manual" = "schedule"): ScheduleExecution {
    return { id: randomUUID(), jobId: job.id, status, trigger, dueAt, finishedAt: status === "missed" || status === "skipped" ? this.clock.now().toISOString() : undefined };
  }

  private trimExecutions(state: ScheduleState): void {
    if (state.executions.length > 200) state.executions.splice(0, state.executions.length - 200);
  }

  private scheduleTimer(): void {
    if (!this.started || this.timer !== undefined) return;
    const now = this.clock.now().getTime();
    const next = this.store.getState().jobs
      .filter((job) => job.enabled && job.nextRunAt)
      .map((job) => new Date(job.nextRunAt!).getTime())
      .filter((time) => Number.isFinite(time))
      .sort((a, b) => a - b)[0];
    const delay = next === undefined ? MAX_TIMER_DELAY : Math.max(0, Math.min(MAX_TIMER_DELAY, next - now));
    this.timerDueAt = now + delay;
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      void this.tick();
    }, delay);
  }
}
