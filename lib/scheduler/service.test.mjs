import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { SchedulerStore } = await jiti.import("./store.ts");
const { SchedulerService } = await jiti.import("./service.ts");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup(t, adapter = { submit: async () => ({}) }) {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-scheduler-service-"));
  let now = new Date("2026-12-07T00:00:00.000Z");
  const store = new SchedulerStore(join(dir, "schedules.json"), () => now);
  const timers = new Map();
  let timerId = 0;
  const clock = {
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
  };
  const service = new SchedulerService({ store, adapter, clock });
  t.after(async () => { await service.stop(); rmSync(dir, { recursive: true, force: true }); });
  return { store, service, clock, advance: (date) => { now = new Date(date); }, timers };
}

const once = {
  name: "Once", prompt: "Run once", sessionId: "session-1", cwd: "C:/work",
  kind: "once", dueAt: "2026-12-07T01:00:00.000Z", timeZone: "UTC", enabled: true,
};
const cron = {
  ...once, name: "Cron", kind: "cron", cron: "0 * * * *", dueAt: undefined,
};

test("dispatches a future one-shot exactly once", async (t) => {
  const calls = [];
  const { service, advance } = setup(t, { submit: async (job, execution) => { calls.push({ job, execution }); return {}; } });
  const job = service.create(once);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  await service.tick();
  await service.tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].job.id, job.id);
  assert.equal(service.list().executions[0].status, "completed");
});

test("marks a one-shot missed during downtime without submitting it", async (t) => {
  const calls = [];
  const { service, store, advance } = setup(t, { submit: async () => { calls.push(1); } });
  const job = store.createJob(once);
  advance("2026-12-07T02:00:00.000Z");
  await service.start();
  assert.equal(calls.length, 0);
  assert.equal(service.list().jobs.find((item) => item.id === job.id).lastStatus, "missed");
});

test("recovers cron after downtime without backfilling every occurrence", async (t) => {
  const calls = [];
  const { service, store, advance } = setup(t, { submit: async () => { calls.push(1); } });
  const job = store.createJob(cron);
  advance("2026-12-08T00:00:00.000Z");
  await service.start();
  const restored = service.list().jobs.find((item) => item.id === job.id);
  assert.equal(calls.length, 0);
  assert.ok(restored.skippedCount > 0);
  assert.ok(new Date(restored.nextRunAt) > new Date("2026-12-08T00:00:00.000Z"));
});

test("keeps one pending cron execution and counts later occurrences as skipped", async (t) => {
  const pending = deferred();
  const calls = [];
  const { service, advance } = setup(t, { submit: async () => { calls.push(1); return pending.promise; } });
  service.create(cron);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  await service.tick();
  advance("2026-12-07T02:00:00.000Z");
  await service.tick();
  assert.equal(calls.length, 1);
  assert.equal(service.list().jobs[0].skippedCount, 1);
  pending.resolve({});
  await Promise.resolve();
});

test("pause and delete cancel an unsubmitted pending execution", async (t) => {
  const calls = [];
  const { service, advance } = setup(t, { submit: async () => { calls.push(1); } });
  const job = service.create(once);
  await service.start();
  service.setEnabled(job.id, false);
  advance("2026-12-07T01:00:00.000Z");
  await service.tick();
  assert.equal(calls.length, 0);
  service.setEnabled(job.id, true);
  service.delete(job.id);
  assert.equal(service.list().jobs.length, 0);
});

test("restart fails stale running markers instead of duplicating them", async (t) => {
  const calls = [];
  const { service, store } = setup(t, { submit: async () => { calls.push(1); } });
  const job = store.createJob(once);
  store.update((state) => {
    state.jobs[0].pendingExecution = { id: "old-run", dueAt: once.dueAt };
    state.executions.push({ id: "old-run", jobId: job.id, status: "running", trigger: "schedule", dueAt: once.dueAt });
  });
  await service.start();
  assert.equal(calls.length, 0);
  assert.equal(service.list().executions[0].status, "failed");
  assert.equal(service.list().jobs[0].pendingExecution, undefined);
});
