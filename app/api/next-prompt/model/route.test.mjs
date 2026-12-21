import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(join(tmpdir(), "pi-web-next-prompt-route-"));
const settingsPath = join(agentDir, "settings.json");
const original = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
test.after(async () => {
  if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = original;
  await rm(agentDir, { recursive: true, force: true });
});

const { GET, PUT } = await createJiti(import.meta.url, { alias: { "@": process.cwd() } }).import("./route.ts");

function put(body, headers = { host: "localhost", "Content-Type": "application/json" }) {
  return PUT(new Request("http://localhost/api/next-prompt/model", {
    method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

test("reads unset and saves, preserves other settings, and clears", async () => {
  await rm(settingsPath, { force: true });
  assert.deepEqual(await (await GET()).json(), { model: null });

  await writeFile(settingsPath, JSON.stringify({ theme: "dark" }));
  const saved = await put({ model: { provider: " test ", modelId: " cheap " } });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { model: { provider: "test", modelId: "cheap" } });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    theme: "dark",
    nextPromptModel: { provider: "test", modelId: "cheap" },
  });
  assert.deepEqual(await (await GET()).json(), { model: { provider: "test", modelId: "cheap" } });

  const cleared = await put({ model: null });
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), { model: null });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { theme: "dark" });

  await rm(settingsPath, { force: true });
  assert.equal((await put({ model: null })).status, 200);
  await assert.rejects(readFile(settingsPath), { code: "ENOENT" });
});

test("refuses bad shapes, content types, and untrusted hosts", async () => {
  for (const body of [{}, { model: "p/m" }, { model: { provider: "", modelId: "m" } }, { model: { provider: "p" } }]) {
    assert.equal((await put(body)).status, 400);
  }
  assert.equal((await put("{ not json")).status, 400);
  assert.equal((await put({ model: null }, { host: "localhost", "Content-Type": "text/plain" })).status, 415);
  assert.equal((await put({ model: null }, { host: "evil.example", "Content-Type": "application/json" })).status, 403);
});

test("a broken settings file answers 500 and stays untouched", async () => {
  await writeFile(settingsPath, "{ not json");
  const response = await put({ model: { provider: "p", modelId: "m" } });
  assert.equal(response.status, 500);
  assert.equal(await readFile(settingsPath, "utf8"), "{ not json");
});
