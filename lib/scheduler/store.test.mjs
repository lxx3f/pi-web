import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { SchedulerStore, SchedulerStoreError } = await jiti.import("./store.ts");

function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-scheduler-"));
  const file = join(dir, "schedules.json");
  return { dir, file, store: new SchedulerStore(file) };
}

const validJob = {
  name: "Nightly check",
  prompt: "Run the nightly check",
  sessionId: "session-1",
  cwd: "C:/work/project",
  kind: "once",
  dueAt: "2099-01-02T03:04:05.000Z",
  timeZone: "Asia/Shanghai",
  enabled: true,
};

test("creates and reloads a persistent job with an atomic JSON state", (t) => {
  const { dir, file, store } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const job = store.createJob(validJob);
  assert.ok(job.id);
  assert.equal(job.nextRunAt, validJob.dueAt);
  assert.equal(job.skippedCount, 0);
  const reloaded = new SchedulerStore(file);
  assert.deepEqual(reloaded.getState().jobs, [job]);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, 1);
});

test("uses a prompt-based name when the optional name is blank", (t) => {
  const { dir, store } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const job = store.createJob({ ...validJob, name: "   " });
  assert.equal(job.name, validJob.prompt);
});

test("does not replace malformed JSON when creating a job", (t) => {
  const { dir, file } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(file, "{ definitely not json", "utf8");
  assert.throws(() => new SchedulerStore(file), SchedulerStoreError);
  assert.equal(readFileSync(file, "utf8"), "{ definitely not json");
});

test("rejects invalid names, prompts, sessions, paths, and schedules", (t) => {
  const { dir, store } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const patch of [
    { prompt: "" },
    { sessionId: "" },
    { cwd: "relative/path" },
    { dueAt: "not-a-date" },
    { dueAt: "2000-01-01T00:00:00.000Z" },
    { timeZone: "Not/AZone" },
    { kind: "cron", cron: "not cron", dueAt: undefined },
    { kind: "cron", cron: "0 9 * * *", timeZone: "Not/AZone", dueAt: undefined },
  ]) {
    assert.throws(() => store.createJob({ ...validJob, ...patch }));
  }
});
