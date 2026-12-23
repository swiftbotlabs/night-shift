import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import type { CycleInput, JsonObject, StepId } from "../src/engine/types.ts";
import type { LogRecord } from "../src/log.ts";
import type { RunLog } from "../src/log.ts";
import { headline } from "../src/report.ts";
import type { ShiftState } from "../src/shift.ts";
import type { CrewContext, GateOutput } from "../src/steps.ts";
import { gate } from "../src/steps.ts";
import type { Git } from "../src/tools/git.ts";
import type { SonarClient } from "../src/tools/sonar.ts";
import { fixPrompt } from "../src/tools/tirion.ts";

const FIX_SHA = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";
const REVERT_SHA = "0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a";

/**
 * The Gatekeeper, given a shipped fix that turns the gate red, reverts it, makes sure SonarQube Cloud has
 * analysed the revert, reads the gate again, and reports the rollback. No network: the SonarQube client and
 * git are stand-ins, and the run log is captured in memory.
 */
test("gate reverts a red fix, analyses the revert and reports the rollback", async () => {
  const config = loadConfig({ NIGHTSHIFT_HOME: "/tmp/rollback-gate" });
  const gateLines: string[] = [];
  const log = {
    write(kind: string, msg: string): LogRecord {
      if (kind === "GATE") gateLines.push(msg);
      return { at: "", kind: kind as LogRecord["kind"], msg, pid: 0 };
    },
    jsonlPath: "",
    textPath: ""
  } as unknown as RunLog;

  const outputs: Record<string, JsonObject> = {
    scan: { headSha: "head0000", items: [], gate: "OK", testsPassed: true, failingTests: [], summary: "" },
    ship: { shipped: true, sha: FIX_SHA, summary: "" },
    fix: { status: "committed", commit: FIX_SHA, branch: "nightshift/c1", summary: "" }
  };

  // The revision SonarQube Cloud has analysed. It starts at the shipped fix and moves to the revert once the
  // revert is committed, so the two waitForAnalysis calls each see their own commit.
  const analysed = { sha: FIX_SHA };
  let gateReads = 0;
  const sonar: SonarClient = {
    async openItems() {
      return [];
    },
    async gate() {
      gateReads += 1;
      return gateReads === 1
        ? { status: "ERROR", conditions: [{ metric: "new_reliability_rating", status: "ERROR" }, { metric: "new_coverage", status: "OK" }] }
        : { status: "OK", conditions: [] };
    },
    async latestAnalysedRevision() {
      return analysed.sha;
    },
    async measures() {
      return {};
    },
    projectUrl() {
      return "https://sonar.example/project";
    }
  };

  const git = {
    async findStepCommit() {
      return undefined;
    },
    async cleanWorkTree() {},
    async exec() {
      return "";
    },
    async commitAll() {
      analysed.sha = REVERT_SHA;
      return REVERT_SHA;
    },
    async push() {},
    async head() {
      return REVERT_SHA;
    }
  } as unknown as Git;

  let clock = new Date("2026-12-19T22:00:00.000Z").getTime();
  const ctx: CrewContext = {
    config,
    log,
    git,
    sonar,
    items: () => ({}),
    output: <T extends JsonObject>(_input: CycleInput, stepId: StepId) => outputs[stepId] as T | undefined,
    sleep: async (ms: number) => {
      clock += ms;
    },
    now: () => new Date(clock)
  };

  const out = (await gate(ctx, { cycleId: "c1", cycle: 1 })) as GateOutput;
  assert.equal(out.rolledBack, true);
  assert.equal(out.before, "OK");
  assert.equal(out.after, "OK");
  assert.equal(out.redAfter, "ERROR");
  assert.deepEqual(out.failed, ["new_reliability_rating"]);
  assert.equal(out.revertSha, REVERT_SHA);
  assert.equal(out.analysedSha, REVERT_SHA);
  assert.equal(gateLines.length, 1);
  assert.equal(
    gateLines[0],
    `gate OK -> ERROR on ${FIX_SHA.slice(0, 7)} (failed: new_reliability_rating); rolled back; gate OK again on ${REVERT_SHA.slice(0, 7)}`
  );
});

test("fixPrompt adds the previous-attempt line only when previousAttempt is set", () => {
  const item = { key: "javascript:S1764:src/a.js", source: "sonar-issue" as const, rule: "javascript:S1764", file: "src/a.js", message: "m", severity: "MAJOR" as const, type: "BUG" };
  const without = fixPrompt(item);
  assert.ok(!without.includes("A previous attempt at this item was rolled back"));
  const reason = "your previous fix was rolled back because the quality gate failed on new_reliability_rating";
  const withPrev = fixPrompt(item, { previousAttempt: reason });
  assert.ok(withPrev.includes(`A previous attempt at this item was rolled back: ${reason}. Make a fix that does not add a new SonarQube issue.`));
});

const headlineState = (rollbacks?: number): ShiftState => ({
  shiftId: "night-1",
  status: "finished",
  startedAt: "2026-12-19T22:00:00.000Z",
  finishedAt: "2026-12-20T04:14:00.000Z",
  deadline: "2026-12-20T04:15:00.000Z",
  cyclesDone: 1,
  items: { a: { key: "a", rule: "r", file: "f", attempts: 1, status: "fixed" } },
  gate: [{ at: "2026-12-20T04:00:00.000Z", status: "OK", cycle: 1 }],
  crashes: 0,
  resumes: 0,
  ...(rollbacks === undefined ? {} : { rollbacks })
});

test("headline mentions rolled-back fixes only when rollbacks is more than zero", () => {
  const withRollback = headline(headlineState(1), [], new Date());
  assert.ok(withRollback.line.includes("1 fix(es) rolled back by the gate"));
  const zero = headline(headlineState(0), [], new Date());
  assert.ok(!zero.line.includes("rolled back"));
  const missing = headline(headlineState(), [], new Date());
  assert.ok(!missing.line.includes("rolled back"));
});
