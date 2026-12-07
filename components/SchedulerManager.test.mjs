import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./SchedulerManager.tsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");

test("scheduler manager exposes the create form and browser timezone default", () => {
  assert.match(source, /Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone/);
  assert.match(source, /name=\"prompt\"/);
  assert.match(source, /name=\"sessionId\"/);
  assert.match(source, /name=\"kind\"/);
  assert.match(source, /name=\"dueAt\"/);
  assert.match(source, /name=\"cron\"/);
  assert.match(source, /name=\"timeZone\"/);
});

test("scheduler manager lists status and uses pause/resume/delete actions", () => {
  assert.match(source, /\/api\/schedules/);
  assert.match(source, /method: \"PATCH\"/);
  assert.match(source, /method: \"DELETE\"/);
  assert.match(source, /window\.confirm/);
  assert.match(source, /skippedCount/);
  assert.match(source, /lastError/);
  assert.match(source, /setInterval/);
});

test("app shell has a scheduler entry and renders the manager", () => {
  assert.match(shell, /SchedulerManager/);
  assert.match(shell, /schedulerOpen/);
  assert.match(shell, /common\.scheduler/);
});
