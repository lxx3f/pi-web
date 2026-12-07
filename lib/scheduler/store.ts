import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { writePrivateFileAtomicSync } from "../atomic-file";
import { validateScheduleInput } from "./cron";
import type { ScheduleJob, ScheduleJobInput, ScheduleState } from "./types";

export class SchedulerStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchedulerStoreError";
  }
}

export function getSchedulerPath(): string {
  return join(process.env.PI_WEB_CONFIG_ROOT || join(homedir(), ".pi", "web"), "schedules.json");
}

function emptyState(): ScheduleState {
  return { version: 1, jobs: [], executions: [] };
}

function readState(path: string): ScheduleState {
  if (!existsSync(path)) return emptyState();
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new SchedulerStoreError(`Failed to read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || (parsed as { version?: unknown }).version !== 1
    || !Array.isArray((parsed as { jobs?: unknown }).jobs) || !Array.isArray((parsed as { executions?: unknown }).executions)) {
    throw new SchedulerStoreError(`Failed to read ${path}: invalid scheduler state`);
  }
  return parsed as ScheduleState;
}

function validateInput(input: ScheduleJobInput, now: Date): void {
  if (!input.name?.trim()) throw new SchedulerStoreError("Job name is required");
  if (!input.prompt?.trim()) throw new SchedulerStoreError("Job prompt is required");
  if (!input.sessionId?.trim()) throw new SchedulerStoreError("An existing session is required");
  if (!input.cwd || !isAbsolute(input.cwd)) throw new SchedulerStoreError("Job cwd must be an absolute path");
  validateScheduleInput(input, now);
}

export class SchedulerStore {
  readonly path: string;
  private state: ScheduleState;
  private readonly now: () => Date;

  constructor(path = getSchedulerPath(), now: () => Date = () => new Date()) {
    this.path = path;
    this.now = now;
    this.state = readState(path);
  }

  getState(): ScheduleState {
    return structuredClone(this.state);
  }

  reload(): ScheduleState {
    this.state = readState(this.path);
    return this.getState();
  }

  update(mutator: (state: ScheduleState) => void): ScheduleState {
    const next = structuredClone(this.state);
    mutator(next);
    this.write(next);
    this.state = next;
    return this.getState();
  }

  createJob(input: ScheduleJobInput): ScheduleJob {
    const nowDate = this.now();
    validateInput(input, nowDate);
    const now = nowDate.toISOString();
    const schedule = validateScheduleInput(input, nowDate);
    const job: ScheduleJob = {
      ...input,
      name: input.name.trim(),
      prompt: input.prompt.trim(),
      sessionId: input.sessionId.trim(),
      timeZone: input.timeZone.trim(),
      enabled: input.enabled ?? true,
      id: randomUUID(),
      skippedCount: 0,
      createdAt: now,
      updatedAt: now,
      nextRunAt: input.enabled === false ? undefined : schedule.nextRunAt,
    };
    const next = { ...this.state, jobs: [...this.state.jobs, job] };
    this.write(next);
    this.state = next;
    return structuredClone(job);
  }

  private write(state: ScheduleState): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writePrivateFileAtomicSync(this.path, `${JSON.stringify(state, null, 2)}\n`);
  }
}
