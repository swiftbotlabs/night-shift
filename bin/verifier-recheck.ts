/**
 * Run the crew's Verifier check again on commits the crew has already judged, with the rule the nights ran
 * ("no new failing test name") next to the rule since 23 Dec (blockReason in src/steps.ts).
 *
 *   node bin/verifier-recheck.ts <checkout of the fork> '<test command>' <main>:<fix>:<label> ...
 *
 * For each pair it checks out <main> and <fix>, runs the test command with the crew's own runTests (300 s limit) and
 * prints both verdicts. It never commits or pushes. Exit code 2 when there is nothing to check.
 */
import { spawnSync } from "node:child_process";
import type { ScanOutput } from "../src/steps.ts";
import { blockReason } from "../src/steps.ts";
import type { TestRun } from "../src/tools/tests.ts";
import { runTests } from "../src/tools/tests.ts";

const [dir, command, ...pairs] = process.argv.slice(2);
if (dir === undefined || command === undefined || pairs.length === 0) {
  console.error("usage: verifier-recheck.ts <checkout> '<test command>' <main>:<fix>:<label> ...");
  process.exit(2);
}
const args = command.split(" ").filter((part) => part !== "");
const seen = new Map<string, TestRun>();

async function testsAt(sha: string): Promise<TestRun> {
  const known = seen.get(sha);
  if (known !== undefined) return known;
  const out = spawnSync("/usr/bin/git", ["-C", dir as string, "checkout", "--quiet", "--force", "--detach", sha], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`cannot check out ${sha}: ${out.stderr.trim()}`);
  const started = Date.now();
  const result = await runTests(args, dir as string);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  console.log(`  ran ${sha}: ${result.passes} pass, ${result.failures.length} named failure(s), whole files failing: ${result.failedFiles.join(", ") || "none"}, exit ok: ${result.passed}, timed out: ${result.timedOut} (${seconds} s)`);
  seen.set(sha, result);
  return result;
}

for (const pair of pairs) {
  const [main, fix, label] = pair.split(":");
  if (main === undefined || fix === undefined) throw new Error(`bad pair: ${pair}`);
  console.log(`${label ?? ""} (${main} -> ${fix})`);
  const before = await testsAt(main);
  const after = await testsAt(fix);
  const scan: ScanOutput = {
    headSha: main, items: [], gate: "OK", testsPassed: before.passed, failingTests: before.failures, failingFiles: before.failedFiles, summary: "",
    ...(before.timedOut ? {} : { passingTests: before.passes })
  };
  const oldBlocked = after.failures.some((name) => !before.failures.includes(name));
  const reason = blockReason(after, scan, null);
  console.log(`  old rule: ${oldBlocked ? "blocked" : "tests ok"}`);
  console.log(`  new rule: ${reason === undefined ? "tests ok" : `blocked: ${reason}`}`);
}
