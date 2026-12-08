import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { SessionManager } from "@earendil-works/pi-coding-agent";

const root = mkdtempSync(join(tmpdir(), "pi-scheduler-routes-"));
const agentDir = mkdtempSync(join(tmpdir(), "pi-scheduler-agent-"));
const previousRoot = process.env.PI_WEB_CONFIG_ROOT;
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_WEB_CONFIG_ROOT = root;
process.env.PI_CODING_AGENT_DIR = agentDir;
const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false });
const { GET, POST } = await jiti.import("./route.ts");
const { stopScheduler } = await jiti.import("../../../lib/scheduler/instrumentation.ts");
const { cacheSessionPath, invalidateSessionPathCache } = await jiti.import("../../../lib/session-reader.ts");
const manager = SessionManager.create(process.cwd(), join(agentDir, "sessions"));
manager.appendMessage({ role: "user", content: "scheduler fixture", timestamp: Date.now() });
const sessionId = manager.getSessionId();
cacheSessionPath(sessionId, manager.getSessionFile());

test.after(async () => {
  await stopScheduler();
  invalidateSessionPathCache(sessionId);
  if (previousRoot === undefined) delete process.env.PI_WEB_CONFIG_ROOT;
  else process.env.PI_WEB_CONFIG_ROOT = previousRoot;
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(root, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

function request(method, body, headers = { host: "localhost", "content-type": "application/json" }) {
  return new Request(`http://localhost/api/schedules`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function input(overrides = {}) {
  return {
    name: "Check", prompt: "Reply with a short check", sessionId, cwd: "C:/spoofed",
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

test("derives cwd from the session and rejects unknown sessions", async () => {
  const response = await POST(request("POST", input({ name: undefined, prompt: "x".repeat(80) })));
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.cwd, process.cwd());
  assert.equal(created.name, "x".repeat(60));
  const missing = await POST(request("POST", input({ sessionId: "00000000-0000-4000-8000-000000000000" })));
  assert.equal(missing.status, 404);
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
