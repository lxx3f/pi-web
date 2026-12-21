import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { readNextPromptModel, writeNextPromptModel } = await jiti.import("./model-preference.ts");

async function tempSettings(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-web-next-prompt-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, "settings.json");
}

test("a missing file reads as unset and clearing creates no file", async (t) => {
  const settingsPath = await tempSettings(t);
  assert.equal(readNextPromptModel(settingsPath), undefined);
  assert.equal(await writeNextPromptModel(null, settingsPath), undefined);
  await assert.rejects(readFile(settingsPath), { code: "ENOENT" });
});

test("writing trims, keeps other keys, and clearing removes only the key", async (t) => {
  const settingsPath = await tempSettings(t);
  await writeFile(settingsPath, JSON.stringify({ theme: "dark", defaultModel: "m" }));
  assert.deepEqual(
    await writeNextPromptModel({ provider: " test ", modelId: " cheap " }, settingsPath),
    { provider: "test", modelId: "cheap" },
  );
  assert.deepEqual(readNextPromptModel(settingsPath), { provider: "test", modelId: "cheap" });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    theme: "dark",
    defaultModel: "m",
    nextPromptModel: { provider: "test", modelId: "cheap" },
  });
  assert.equal(await writeNextPromptModel(null, settingsPath), undefined);
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { theme: "dark", defaultModel: "m" });
});

test("invalid stored shapes and broken files read as unset without throwing", async (t) => {
  const settingsPath = await tempSettings(t);
  for (const stored of ["next", { provider: "p" }, { provider: "", modelId: "m" }, { provider: "p", modelId: "  " }, ["p", "m"], null]) {
    await writeFile(settingsPath, JSON.stringify({ nextPromptModel: stored }));
    assert.equal(readNextPromptModel(settingsPath), undefined);
  }
  await writeFile(settingsPath, "{ not json");
  assert.equal(readNextPromptModel(settingsPath), undefined);
});

test("writing refuses a broken settings file and leaves it untouched", async (t) => {
  const settingsPath = await tempSettings(t);
  await writeFile(settingsPath, "{ not json");
  await assert.rejects(writeNextPromptModel({ provider: "p", modelId: "m" }, settingsPath), SyntaxError);
  assert.equal(await readFile(settingsPath, "utf8"), "{ not json");
});
