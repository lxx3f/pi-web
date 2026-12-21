import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { nextPromptModelsUrl } = await jiti.import("./models-query.ts");

test("no project folder means no models request", () => {
  assert.equal(nextPromptModelsUrl(null), null);
});

test("a project folder lists every available model for it", () => {
  assert.equal(nextPromptModelsUrl("C:\\work\\pi web"), "/api/models?scope=all&cwd=C%3A%5Cwork%5Cpi%20web");
});
