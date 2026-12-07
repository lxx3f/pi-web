import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = mkdtempSync(join(tmpdir(), "pi-scheduler-routes-"));
const previousRoot = process.env.PI_WEB_CONFIG_ROOT;
process.env.PI_WEB_CONFIG_ROOT = root;
const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false });
const { GET, POST } = await jiti.import("./route.ts");
const { stopScheduler } = await jiti.import("../../../lib/scheduler/instrumentation.ts");

test.after(async () => {
  await stopScheduler();
  if (previousRoot === undefined) delete process.env.PI_WEB_CONFIG_ROOT;
  else process.env.PI_WEB_CONFIG_ROOT = previousRoot;
  rmSync(root, { recursive: true, force: true });
});

function request(method, body, headers = { host: "localhost", "content-type": "application/json" }) {
  return new Request(`http://localhost/api/schedules`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function input(overrides = {}) {
  return {
    name: "Check", prompt: "Reply with a short check", sessionId: "session-1", cwd: "C:/work",
    kind: "once", dueAt: new Date(Date.now() + 60_000).toISOString(), timeZone: "UTC", ...overrides,
  };
}

test("creates and lists a job with the browser timezone and no credentials", async () => {
  const response = await POST(request("POST", input()));
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.name, "Check");
  assert.equal(created.timeZone, "UTC");
  assert.equal(created.apiKey, undefined);
  const listed = await (await GET()).json();
  assert.equal(listed.jobs.length, 1);
  assert.equal(listed.jobs[0].id, created.id);
});

test("rejects invalid JSON, schedule input, and untrusted writes", async () => {
  const badJson = await POST(new Request("http://localhost/api/schedules", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: "{",
  }));
  assert.equal(badJson.status, 400);
  const invalid = await POST(request("POST", input({ cron: "not cron", kind: "cron", dueAt: undefined })));
  assert.equal(invalid.status, 400);
  const untrusted = await POST(request("POST", input(), { host: "evil.example", "content-type": "application/json" }));
  assert.equal(untrusted.status, 403);
});
