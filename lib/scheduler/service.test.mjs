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

test("pause cancels a starting submission and late completion cannot resurrect it", async (t) => {
  const started = deferred();
  const submitted = deferred();
  const { service, advance } = setup(t, {
    submit: async () => { started.resolve(); return submitted.promise; },
    cancel: () => true,
  });
  const job = service.create(once);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  const tick = service.tick();
  await started.promise;
  service.setEnabled(job.id, false);
  assert.equal(service.list().jobs[0].pendingExecution, undefined);
  assert.equal(service.list().executions[0].status, "cancelled");
  submitted.resolve({});
  await tick;
  await Promise.resolve();
  assert.equal(service.list().executions[0].status, "cancelled");
});

test("delete preserves cancellation when a starting submission settles late", async (t) => {
  const started = deferred();
  const submitted = deferred();
  const { service, advance } = setup(t, {
    submit: async () => { started.resolve(); return submitted.promise; },
    cancel: () => true,
  });
  const job = service.create(once);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  const tick = service.tick();
  await started.promise;
  service.delete(job.id);
  assert.equal(service.list().executions[0].status, "cancelled");
  submitted.resolve({});
  await tick;
  await Promise.resolve();
  assert.equal(service.list().executions[0].status, "cancelled");
});

test("a late timer skips missed one-shot and cron occurrences instead of backfilling", async (t) => {
  const calls = [];
  const { service, advance } = setup(t, { submit: async () => { calls.push(1); return {}; } });
  const one = service.create(once);
  const recurring = service.create(cron);
  await service.start();
  advance("2026-12-07T05:00:00.000Z");
  await service.tick();
  assert.equal(calls.length, 0);
  const jobs = service.list().jobs;
  const missedOnce = jobs.find((job) => job.id === one.id);
  assert.equal(missedOnce.lastStatus, "missed");
  assert.equal(missedOnce.enabled, false);
  assert.equal(missedOnce.nextRunAt, undefined);
  const cronJob = jobs.find((job) => job.id === recurring.id);
  assert.equal(cronJob.skippedCount, 5);
  assert.equal(cronJob.nextRunAt, "2026-12-07T06:00:00.000Z");
});

test("sleep with a pending cron execution counts every missed occurrence", async (t) => {
  const pending = deferred();
  const { service, advance } = setup(t, { submit: async () => pending.promise });
  const job = service.create(cron);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  await service.tick();
  advance("2026-12-07T05:00:00.000Z");
  await service.tick();
  const current = service.list().jobs.find((item) => item.id === job.id);
  assert.equal(current.skippedCount, 4);
  assert.equal(current.nextRunAt, "2026-12-07T06:00:00.000Z");
  pending.resolve({});
  await Promise.resolve();
});

test("does not skip or clear a once job's own pending execution", async (t) => {
  const pending = deferred();
  const { service, advance } = setup(t, { submit: async () => pending.promise });
  const job = service.create(once);
  await service.start();
  advance("2026-12-07T01:00:00.000Z");
  await service.tick();
  advance("2026-12-07T02:00:00.000Z");
  await service.tick();
  const current = service.list().jobs.find((item) => item.id === job.id);
  assert.equal(current.pendingExecution.id, service.list().executions[0].id);
  assert.equal(current.lastStatus, undefined);
  assert.equal(service.list().executions.filter((item) => item.status === "skipped").length, 0);
  pending.resolve({});
  await Promise.resolve();
});

test("trims successful execution history after every dispatch", async (t) => {
  const { service, advance } = setup(t, { submit: async () => ({}) });
  service.create(cron);
  await service.start();
  for (let hour = 1; hour <= 201; hour += 1) {
    advance(new Date(Date.UTC(2026, 11, 7, hour)).toISOString());
    await service.tick();
    await Promise.resolve();
  }
  assert.equal(service.list().executions.length, 200);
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
