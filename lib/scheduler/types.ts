export type ScheduleKind = "once" | "cron";

export type ScheduleJob = {
  id: string;
  name: string;
  prompt: string;
  sessionId: string;
  cwd: string;
  modelId?: string;
  modelProvider?: string;
  kind: ScheduleKind;
  dueAt?: string;
  cron?: string;
  timeZone: string;
  enabled: boolean;
  nextRunAt?: string;
  pendingExecution?: { id: string; dueAt: string };
  lastRunAt?: string;
  lastStatus?: "completed" | "failed" | "missed" | "skipped" | "cancelled";
  lastError?: string;
  skippedCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ScheduleJobInput = Omit<ScheduleJob, "id" | "name" | "createdAt" | "updatedAt" | "nextRunAt" | "pendingExecution" | "lastRunAt" | "lastStatus" | "lastError" | "skippedCount"> & { name?: string };

export type ScheduleExecutionStatus = "queued" | "running" | "completed" | "failed" | "missed" | "skipped" | "cancelled";

export type ScheduleExecution = {
  id: string;
  jobId: string;
  status: ScheduleExecutionStatus;
  trigger: "schedule" | "manual";
  dueAt: string;
  startedAt?: string;
  finishedAt?: string;
  sessionId?: string;
  error?: string;
};

export type ScheduleState = {
  version: 1;
  jobs: ScheduleJob[];
  executions: ScheduleExecution[];
};

// Descriptive aliases keep the service API readable while the persisted DTOs
// retain the names used by the scheduler design.
export type SchedulerJob = ScheduleJob;
export type SchedulerJobInput = ScheduleJobInput;
export type SchedulerRun = ScheduleExecution;
export type SchedulerState = ScheduleState;

export type SchedulerAdapter = {
  submit(job: ScheduleJob, execution: ScheduleExecution): Promise<{ sessionId?: string }>;
  /** Cancel only before prompt admission; an already submitted prompt remains owned by the session. */
  cancel?(executionId: string): boolean;
  dispose?(): Promise<void>;
};
