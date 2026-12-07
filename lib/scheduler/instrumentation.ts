import { SchedulerService } from "./service";
import { SchedulerSessionAdapter } from "./session";
import { SchedulerStore } from "./store";

type SchedulerInstance = {
  key: string;
  service: SchedulerService;
  adapter: SchedulerSessionAdapter;
};

declare global {
  var __piWebScheduler: SchedulerInstance | undefined;
  var __piWebSchedulerStart: Promise<SchedulerService | undefined> | undefined;
}

function schedulerKey(): string {
  return `${process.cwd()}\0${process.env.PI_WEB_CONFIG_ROOT ?? ""}`;
}

/** Start the single process-local scheduler, except in Next build workers. */
export async function startScheduler(): Promise<SchedulerService | undefined> {
  if (process.env.NEXT_PHASE === "phase-production-build") return undefined;
  const existing = globalThis.__piWebScheduler;
  if (existing?.key === schedulerKey()) return existing.service;
  if (globalThis.__piWebSchedulerStart) return await globalThis.__piWebSchedulerStart;

  const start = (async () => {
    if (globalThis.__piWebScheduler) await stopScheduler();
    const adapter = new SchedulerSessionAdapter();
    const service = new SchedulerService({ store: new SchedulerStore(), adapter });
    globalThis.__piWebScheduler = { key: schedulerKey(), service, adapter };
    try {
      await service.start();
      return service;
    } catch (error) {
      globalThis.__piWebScheduler = undefined;
      await adapter.dispose();
      throw error;
    }
  })();
  globalThis.__piWebSchedulerStart = start;
  try {
    return await start;
  } finally {
    if (globalThis.__piWebSchedulerStart === start) globalThis.__piWebSchedulerStart = undefined;
  }
}

export async function stopScheduler(): Promise<void> {
  const instance = globalThis.__piWebScheduler;
  globalThis.__piWebScheduler = undefined;
  if (!instance) return;
  await instance.service.stop();
}
