import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { nextCronRun, nextRunAt, validateScheduleInput } = await jiti.import("./cron.ts");

test("computes the next cron run in Asia/Shanghai", () => {
  const now = new Date("2026-12-07T00:00:00.000Z");
  assert.equal(nextCronRun("0 9 * * *", "Asia/Shanghai", now), "2026-12-07T01:00:00.000Z");
  assert.equal(nextRunAt({ kind: "cron", cron: "0 9 * * *", timeZone: "Asia/Shanghai" }, now), "2026-12-07T01:00:00.000Z");
});

test("uses the timezone's DST offset for future cron runs", () => {
  assert.equal(nextCronRun("0 9 * * *", "America/New_York", new Date("2026-07-01T00:00:00.000Z")), "2026-07-01T13:00:00.000Z");
  assert.equal(nextCronRun("0 9 * * *", "America/New_York", new Date("2026-12-01T00:00:00.000Z")), "2026-12-01T14:00:00.000Z");
});

test("validates one-shot times and returns no next run after they pass", () => {
  const input = { kind: "once", dueAt: "2026-12-07T01:00:00.000Z", timeZone: "UTC" };
  assert.equal(validateScheduleInput(input, new Date("2026-12-07T00:00:00.000Z")).nextRunAt, input.dueAt);
  assert.equal(nextRunAt(input, new Date("2026-12-07T02:00:00.000Z")), undefined);
  assert.throws(() => validateScheduleInput(input, new Date("2026-12-07T02:00:00.000Z")));
});
