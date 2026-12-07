import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { startScheduler, stopScheduler } = await jiti.import("./instrumentation.ts");

test("does not start timers in a production build worker", async () => {
  const previous = process.env.NEXT_PHASE;
  process.env.NEXT_PHASE = "phase-production-build";
  try {
    assert.equal(await startScheduler(), undefined);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = previous;
  }
});

test("reuses one scheduler per cwd/config root and stops its adapter", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-scheduler-instrumentation-"));
  const previousRoot = process.env.PI_WEB_CONFIG_ROOT;
  process.env.PI_WEB_CONFIG_ROOT = root;
  delete process.env.NEXT_PHASE;
  try {
    const first = await startScheduler();
    const second = await startScheduler();
    assert.ok(first);
    assert.equal(first, second);
    await stopScheduler();
    assert.equal(await startScheduler() === first, false);
    await stopScheduler();
  } finally {
    if (previousRoot === undefined) delete process.env.PI_WEB_CONFIG_ROOT;
    else process.env.PI_WEB_CONFIG_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true });
  }
});
