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

test("shows final one-shot status, pending state, and the target session", () => {
  assert.match(source, /function jobStatus/);
  assert.match(source, /job\.pendingExecution\) return t\("scheduler\.running"\)/);
  assert.match(source, /job\.kind === "once" && job\.lastStatus/);
  assert.match(source, /job\.kind === "cron" \|\| \(job\.enabled && !job\.lastStatus\)/);
  assert.doesNotMatch(source, /job\.kind === "cron" && !job\.lastStatus/);
  assert.match(source, /function sessionLabel/);
  assert.match(source, /sessionLabel\(sessions, job\.sessionId\)/);
  assert.doesNotMatch(source, /cwd: session\.cwd/);
});

test("shows the saved prompt in each job card", () => {
  assert.match(source, /className="scheduler-job-prompt"/);
  assert.match(source, /\{job\.prompt\}/);
});

test("scheduler session picker filters by name, id, and working directory", () => {
  assert.match(source, /sessionQuery/);
  assert.match(source, /filteredSessions/);
  assert.match(source, /type="search"/);
  assert.match(source, /session\.name[\s\S]*session\.id[\s\S]*session\.cwd/);
  assert.match(source, /chat\.noMatchingSessions/);
});

test("app shell places the scheduler entry after generate title and renders the manager", () => {
  assert.match(shell, /SchedulerManager/);
  assert.match(shell, /schedulerOpen/);
  assert.match(shell, /common\.scheduler/);
  const titleIndex = shell.indexOf('data-mobile-toolbar-action={mobile ? "name" : undefined}');
  const schedulerIndex = shell.indexOf('{renderSchedulerButton(mobile)}');
  assert.ok(titleIndex >= 0 && schedulerIndex > titleIndex, "scheduler follows the title action");
  assert.equal((shell.match(/setSchedulerOpen\(true\)/g) || []).length, 1, "only the top entry opens the scheduler");
});
