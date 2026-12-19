import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { collectNeedsYou, renderNeedsYou } from "../src/needs-you.ts";
import { paths } from "../src/paths.ts";
import { writeJsonAtomic } from "../src/store.ts";
import type { ShiftState } from "../src/shift.ts";
import { run } from "../src/tools/exec.ts";

mkdirSync(".test-scratch", { recursive: true });
const scratchRoot = mkdtempSync(join(".test-scratch", "needs-you-"));
let homeCount = 0;

after(() => {
  rmSync(scratchRoot, { recursive: true, force: true });
});

const gitEnv = {
  GIT_AUTHOR_NAME: "Test Author",
  GIT_AUTHOR_EMAIL: "author@example.com",
  GIT_COMMITTER_NAME: "Test Committer",
  GIT_COMMITTER_EMAIL: "committer@example.com"
};

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const result = await run("/usr/bin/git", args, { cwd, env: { ...process.env, ...gitEnv } });
  assert.equal(result.code, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

/** A tiny patient repo: commit A has the flagged line at line 5; commit B inserts two lines above it (line 7 at B). */
async function makePatient(): Promise<{ dir: string; shaA: string; shaB: string }> {
  const dir = join(scratchRoot, `patient-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  await git(dir, ["init", "-b", "main"]);
  writeFileSync(join(dir, "lib.js"), "// one\n// two\n// three\n// four\nthis.promise.then = (onfulfilled) => {\n// six\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-m", "A"]);
  const shaA = (await git(dir, ["rev-parse", "HEAD"])).trim();
  writeFileSync(join(dir, "lib.js"), "// one\n// two\n// three\n// four\n// inserted one\n// inserted two\nthis.promise.then = (onfulfilled) => {\n// six\n");
  await git(dir, ["commit", "-am", "B"]);
  const shaB = (await git(dir, ["rev-parse", "HEAD"])).trim();
  return { dir, shaA, shaB };
}

const LONG_REASON = "FALSE POSITIVE: " + "the promise is always settled before the callback runs because the caller awaits it first, so the then assignment can never leak. ".repeat(4);

function makeState(shiftId: string): ShiftState {
  return {
    shiftId,
    status: "finished",
    startedAt: "2026-01-01T22:00:00.000Z",
    deadline: "2026-01-02T08:00:00.000Z",
    cyclesDone: 2,
    items: {
      "javascript:S7739": { key: "javascript:S7739", rule: "javascript:S7739", file: "lib.js", attempts: 1, status: "needs-review", cycle: 1, reason: "old reason" },
      "javascript:S1128": { key: "javascript:S1128", rule: "javascript:S1128", file: "lib.js", attempts: 1, status: "open", cycle: 2 }
    },
    gate: [{ at: "2026-01-02T07:00:00.000Z", status: "OK", cycle: 2 }],
    crashes: 0,
    resumes: 0,
    finishedAt: "2026-01-02T08:00:00.000Z"
  };
}

async function setup(env: (patient: { dir: string; shaA: string; shaB: string }) => Record<string, string>): Promise<{ config: ReturnType<typeof loadConfig>; state: ShiftState; shaA: string; shaB: string }> {
  homeCount += 1;
  const home = join(scratchRoot, `home-${homeCount}`);
  const patient = await makePatient();
  const config = loadConfig({ NIGHTSHIFT_HOME: home, NIGHTSHIFT_PATIENT_DIR: patient.dir, ...env(patient) });
  const state = makeState("shift-1");
  const write = (cycle: number, step: string, value: unknown): void => {
    writeJsonAtomic(paths(config).stepOutput(`shift-1-c${String(cycle).padStart(2, "0")}`, step as "plan"), value);
  };
  write(1, "scan", { headSha: patient.shaB, items: [], gate: "OK", testsPassed: true, failingTests: [], summary: "scan" });
  write(1, "plan", { item: { key: "javascript:S7739", source: "sonar-issue", rule: "javascript:S7739", file: "lib.js", line: 7, message: "Do not add `then` to an object.", severity: "MAJOR", type: "BUG" }, open: 1, summary: "plan" });
  write(1, "fix", { status: "false-positive", summary: "Tirion called it a false positive", reason: "old reason" });
  write(1, "verify", { status: "skipped", newFailures: [], summary: "nothing to verify" });
  write(2, "scan", { headSha: patient.shaB, items: [], gate: "OK", testsPassed: true, failingTests: [], summary: "scan" });
  write(2, "plan", { item: { key: "javascript:S1128", source: "sonar-issue", rule: "javascript:S1128", file: "lib.js", line: 7, message: "Unused import.", severity: "MINOR", type: "CODE_SMELL" }, open: 1, summary: "plan" });
  write(2, "fix", { status: "failed", summary: "fix attempt failed: tests did not pass" });
  write(2, "verify", { status: "failed", newFailures: [], summary: "verify failed" });
  const sessionDir = join(config.evidenceDir, "tirion");
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, "shift-1-c01_fix.jsonl"), `${JSON.stringify({ type: "text_delta", data: LONG_REASON })}\n`);
  return { config, state, shaA: patient.shaA, shaB: patient.shaB };
}

test("needs-review item links the flagged line at NIGHTSHIFT_CODE_REV", async () => {
  const { config, state, shaA, shaB } = await setup((p) => ({ NIGHTSHIFT_CODE_URL: "https://example.com/blob/{rev}/{file}#L{line}", NIGHTSHIFT_CODE_REV: p.shaA }));
  const details = await collectNeedsYou(config, state);
  assert.equal(details.length, 2);
  const review = details[0];
  assert.equal(review.status, "needs-review");
  assert.equal(review.link?.rev, shaA);
  assert.equal(review.link?.line, 5);
  assert.equal(review.link?.url, `https://example.com/blob/${shaA}/lib.js#L5`);
  assert.equal(review.flaggedLine, "this.promise.then = (onfulfilled) => {");
  assert.equal(review.session, "shift-1-c01_fix.jsonl");
  assert.ok(review.reason !== undefined && review.reason.length > 300, "the whole reason is kept, not cut at 300");
  const text = renderNeedsYou(details).join("\n");
  assert.match(text, /### 1\. `javascript:S7739` in `lib\.js:7`: Tirion says false positive/);
  assert.ok(text.includes(`- SonarQube: BUG, MAJOR, "Do not add \`then\` to an object." (cycle 1, scanned on \`${shaB.slice(0, 7)}\`)`), "the SonarQube line joins its parts with one space, not character by character");
  assert.match(text, /\[lib\.js line 5 at [0-9a-f]{7}\]\(https:\/\/example\.com\/blob\/[0-9a-f]{40}\/lib\.js#L5\)/);
  assert.match(text, /- The flagged line: `this\.promise\.then = \(onfulfilled\) => \{`/);
  assert.match(text, /- Tirion's reason: the promise is always settled/);
  assert.ok(review.reason !== undefined && review.reason.length > 300 && !review.reason.includes("FALSE POSITIVE:"));
  assert.match(text, /- Tirion's session: `tirion\/shift-1-c01_fix\.jsonl`/);
});

test("without NIGHTSHIFT_CODE_REV the link follows the scanned commit", async () => {
  const { config, state, shaB } = await setup(() => ({ NIGHTSHIFT_CODE_URL: "https://example.com/blob/{rev}/{file}#L{line}" }));
  const details = await collectNeedsYou(config, state);
  const review = details[0];
  assert.equal(review.link?.rev, shaB);
  assert.equal(review.link?.line, 7, "the line moved to 7 at the scanned commit");
  assert.equal(review.link?.url, `https://example.com/blob/${shaB}/lib.js#L7`);
  assert.equal(review.notFoundAt, undefined);
});

test("without NIGHTSHIFT_CODE_URL there is no link but the file, line and short sha are shown", async () => {
  const { config, state, shaB } = await setup(() => ({}));
  const details = await collectNeedsYou(config, state);
  const review = details[0];
  assert.equal(review.link, undefined);
  const text = renderNeedsYou(details).join("\n");
  assert.match(text, new RegExp(`- Code: \`lib\.js:7\` at \`${shaB.slice(0, 7)}\``));
  assert.doesNotMatch(text, /\]\(https/);
});

test("open item shows its attempts and the saved fix and verify summaries", async () => {
  const { config, state } = await setup(() => ({}));
  const details = await collectNeedsYou(config, state);
  const open = details[1];
  assert.equal(open.status, "open");
  assert.equal(open.lastAttempt, "fix attempt failed: tests did not pass; verify failed");
  const text = renderNeedsYou(details).join("\n");
  assert.match(text, /### 2\. `javascript:S1128` in `lib\.js:7`: open after 1 attempt\(s\)/);
  assert.match(text, /- Last attempt: fix attempt failed: tests did not pass; verify failed/);
});

test("a saved verify summary with newlines stays on one line", async () => {
  const { config, state } = await setup(() => ({}));
  writeJsonAtomic(paths(config).stepOutput("shift-1-c02", "verify"), { status: "failed", newFailures: [], summary: "verify failed\nsecond line" });
  const details = await collectNeedsYou(config, state);
  const open = details[1];
  assert.equal(open.status, "open");
  const text = renderNeedsYou(details).join("\n");
  assert.ok(text.includes("- Last attempt: fix attempt failed: tests did not pass; verify failed second line"), "the Last attempt line is exactly one line");
  for (const line of text.split("\n")) {
    if (line === "") continue;
    assert.ok(line.startsWith("### ") || line.startsWith("- "), `every non-empty line starts with "### " or "- ": ${line}`);
  }
});

test("renderNeedsYou writes the flagged line as a code span that survives inner backticks", () => {
  const lines = renderNeedsYou([{ key: "javascript:S1128", status: "open", attempts: 1, flaggedLine: "const s = `x`;" }]);
  assert.ok(lines.includes("- The flagged line: ``const s = `x`;``"), `got: ${lines.join("\n")}`);
});

test("renderNeedsYou labels a failing-test item as a failing test, not a SonarQube finding", () => {
  const lines = renderNeedsYou([{ key: "test:tests/unit/x.test.js > y", status: "open", attempts: 1, cycle: 8, rule: "failing-test", file: "test", source: "test", message: 'test "tests/unit/x.test.js > y" fails', type: "BUG", severity: "CRITICAL", scannedSha: "b6ca0210000000000000000000000000000000ab", lastAttempt: "Tirion changed nothing; nothing to verify" }]);
  const text = lines.join("\n");
  assert.ok(lines.includes("### 1. `failing-test`: open after 1 attempt(s)"), `got: ${text}`);
  assert.ok(lines.includes('- Failing test: "tests/unit/x.test.js > y" (cycle 8, tests run on `b6ca021`)'), `got: ${text}`);
  assert.ok(!text.includes("SonarQube"), `no SonarQube line for a failing test: ${text}`);
  assert.ok(lines.includes("- Last attempt: Tirion changed nothing; nothing to verify"), `got: ${text}`);
});
