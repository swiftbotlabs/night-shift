import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { armChaos, isWorkingMoment } from "../src/chaos.ts";
import { configProblems, loadConfig, trimTrailingSlashes } from "../src/config.ts";
import { packEvidence } from "../src/evidence.ts";
import type { CycleEngine, CycleInput, EngineHooks, SavedCheckpoint, StepId } from "../src/engine/types.ts";
import { detect } from "../src/keyless/fake-sonar.ts";
import { headline, renderReport } from "../src/report.ts";
import type { ShiftState } from "../src/shift.ts";
import { Supervisor, newShiftId } from "../src/shift.ts";
import type { CrewContext, PlanOutput } from "../src/steps.ts";
import { commitSubject, plan } from "../src/steps.ts";
import type { Git } from "../src/tools/git.ts";
import { falsePositiveReason, finalText, fixPrompt, isProviderLost } from "../src/tools/tirion.ts";
import { parseTapFailures } from "../src/tools/tests.ts";
import type { GateResult, SonarClient, WorkItem } from "../src/tools/sonar.ts";
import { bySeverity } from "../src/tools/sonar.ts";
import { run } from "../src/tools/exec.ts";

const item = (key: string, severity: WorkItem["severity"]): WorkItem => ({ key, source: "sonar-issue", rule: key, file: "src/a.js", message: "m", severity, type: "BUG" });

test("config defaults are safe for a live shift and flag what is missing", () => {
  const config = loadConfig({ HOME: "/home/crew" }, "/srv/ns");
  assert.equal(config.mode, "live");
  assert.equal(config.shiftMinutes, 375);
  assert.deepEqual(configProblems(config), ["SONAR_PROJECT_KEY is not set"]);
  const keyless = loadConfig({ NIGHTSHIFT_MODE: "keyless" }, "/srv/ns");
  assert.match(keyless.bins.tirion.join(" "), /fake-tirion\.ts$/);
  assert.deepEqual(configProblems(keyless), []);
});

test("trimTrailingSlashes drops trailing slashes without backtracking", () => {
  assert.equal(trimTrailingSlashes("https://sonarcloud.io/"), "https://sonarcloud.io");
  assert.equal(trimTrailingSlashes("https://x//"), "https://x");
  assert.equal(trimTrailingSlashes("https://x"), "https://x");
  assert.equal(trimTrailingSlashes(""), "");
  assert.equal(trimTrailingSlashes("///"), "");
  const longRun = "/".repeat(200000) + "x";
  const startedAt = performance.now();
  assert.equal(trimTrailingSlashes(longRun), longRun);
  assert.ok(performance.now() - startedAt < 100);
  assert.equal(trimTrailingSlashes("https://x" + "/".repeat(200000)), "https://x");
});

test("test and coverage commands default to node's test runner and can be overridden", () => {
  const config = loadConfig({ HOME: "/home/crew" }, "/srv/ns");
  assert.equal(config.testArgs[0], config.bins.node);
  assert.ok(config.testArgs.includes("--test"));
  assert.deepEqual(config.sonar.sourceDirs, ["src/"]);
  const overridden = loadConfig({
    HOME: "/home/crew",
    NIGHTSHIFT_TEST_ARGV: "/usr/bin/node node_modules/vitest/vitest.mjs run --reporter=tap-flat",
    NIGHTSHIFT_SOURCE_DIRS: "lib/, src/"
  }, "/srv/ns");
  assert.deepEqual(overridden.testArgs, ["/usr/bin/node", "node_modules/vitest/vitest.mjs", "run", "--reporter=tap-flat"]);
  assert.deepEqual(overridden.sonar.sourceDirs, ["lib/", "src/"]);
});
test("configProblems reports a relative test command", () => {
  const config = loadConfig({ HOME: "/home/crew", NIGHTSHIFT_TEST_ARGV: "node --test" }, "/srv/ns");
  assert.ok(configProblems(config).includes("NIGHTSHIFT_TEST_ARGV must start with an absolute path"));
});
test("parseTapFailures lists failing test names without the trailing directive", () => {
  const stdout = "TAP version 13\nok 1 - tests/a.test.js > core > works # time=1ms\nnot ok 2 - tests/a.test.js > core > breaks # time=2.5ms\nnot ok 3 - tests/a.test.js\n";
  assert.deepEqual(parseTapFailures(stdout), ["tests/a.test.js > core > breaks"]);
});
test("keyless detectors find the seeded bug, hotspot and smell", () => {
  const found = detect("src/x.js", 'const unused = 1;\nif (a.b === a.b) {}\nconst t = Math.random();\nuse(t);');
  assert.deepEqual(found.map((one) => one.rule).sort(), ["javascript:S1481", "javascript:S1764", "javascript:S2245"]);
  assert.deepEqual(detect("src/y.js", "const x = 1;\nexport default x === 2;"), []);
});

test("work is ordered most severe first", () => {
  const sorted = [item("b", "MINOR"), item("a", "CRITICAL"), item("c", "MAJOR")].sort(bySeverity);
  assert.deepEqual(sorted.map((one) => one.key), ["a", "c", "b"]);
});

test("planner skips fixed items and items out of attempts", async () => {
  const scanOut = { headSha: "x", items: [item("done", "BLOCKER"), item("tired", "CRITICAL"), item("next", "MAJOR")], gate: "ERROR", testsPassed: true, failingTests: [], summary: "" };
  const ctx = {
    config: loadConfig({ NIGHTSHIFT_MAX_ATTEMPTS: "2" }),
    items: () => ({
      done: { key: "done", rule: "r", file: "f", attempts: 1, status: "fixed" },
      tired: { key: "tired", rule: "r", file: "f", attempts: 2, status: "open" }
    }),
    output: () => scanOut
  } as unknown as CrewContext;
  const out = (await plan(ctx, { cycleId: "c", cycle: 1 })) as PlanOutput;
  assert.equal(out.item?.key, "next");
  assert.equal(out.open, 1);
});

test("Tirion prompt names the rule and location and forbids questions", () => {
  const prompt = fixPrompt({ ...item("javascript:S1764:src/a.js", "MAJOR"), rule: "javascript:S1764", line: 7 });
  assert.match(prompt, /javascript:S1764 at src\/a\.js:7/);
  assert.match(prompt, /do not ask questions/);
});

test("isProviderLost recognises a lost provider connection and nothing else", () => {
  const stalled = "error: provider stream failed: OpenAI-compatible (custom) stream idle timeout; gave up after 5 reconnect attempts over 311s; try again";
  assert.equal(isProviderLost(75, ""), true);
  assert.equal(isProviderLost(1, stalled), true);
  assert.equal(isProviderLost(1, "error: tests failed"), false);
  assert.equal(isProviderLost(0, "provider stream failed"), false);
  assert.equal(isProviderLost(null, "provider stream failed"), false);
});

test("TIRION_PERMISSION_MODE selects the permission mode and an invalid value is reported", () => {
  const auto = loadConfig({ HOME: "/home/crew", TIRION_PERMISSION_MODE: "auto-approve-ask" }, "/srv/ns");
  assert.equal(auto.tirion.permissionMode, "auto-approve-ask");
  assert.deepEqual(configProblems(auto), ["SONAR_PROJECT_KEY is not set"]);
  const bad = loadConfig({ HOME: "/home/crew", TIRION_PERMISSION_MODE: "yolo" }, "/srv/ns");
  assert.equal(bad.tirion.permissionMode, "fail-on-ask");
  assert.ok(configProblems(bad).includes("TIRION_PERMISSION_MODE must be fail-on-ask or auto-approve-ask"));
});

test("coverage prompt uses the configured test dir and style", () => {
  const prompt = fixPrompt({ key: "coverage:src/a.js", source: "coverage", rule: "coverage", file: "src/a.js", message: "m", severity: "MAJOR", type: "COVERAGE" },
    { testDir: "tests/unit/", testStyle: "vitest (describe, it, expect)" });
  assert.match(prompt, /Add tests under tests\/unit\/ that cover src\/a\.js/);
  assert.match(prompt, /Test real behaviour with vitest \(describe, it, expect\)/);
});

test("SonarQube prompt for an issue in a test file says the fix belongs in that file", () => {
  const prompt = fixPrompt({ ...item("javascript:S1764:tests/unit/http.test.js", "MAJOR"), rule: "javascript:S1764", file: "tests/unit/http.test.js" },
    { testDir: "tests/unit/" });
  assert.match(prompt, /the fix belongs in tests\/unit\/http\.test\.js itself; keep every existing test case and its assertions/);
});

test("chaos kills are armed inside the shift, away from its edges", () => {
  const home = join(import.meta.dirname, "..", ".test-scratch", "chaos");
  rmSync(home, { recursive: true, force: true });
  const config = loadConfig({ NIGHTSHIFT_HOME: home, NIGHTSHIFT_SHIFT_MINUTES: "360" });
  const now = new Date("2026-12-19T22:00:00.000Z");
  const planned = armChaos(config, 2, now);
  assert.equal(planned.kills.length, 2);
  for (const kill of planned.kills) {
    const at = new Date(kill.at).getTime();
    assert.ok(at >= now.getTime() + 30 * 60_000 && at <= now.getTime() + 330 * 60_000, kill.at);
  }
});

test("isWorkingMoment is true only for a working step of a cycle with a picked item", () => {
  const withItem = { item: item("javascript:S1764:src/a.js", "MAJOR") };
  assert.equal(isWorkingMoment({ stepId: "fix", cycleId: "c1" }, withItem), true);
  assert.equal(isWorkingMoment({ stepId: "gate", cycleId: "c1" }, withItem), true);
  assert.equal(isWorkingMoment({ stepId: "scan", cycleId: "c1" }, withItem), false);
  assert.equal(isWorkingMoment({ stepId: "plan", cycleId: "c1" }, withItem), false);
  assert.equal(isWorkingMoment({ stepId: "fix", cycleId: "c1" }, { item: null }), false);
  assert.equal(isWorkingMoment(undefined, withItem), false);
});

test("headline counts crashes, resumes and the gate flip", () => {
  const state: ShiftState = {
    shiftId: "night-1",
    status: "finished",
    startedAt: "2026-12-19T22:00:00.000Z",
    finishedAt: "2026-12-20T04:14:00.000Z",
    deadline: "2026-12-20T04:15:00.000Z",
    cyclesDone: 25,
    items: { a: { key: "a", rule: "r", file: "f", attempts: 1, status: "fixed" } },
    gate: [
      { at: "2026-12-19T22:01:00.000Z", status: "ERROR", cycle: 1 },
      { at: "2026-12-20T00:41:00.000Z", status: "OK", cycle: 9 }
    ],
    crashes: 2,
    resumes: 2
  };
  const head = headline(state, [], new Date());
  assert.equal(head.line, "Worked 6 h 14 m unattended, 25 cycles, crashed 2x, resumed 2x from the saved step, 1 item(s) fixed, gate ERROR -> OK at 00:41Z");
});

test("shift ids sort by start time", () => {
  assert.equal(newShiftId(new Date("2026-12-19T22:05:00.000Z")), "night-20261219-2205");
});

test("commit subjects name the test, the rule, and stay under 72 characters", () => {
  const failing: WorkItem = { key: "test:report renders the gate", source: "test", rule: "failing-test", file: "test", message: "m", severity: "BLOCKER", type: "TEST" };
  assert.equal(commitSubject(failing), "fix(test): report renders the gate");
  assert.equal(commitSubject(item("javascript:S1764:src/a.js", "MAJOR")), "fix(javascript:S1764:src/a.js): src/a.js");
  const long: WorkItem = { key: `test:${"x".repeat(100)}`, source: "test", rule: "failing-test", file: "test", message: "m", severity: "BLOCKER", type: "TEST" };
  const cut = commitSubject(long);
  assert.equal(cut.length, 72);
  assert.ok(cut.endsWith("..."));
});

const stateWith = (items: ShiftState["items"], gate: ShiftState["gate"]): ShiftState => ({
  shiftId: "night-1",
  status: "finished",
  startedAt: "2026-12-19T22:00:00.000Z",
  finishedAt: "2026-12-20T04:14:00.000Z",
  deadline: "2026-12-20T04:15:00.000Z",
  cyclesDone: 1,
  items,
  gate,
  crashes: 0,
  resumes: 0
});

test("the morning report lists what needs a person", () => {
  const state = stateWith(
    {
      stuck: { key: "test:flaky", rule: "failing-test", file: "test", attempts: 3, status: "gave-up" },
      done: { key: "javascript:S1764:src/a.js", rule: "javascript:S1764", file: "src/a.js", attempts: 1, status: "fixed" }
    },
    [{ at: "2026-12-20T04:00:00.000Z", status: "ERROR", cycle: 1 }]
  );
  const report = renderReport(state, [], new Date(), "https://sonar.example/project");
  assert.match(report, /## Needs you\n\n- `test:flaky`: gave-up after 3 attempt\(s\)\n- Quality gate is ERROR: look at https:\/\/sonar\.example\/project\n\n## What happened overnight/);
});

test("the morning report says when nothing needs a person", () => {
  const state = stateWith(
    { done: { key: "javascript:S1764:src/a.js", rule: "javascript:S1764", file: "src/a.js", attempts: 1, status: "fixed" } },
    [{ at: "2026-12-20T04:00:00.000Z", status: "OK", cycle: 1 }]
  );
  const report = renderReport(state, [], new Date(), "https://sonar.example/project");
  assert.match(report, /## Needs you\n\n- Nothing\. Every item the crew picked up is fixed and the gate is green\.\n\n## What happened overnight/);
});

test("finalText keeps only the text after the last tool call and falsePositiveReason reads the last line", () => {
  const jsonl = [
    JSON.stringify({ type: "text_delta", data: "Let me look.\n" }),
    JSON.stringify({ type: "tool_call_completed", name: "read_file" }),
    "not json at all",
    JSON.stringify({ type: "text_delta", data: "All good.\nFALSE POSI" }),
    JSON.stringify({ type: "text_delta", data: "TIVE: filter is a callback, not a loop variable" })
  ].join("\n");
  const text = finalText(jsonl);
  assert.equal(text, "All good.\nFALSE POSITIVE: filter is a callback, not a loop variable");
  assert.equal(falsePositiveReason(text), "filter is a callback, not a loop variable");
  assert.equal(falsePositiveReason("fixed it"), undefined);
});

test("the false-positive escape hatch is offered for SonarQube items only", () => {
  const sonar = fixPrompt(item("javascript:S2189:src/a.js", "BLOCKER"));
  assert.ok(sonar.includes("FALSE POSITIVE:"));
  const coverage = fixPrompt({ key: "coverage:src/a.js", source: "coverage", rule: "coverage", file: "src/a.js", message: "m", severity: "MAJOR", type: "COVERAGE" });
  assert.ok(!coverage.includes("FALSE POSITIVE:"));
});

test("the morning report asks a person to confirm a false positive", () => {
  const state = stateWith(
    { fp: { key: "javascript:S2189:src/a.js", rule: "javascript:S2189", file: "src/a.js", attempts: 1, status: "needs-review", reason: "filter is a callback, not a loop variable" } },
    [{ at: "2026-12-20T04:00:00.000Z", status: "OK", cycle: 1 }]
  );
  const report = renderReport(state, [], new Date(), "https://sonar.example/project");
  assert.match(report, /## Needs you\n\n- `javascript:S2189:src\/a\.js`: Tirion says this is a false positive, needs a person to confirm: filter is a callback, not a loop variable\n\n## What happened overnight/);
  assert.ok(!report.includes("- Nothing."));
});

test("the morning report shows the Code health section when the shift has health snapshots", () => {
  const state = stateWith({}, [{ at: "2026-12-20T04:00:00.000Z", status: "OK", cycle: 1 }]);
  state.health = {
    start: { bugs: "7", reliability_rating: "5.0", coverage: "90.8" },
    end: { bugs: "2", reliability_rating: "3.0", coverage: "91.2" }
  };
  const report = renderReport(state, [], new Date(), "https://sonar.example/project");
  assert.match(report, /## Code health \(SonarQube Cloud, whole repository\)/);
  assert.ok(report.includes("| Bugs | 7 | 2 |"));
  assert.ok(report.includes("| Reliability | E | C |"));
  assert.ok(report.includes("| Coverage | 90.8% | 91.2% |"));
  assert.ok(!report.includes("Lines of code"));
});

test("the morning report leaves the Code health section out without health", () => {
  const state = stateWith({}, [{ at: "2026-12-20T04:00:00.000Z", status: "OK", cycle: 1 }]);
  const report = renderReport(state, [], new Date(), "https://sonar.example/project");
  assert.ok(!report.includes("## Code health"));
});

/** A stand-in SonarQube Cloud that can fail its measures read on demand. */
const fakeSonar = (options: { measures?: () => Promise<Record<string, string>> } = {}): SonarClient => {
  return {
    async openItems(): Promise<WorkItem[]> {
      return [];
    },
    async gate(): Promise<GateResult> {
      return { status: "OK", conditions: [] };
    },
    async latestAnalysedRevision(): Promise<string | undefined> {
      return undefined;
    },
    async measures(): Promise<Record<string, string>> {
      return options.measures ? await options.measures() : { bugs: "7" };
    },
    projectUrl(): string {
      return "https://sonar.example/project";
    }
  };
};

/** Runs one cycle of the test engine with every step stubbed out, so only the supervisor's own bookkeeping runs.
 *  The scan step is the real one, so it gets a git stand-in and a test command that passes. */
const runOneCycle = async (sonar: SonarClient, home: string): Promise<ShiftState> => {
  const config = loadConfig({
    NIGHTSHIFT_HOME: home,
    NIGHTSHIFT_SHIFT_MINUTES: "1",
    NIGHTSHIFT_CYCLE_MINUTES: "1",
    NIGHTSHIFT_TEST_ARGV: `${process.execPath} --version`
  });
  mkdirSync(config.patientDir, { recursive: true });
  const git = {
    async cleanWorkTree(): Promise<void> {},
    async fetch(): Promise<string> {
      return "";
    },
    async exec(): Promise<string> {
      return "";
    },
    async head(): Promise<string> {
      return "abc1234";
    }
  } as unknown as Git;
  // A clock the sleep stub advances, so the supervisor's idle loop reaches the deadline instead of spinning.
  let clock = new Date("2026-12-19T22:00:00.000Z").getTime();
  const supervisor = new Supervisor({
    config,
    git,
    sonar,
    engineFactory: (hooks: EngineHooks): CycleEngine => ({
      name: "stub",
      async run(input: CycleInput, saved: SavedCheckpoint | undefined): Promise<void> {
        if (!saved) hooks.saveCheckpoint({ completed: [], next: ["scan"] });
        await hooks.runStep("scan", input);
        hooks.saveCheckpoint({ completed: ["scan"], next: [] });
      },
      describe(saved: SavedCheckpoint): { completed: readonly StepId[]; next: readonly StepId[] } {
        return { completed: saved["completed"] as StepId[], next: saved["next"] as StepId[] };
      }
    }),
    now: () => new Date(clock),
    sleep: async (ms: number) => {
      clock += ms;
    },
    echo: false
  });
  return await supervisor.start();
};

test("health.start is taken after the first scan step, not right after SHIFT_START", async () => {
  const home = join(import.meta.dirname, "..", ".test-scratch", "health-start");
  rmSync(home, { recursive: true, force: true });
  const state = await runOneCycle(fakeSonar(), home);
  assert.deepEqual(state.health?.start, { bugs: "7" });
  assert.deepEqual(state.health?.end, { bugs: "7" });
});

test("a failing measures() call only writes a WARN line and leaves the shift running", async () => {
  const home = join(import.meta.dirname, "..", ".test-scratch", "health-warn");
  rmSync(home, { recursive: true, force: true });
  const state = await runOneCycle(fakeSonar({ measures: async () => { throw new Error("sonar is down"); } }), home);
  assert.equal(state.status, "finished");
  assert.equal(state.health?.start, undefined);
  assert.equal(state.health?.end, undefined);
  const log = readFileSync(join(home, "logs", `run-${state.shiftId}.log`), "utf8");
  assert.match(log, / WARN .*could not read SonarQube Cloud measures/);
});

test("evidence packs a finished shift's files unedited, with a SHA-256 of each", async () => {
  const home = join(import.meta.dirname, "..", ".test-scratch", "evidence");
  rmSync(home, { recursive: true, force: true });
  const shiftId = "night-20261219-2200";
  const state: ShiftState = {
    shiftId,
    status: "finished",
    startedAt: "2026-12-19T22:00:00.000Z",
    finishedAt: "2026-12-20T04:14:00.000Z",
    deadline: "2026-12-20T04:15:00.000Z",
    cyclesDone: 1,
    items: {},
    gate: [],
    crashes: 0,
    resumes: 0
  };
  mkdirSync(join(home, "state"), { recursive: true });
  writeFileSync(join(home, "state", "shift.json"), JSON.stringify(state));
  mkdirSync(join(home, "logs"), { recursive: true });
  writeFileSync(join(home, "logs", `run-${shiftId}.log`), "SHIFT_START shift started\n");
  writeFileSync(join(home, "logs", `run-${shiftId}.jsonl`), `${JSON.stringify({ at: state.startedAt, kind: "SHIFT_START", msg: "shift started", pid: 1 })}\n`);
  mkdirSync(join(home, "reports"), { recursive: true });
  writeFileSync(join(home, "reports", `morning-${shiftId}.md`), "# Morning report\n");
  writeFileSync(join(home, "reports", `morning-${shiftId}.json`), "{}\n");
  mkdirSync(join(home, "evidence", "tirion"), { recursive: true });
  writeFileSync(join(home, "evidence", "tirion", `${shiftId}-c01_fix.jsonl`), "{}\n");
  writeFileSync(join(home, "evidence", "tirion", "other-shift_fix.jsonl"), "{}\n");

  // A tiny patient repo with one commit on main; the remote is the repo itself, so `<remote>/<branch>` resolves.
  const patient = join(home, "patient");
  mkdirSync(patient, { recursive: true });
  const git = (args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    run("/usr/bin/git", args, { cwd: patient, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  writeFileSync(join(patient, "a.txt"), "a\n");
  assert.equal((await git(["init", "--quiet", "-b", "main"])).code, 0);
  assert.equal((await git(["add", "a.txt"])).code, 0);
  assert.equal((await git(["commit", "--quiet", "-m", "first"])).code, 0);

  const config = loadConfig({ NIGHTSHIFT_HOME: home, NIGHTSHIFT_PATIENT_DIR: patient, NIGHTSHIFT_REMOTE: "." });
  const outDir = join(home, "packed");
  const packed = await packEvidence(config, outDir, "abc1234");

  assert.ok(packed.files.includes("tirion/night-20261219-2200-c01_fix.jsonl"));
  assert.ok(!packed.files.some((file) => file.includes("other-shift")));
  assert.ok(readFileSync(join(outDir, "tirion", `${shiftId}-c01_fix.jsonl`), "utf8").includes("{}"));
  // `./main` is not a resolvable revision, so the tolerated path writes the git error instead of throwing.
  const gitLog = readFileSync(join(outDir, "patient-git-log.txt"), "utf8");
  assert.match(gitLog, /git log \.\/main failed/);
  assert.ok(packed.readme.includes("patient-git-log.txt holds the error instead"));
  const runLogBytes = readFileSync(join(outDir, `${shiftId}.log`));
  const expected = createHash("sha256").update(runLogBytes).digest("hex");
  assert.ok(packed.readme.includes(`${expected}  ./${shiftId}.log`));
  for (const file of packed.files) assert.ok(packed.readme.includes(`  ./${file}`), file);
  assert.ok(packed.readme.startsWith(`# Shift ${shiftId}`));
  assert.ok(packed.readme.includes("commit `abc1234`"));
  assert.ok(packed.readme.includes(state.startedAt));
  assert.ok(packed.readme.includes(state.finishedAt ?? ""));
});

test("evidence refuses a shift that is not finished and one that does not exist", async () => {
  const home = join(import.meta.dirname, "..", ".test-scratch", "evidence-refused");
  rmSync(home, { recursive: true, force: true });
  const config = loadConfig({ NIGHTSHIFT_HOME: home });
  await assert.rejects(packEvidence(config, join(home, "packed"), "abc1234"), /no shift to pack/);
  mkdirSync(join(home, "state"), { recursive: true });
  const running: ShiftState = {
    shiftId: "night-1",
    status: "running",
    startedAt: "2026-12-19T22:00:00.000Z",
    deadline: "2026-12-20T04:15:00.000Z",
    cyclesDone: 0,
    items: {},
    gate: [],
    crashes: 0,
    resumes: 0
  };
  writeFileSync(join(home, "state", "shift.json"), JSON.stringify(running));
  await assert.rejects(packEvidence(config, join(home, "packed"), "abc1234"), /shift night-1 is not finished/);
});
