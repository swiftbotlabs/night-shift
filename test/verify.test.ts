import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScanOutput } from "../src/steps.ts";
import { blockReason } from "../src/steps.ts";
import type { WorkItem } from "../src/tools/sonar.ts";
import { parseTapFailedFiles, parseTapFailures, parseTapPasses, runTests } from "../src/tools/tests.ts";
import type { TestRun } from "../src/tools/tests.ts";

const TAP = [
  "TAP version 13",
  "ok 1 - tests/a.test.js > core > works # time=1ms",
  "ok 2 - tests/b.test.js > core > skips # SKIP not today",
  "not ok 3 - tests/a.test.js > core > breaks # time=2.5ms",
  "not ok 4 - tests/a.test.js",
  ""
].join("\n");

const run = (over: Partial<TestRun>): TestRun => ({
  passed: true,
  failures: [],
  output: "",
  timedOut: false,
  passes: 10,
  failedFiles: [],
  ...over
});

const scan = (over: Partial<ScanOutput>): ScanOutput => ({
  headSha: "head0000",
  items: [],
  gate: "OK",
  testsPassed: true,
  failingTests: [],
  summary: "",
  ...over
});

const testItem = (name: string): WorkItem => ({
  key: `test:${name}`,
  source: "test",
  rule: "failing-test",
  file: "test",
  message: `test "${name}" fails`,
  severity: "CRITICAL",
  type: "BUG"
});

test("parseTapPasses counts passing tests and skips whole test files and skipped tests", () => {
  assert.equal(parseTapPasses(TAP), 1);
});

test("parseTapFailedFiles lists the whole test files that fail", () => {
  assert.deepEqual(parseTapFailedFiles(TAP), ["tests/a.test.js"]);
});

test("parseTapPasses and parseTapFailures keep test names that end in .js or .ts", () => {
  const stdout = [
    "TAP version 13",
    "ok 1 - tests/s.test.js > parses > adapters/xhr.js # time=1ms",
    "not ok 2 - tests/s.test.js > parses > adapters/http.js # time=1ms",
    "not ok 3 - tests/b.test.js",
    ""
  ].join("\n");
  assert.equal(parseTapPasses(stdout), 1);
  assert.deepEqual(parseTapFailures(stdout), ["tests/s.test.js > parses > adapters/http.js"]);
  assert.deepEqual(parseTapFailedFiles(stdout), ["tests/b.test.js"]);
});

test("runTests fails on a non-zero exit code but still counts the passes", async () => {
  const result = await runTests([process.execPath, "-e", "console.log('ok 1 - a'); process.exit(1)"], process.cwd());
  assert.equal(result.passed, false);
  assert.equal(result.passes, 1);
});

test("runTests reports a timeout instead of calling the run passed", async () => {
  const result = await runTests([process.execPath, "-e", "setInterval(() => {}, 1000)"], process.cwd(), 300);
  assert.equal(result.timedOut, true);
  assert.equal(result.passed, false);
});

test("blockReason blocks a timed-out run", () => {
  assert.equal(blockReason(run({ timedOut: true }), scan({}), null), "the test run did not finish in time");
});

test("blockReason blocks when the planned test still fails", () => {
  const tests = run({ failures: ["core > breaks"] });
  assert.equal(blockReason(tests, scan({}), testItem("core > breaks")), `"core > breaks" still fails`);
});

test("blockReason blocks on failures main does not know", () => {
  const tests = run({ failures: ["core > breaks", "core > known"] });
  assert.equal(blockReason(tests, scan({ failingTests: ["core > known"] }), null), "new failures: core > breaks");
});

test("blockReason blocks on test files that fail as a whole", () => {
  const tests = run({ failedFiles: ["tests/a.test.js"] });
  assert.equal(blockReason(tests, scan({}), null), "test file(s) that fail as a whole: tests/a.test.js");
});

test("blockReason blocks when fewer tests pass than on main", () => {
  const tests = run({ passes: 838 });
  assert.equal(blockReason(tests, scan({ passingTests: 840 }), null), "838 tests pass, main has 840");
});

test("blockReason blocks when the test command fails without naming a test", () => {
  assert.equal(blockReason(run({ passed: false }), scan({}), null), "the test command failed without naming a test");
});

test("blockReason lets a clean run through", () => {
  assert.equal(blockReason(run({ passes: 840 }), scan({ passingTests: 840 }), null), undefined);
});

test("blockReason lets known failures on main through", () => {
  const tests = run({ failures: ["core > known"] });
  assert.equal(blockReason(tests, scan({ failingTests: ["core > known"] }), null), undefined);
});

test("blockReason lets a passing run through when the checkpoint has no passes or files", () => {
  assert.equal(blockReason(run({}), scan({}), null), undefined);
});
