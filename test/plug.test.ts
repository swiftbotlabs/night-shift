import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { plugTest } from "../scripts/plug-test.ts";

// End to end: a real kill -9 of the crew process, twice, then a restart. Runs on the test engine here so it
// needs no Omega install; `npm run plug-test` runs the same scenario on the Omega engine.
test("pull the plug twice: the crew resumes from the saved step and redoes nothing", { timeout: 240_000 }, async () => {
  process.env["NIGHTSHIFT_ENGINE"] ??= join(import.meta.dirname, "support", "sequential-engine.ts");
  assert.equal(await plugTest(join(import.meta.dirname, "..", ".test-scratch", "plug")), true);
});
