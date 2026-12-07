import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = mkdtempSync(join(tmpdir(), "pi-scheduler-job-routes-"));
const previousRoot = process.env.PI_WEB_CONFIG_ROOT;
process.env.PI_WEB_CONFIG_ROOT = root;
const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false });
const { POST } = await jiti.import("../route.ts");
const { PATCH, DELETE } = await jiti.import("./route.ts");
const { stopScheduler } = await jiti.import("../../../../lib/scheduler/instrumentation.ts");

test.after(async () => {
  await stopScheduler();
  if (previousRoot === undefined) delete process.env.PI_WEB_CONFIG_ROOT;
  else process.env.PI_WEB_CONFIG_ROOT = previousRoot;
  rmSync(root, { recursive: true, force: true });
});

async function create() {
  const response = await POST(new Request("http://localhost/api/schedules", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ name: "Check", prompt: "Run", sessionId: "s1", cwd: "C:/work", kind: "cron", cron: "0 9 * * *", timeZone: "Asia/Shanghai" }),
  }));
  return await response.json();
}
function req(method, body) {
  return new Request("http://localhost/api/schedules/job", {
    method, headers: { host: "localhost", "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("pauses, resumes, and deletes a job", async () => {
  const job = await create();
  const paused = await PATCH(req("PATCH", { enabled: false }), { params: Promise.resolve({ jobId: job.id }) });
  assert.equal(paused.status, 200);
  assert.equal((await paused.json()).enabled, false);
  const resumed = await PATCH(req("PATCH", { enabled: true }), { params: Promise.resolve({ jobId: job.id }) });
  assert.equal((await resumed.json()).enabled, true);
  const removed = await DELETE(req("DELETE"), { params: Promise.resolve({ jobId: job.id }) });
  assert.equal(removed.status, 200);
  assert.equal((await PATCH(req("PATCH", { enabled: true }), { params: Promise.resolve({ jobId: job.id }) })).status, 404);
});

test("PATCH accepts enabled only and DELETE rejects untrusted requests", async () => {
  const job = await create();
  assert.equal((await PATCH(req("PATCH", { name: "changed" }), { params: Promise.resolve({ jobId: job.id }) })).status, 400);
  const response = await DELETE(new Request("http://evil.example/api/schedules/job", { method: "DELETE", headers: { host: "evil.example" } }), { params: Promise.resolve({ jobId: job.id }) });
  assert.equal(response.status, 403);
});
