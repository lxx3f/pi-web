import { Cron } from "croner";
import type { ScheduleJobInput } from "./types";

export class ScheduleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScheduleValidationError";
  }
}

export type ScheduleInput = Pick<ScheduleJobInput, "kind" | "dueAt" | "cron" | "timeZone">;

function validDate(value: string | undefined): Date {
  if (!value) throw new ScheduleValidationError("A one-shot due date is required");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new ScheduleValidationError("Schedule date must be a valid ISO date");
  return date;
}

export function nextCronRun(expression: string, timeZone: string, after = new Date()): string | null {
  if (!expression?.trim()) throw new ScheduleValidationError("Cron expression is required");
  let cron: Cron;
  try {
    cron = new Cron(expression, { timezone: timeZone, paused: true });
  } catch (error) {
    throw new ScheduleValidationError(`Invalid cron schedule: ${error instanceof Error ? error.message : String(error)}`);
  }
  const next = cron.nextRun(after);
  cron.stop();
  return next?.toISOString() ?? null;
}

export function nextRunAt(schedule: ScheduleInput, now = new Date()): string | undefined {
  if (schedule.kind === "once") {
    const at = validDate(schedule.dueAt);
    return at.getTime() > now.getTime() ? at.toISOString() : undefined;
  }
  if (schedule.kind !== "cron") throw new ScheduleValidationError("Schedule kind must be once or cron");
  return nextCronRun(schedule.cron ?? "", schedule.timeZone, now) ?? undefined;
}

export function validateScheduleInput<T extends ScheduleInput>(input: T, now = new Date()): T & { nextRunAt?: string } {
  if (input.kind !== "once" && input.kind !== "cron") throw new ScheduleValidationError("Schedule kind must be once or cron");
  if (!input.timeZone?.trim()) throw new ScheduleValidationError("An IANA timezone is required");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: input.timeZone }).format();
  } catch {
    throw new ScheduleValidationError("An IANA timezone is required");
  }
  const next = nextRunAt(input, now);
  if (input.kind === "once" && !next) throw new ScheduleValidationError("One-shot schedule must be in the future");
  return { ...input, nextRunAt: next };
}
