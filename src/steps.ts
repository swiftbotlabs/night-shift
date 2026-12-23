/**
 * The six crew roles: one function per cycle step (scan, plan, fix, verify, ship, gate).
 *
 * Every step can be killed at any moment and run again. Each side effect checks first whether it already
 * happened (git trailers, ancestry, SonarQube's latest analysis), so a re-run never does it twice.
 */
import type { Config } from "./config.ts";
import type { CycleInput, JsonObject, StepId } from "./engine/types.ts";
import type { RunLog } from "./log.ts";
import { uploadAnalysis } from "./tools/scanner.ts";
import { ITEM_TRAILER, STEP_TRAILER } from "./tools/git.ts";
import type { Git } from "./tools/git.ts";
import { runTirion } from "./tools/tirion.ts";
import { runTests, testItems } from "./tools/tests.ts";
import type { TestRun } from "./tools/tests.ts";
import { bySeverity, dedupe } from "./tools/sonar.ts";
import type { GateStatus, SonarClient, WorkItem } from "./tools/sonar.ts";

/** What the crew remembers about one work item across cycles; saved to disk, so the fields are frozen. */
export interface ItemRecord {
  readonly key: string;
  readonly rule: string;
  readonly file: string;
  readonly attempts: number;
  readonly status: "open" | "fixed" | "gave-up" | "needs-review";
  readonly sha?: string;
  readonly cycle?: number;
  readonly reason?: string;
  readonly lastRollback?: string;
}

/** Everything a step may touch: the config, the log, the tools, and the saved outputs of earlier steps. */
export interface CrewContext {
  readonly config: Config;
  readonly log: RunLog;
  readonly git: Git;
  readonly sonar: SonarClient;
  readonly items: () => Readonly<Record<string, ItemRecord>>;
  readonly output: <T extends JsonObject>(input: CycleInput, stepId: StepId) => T | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => Date;
}

export interface ScanOutput extends JsonObject {
  readonly headSha: string;
  readonly items: WorkItem[];
  readonly gate: GateStatus;
  readonly testsPassed: boolean;
  readonly failingTests: string[];
  readonly passingTests?: number;
  readonly failingFiles?: string[];
  readonly summary: string;
}

export interface PlanOutput extends JsonObject {
  readonly item: WorkItem | null;
  readonly open: number;
  readonly summary: string;
}

export interface FixOutput extends JsonObject {
  readonly status: "committed" | "skipped" | "failed" | "false-positive";
  readonly commit?: string;
  readonly branch?: string;
  readonly reused?: boolean;
  readonly reason?: string;
  readonly summary: string;
}

export interface VerifyOutput extends JsonObject {
  readonly status: "passed" | "failed" | "skipped";
  readonly newFailures: string[];
  readonly summary: string;
}

export interface ShipOutput extends JsonObject {
  readonly shipped: boolean;
  readonly sha?: string;
  readonly summary: string;
}

export interface GateOutput extends JsonObject {
  readonly before: GateStatus;
  readonly after: GateStatus;
  readonly analysedSha?: string;
  readonly rolledBack: boolean;
  readonly redAfter?: GateStatus;
  readonly failed?: string[];
  readonly revertSha?: string;
  readonly summary: string;
}

export type StepFn = (ctx: CrewContext, input: CycleInput) => Promise<JsonObject>;

/** First 7 characters of a sha; "" for undefined. */
export function short(sha: string | undefined): string {
  return sha === undefined ? "" : sha.slice(0, 7);
}

/** The saved output of an earlier step of the same cycle, or throw: a step never runs without its inputs. */
export function need<T extends JsonObject>(ctx: CrewContext, input: CycleInput, stepId: StepId): T {
  const saved = ctx.output<T>(input, stepId);
  if (saved === undefined) throw new Error(`step ${stepId} has no saved output for ${input.cycleId}`);
  return saved;
}

/** The commit subject for one item: names the test or the rule and the file, and stays under 72 characters. */
export function commitSubject(item: WorkItem): string {
  const subject = item.source === "test" ? `fix(test): ${item.key.slice("test:".length)}` : `fix(${item.rule}): ${item.file}`;
  return subject.length > 72 ? `${subject.slice(0, 69)}...` : subject;
}

/**
 * Make sure SonarQube Cloud has an analysis of `sha`: upload one with the scanner when the crew runs the
 * analysis itself, and (unless `wait` is false) wait until the latest analysis is of `sha`.
 */
async function ensureAnalysed(ctx: CrewContext, input: CycleInput, sha: string, wait = true): Promise<void> {
  const scanner = ctx.config.sonar.scanner;
  if (scanner === undefined) return;
  let latest: string | undefined;
  try {
    latest = await ctx.sonar.latestAnalysedRevision();
  } catch {
    latest = undefined;
  }
  if (latest === sha) return;
  const head = await ctx.git.head();
  const moved = head !== sha;
  if (moved) await ctx.git.exec(["checkout", "--quiet", "--detach", sha]);
  const upload = await uploadAnalysis(ctx.config.patientDir, {
    command: scanner,
    projectKey: ctx.config.sonar.projectKey,
    organization: ctx.config.sonar.organization,
    baseUrl: ctx.config.sonar.baseUrl,
    coverageArgs: ctx.config.coverageArgs
  });
  if (moved) await ctx.git.checkout(ctx.config.patientBranch);
  if (upload.ok) {
    ctx.log.write("ANALYSE", `uploaded SonarQube analysis of ${short(sha)} (${upload.seconds} s)`, { cycle: input.cycle });
  } else {
    ctx.log.write("ANALYSE", `upload FAILED for SonarQube analysis of ${short(sha)} (${upload.seconds} s): ${upload.summary}`, { cycle: input.cycle });
    throw new Error(`SonarQube scanner failed: ${upload.summary}`);
  }
  if (wait) await waitForAnalysis(ctx, sha);
}

/** Poll SonarQube until its latest analysis is of `sha` or the wait budget runs out; return the last revision seen. */
async function waitForAnalysis(ctx: CrewContext, sha: string): Promise<string | undefined> {
  const deadline = ctx.now().getTime() + ctx.config.sonar.analysisWaitSeconds * 1000;
  let last: string | undefined;
  for (;;) {
    try {
      last = await ctx.sonar.latestAnalysedRevision();
    } catch {
      last = undefined;
    }
    if (last === sha) return sha;
    if (ctx.now().getTime() >= deadline) return last;
    await ctx.sleep(ctx.config.sonar.pollSeconds * 1000);
  }
}

/** Revert a fix that turned the gate red, push it, and report whether the revert is now on the branch. */
async function rollback(ctx: CrewContext, input: CycleInput, commit: string): Promise<boolean> {
  const { git, config } = ctx;
  const stepKey = `${input.cycleId}/revert`;
  let revertSha = await git.findStepCommit(config.patientBranch, stepKey);
  if (revertSha === undefined) {
    await git.cleanWorkTree();
    await git.exec(["revert", "--no-edit", "--no-commit", commit]);
    revertSha = await git.commitAll(`revert: fix from ${input.cycleId} turned the quality gate red`, { [STEP_TRAILER]: stepKey });
  }
  // Push on a re-run too: pushing an already pushed branch is harmless.
  await git.push(config.remote, config.patientBranch);
  ctx.log.write("ROLLBACK", `reverted ${short(commit)}: it turned the SonarQube gate red`, { cycle: input.cycle });
  return (await git.head(config.patientBranch)) === revertSha;
}

/** Dispatcher: bring the patient up to date, make sure it is analysed, run its tests, read SonarQube. */
export async function scan(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const { config, git, sonar } = ctx;
  await git.cleanWorkTree();
  await git.fetch(config.remote);
  await git.exec(["checkout", "--quiet", "-B", config.patientBranch, `${config.remote}/${config.patientBranch}`]);
  const headSha = await git.head();
  await ensureAnalysed(ctx, input, headSha);
  const tests = await runTests(config.testArgs, config.patientDir);
  const sonarItems = await sonar.openItems();
  const gate = await sonar.gate();
  const items = dedupe([...testItems(tests), ...sonarItems]);
  return {
    headSha,
    items,
    gate: gate.status,
    testsPassed: tests.passed,
    failingTests: tests.failures,
    failingFiles: tests.failedFiles,
    ...(tests.timedOut ? {} : { passingTests: tests.passes }),
    summary: `main ${short(headSha)}: ${items.length} SonarQube item(s), ${tests.failures.length} failing test(s), gate ${gate.status}`
  };
}

/** Planner: the most severe item that is still worth another attempt, or nothing. */
export async function plan(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const scanOut = need<ScanOutput>(ctx, input, "scan");
  const records = ctx.items();
  const eligible = scanOut.items
    .filter((item) => {
      const record = records[item.key];
      return record === undefined || (record.status === "open" && record.attempts < ctx.config.maxAttemptsPerItem);
    })
    .sort(bySeverity);
  const item = eligible[0] ?? null;
  return {
    item,
    open: eligible.length,
    summary: item === null ? "nothing left to fix; watching main" : `next: ${item.rule} in ${item.file} (${item.severity}); ${eligible.length} open`
  };
}

/** Fixer: ask Tirion to fix the planned item on a branch of its own, and commit what it leaves behind. */
export async function fix(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const { config, git } = ctx;
  const scanOut = need<ScanOutput>(ctx, input, "scan");
  const planOut = need<PlanOutput>(ctx, input, "plan");
  const item = planOut.item;
  if (item === null) return { status: "skipped", summary: "no item planned" };
  const stepKey = `${input.cycleId}/fix`;
  const branch = `nightshift/${input.cycleId}`;
  // A killed run may already have committed: reuse that commit instead of asking Tirion again.
  if (await git.branchExists(branch)) {
    const existing = await git.findStepCommit(branch, stepKey);
    if (existing !== undefined) {
      return { status: "committed", commit: existing, branch, reused: true, summary: `already committed ${short(existing)} before the restart; not asking Tirion again` };
    }
  }
  await git.cleanWorkTree();
  await git.createBranch(branch, scanOut.headSha);
  const outcome = await runTirion(
    item,
    config.patientDir,
    stepKey,
    {
      command: config.bins.tirion,
      timeoutSeconds: config.tirion.timeoutSeconds,
      retries: config.tirion.retries,
      retryBaseSeconds: config.tirion.retryBaseSeconds,
      evidenceDir: config.evidenceDir,
      permissionMode: config.tirion.permissionMode,
      sleep: ctx.sleep
    },
    {
      knownFailures: scanOut.failingTests,
      testCommand: config.testCommand,
      testDir: config.testDir,
      testStyle: config.testStyle,
      previousAttempt: ctx.items()[item.key]?.lastRollback
    }
  );
  const dirty = await git.isDirty();
  if (!outcome.ok && !(outcome.incomplete && dirty)) {
    return { status: "failed", branch, summary: `Tirion did not finish: ${outcome.summary}` };
  }
  if (!dirty) {
    if (outcome.falsePositive !== undefined) {
      return { status: "false-positive", branch, reason: outcome.falsePositive, summary: `Tirion says false positive: ${outcome.falsePositive}` };
    }
    return { status: "failed", branch, summary: "Tirion changed nothing" };
  }
  const commit = await git.commitAll(commitSubject(item), { [STEP_TRAILER]: stepKey, [ITEM_TRAILER]: item.key });
  const how = outcome.ok ? `Tirion fixed it in ${outcome.attempts} attempt(s)` : "Tirion ended incomplete but left a change; the Verifier decides";
  return { status: "committed", commit, branch, summary: `${how}: commit ${short(commit)}` };
}

/** Why the fix must not ship, or undefined when it may. */
export function blockReason(tests: TestRun, scanOut: ScanOutput, item: WorkItem | null): string | undefined {
  if (tests.timedOut) return "the test run did not finish in time";
  if (item !== null && item.source === "test") {
    const target = item.key.slice("test:".length);
    if (tests.failures.includes(target)) return `"${target}" still fails`;
  }
  const newFailures = tests.failures.filter((name) => !scanOut.failingTests.includes(name));
  if (newFailures.length > 0) return `new failures: ${newFailures.join(", ")}`;
  const knownFiles = scanOut.failingFiles ?? [];
  const newFiles = tests.failedFiles.filter((name) => !knownFiles.includes(name));
  if (newFiles.length > 0) return `test file(s) that fail as a whole: ${newFiles.join(", ")}`;
  if (scanOut.passingTests !== undefined && tests.passes < scanOut.passingTests) {
    return `${tests.passes} tests pass, main has ${scanOut.passingTests}`;
  }
  if (!tests.passed && tests.failures.length === 0 && tests.failedFiles.length === 0) {
    return "the test command failed without naming a test";
  }
  return undefined;
}

/** Verifier: run the patient's tests on the fix commit and compare with what already failed on main. */
export async function verify(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const { config, git } = ctx;
  const scanOut = need<ScanOutput>(ctx, input, "scan");
  const planOut = need<PlanOutput>(ctx, input, "plan");
  const fixOut = need<FixOutput>(ctx, input, "fix");
  const commit = fixOut.commit;
  if (fixOut.status !== "committed" || commit === undefined) {
    return { status: "skipped", newFailures: [], summary: "nothing to verify" };
  }
  await git.cleanWorkTree();
  await git.exec(["checkout", "--quiet", "--detach", commit]);
  const tests = await runTests(config.testArgs, config.patientDir);
  const newFailures = tests.failures.filter((name) => !scanOut.failingTests.includes(name));
  const reason = blockReason(tests, scanOut, planOut.item);
  if (reason !== undefined) {
    return { status: "failed", newFailures, summary: `blocked: ${reason}` };
  }
  return { status: "passed", newFailures, summary: `tests ok on ${short(commit)} (${tests.failures.length} known failure(s) left)` };
}

/** Shipper: fast-forward main to the verified fix and push it, skipping what is already there. */
export async function ship(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const { config, git } = ctx;
  const verifyOut = need<VerifyOutput>(ctx, input, "verify");
  const fixOut = need<FixOutput>(ctx, input, "fix");
  const commit = fixOut.commit;
  if (verifyOut.status !== "passed" || fixOut.status !== "committed" || commit === undefined) {
    return { shipped: false, summary: `not shipped (${verifyOut.status})` };
  }
  await git.cleanWorkTree();
  await git.checkout(config.patientBranch);
  if (await git.isAncestor(commit, config.patientBranch)) {
    ctx.log.write("SKIP", `main already contains ${short(commit)}; not merging again`, { cycle: input.cycle });
  } else {
    await git.exec(["merge", "--quiet", "--ff-only", commit]);
  }
  await git.fetch(config.remote);
  if (await git.isAncestor(commit, `${config.remote}/${config.patientBranch}`)) {
    ctx.log.write("SKIP", `${config.remote}/${config.patientBranch} already has ${short(commit)}; not pushing again`, { cycle: input.cycle });
  } else {
    await git.push(config.remote, config.patientBranch);
  }
  const sha = await git.head(config.patientBranch);
  return { shipped: true, sha, summary: `main -> ${short(sha)} pushed` };
}

/** Gatekeeper: read the gate after the ship, and revert a fix that turned it red. */
export async function gate(ctx: CrewContext, input: CycleInput): Promise<JsonObject> {
  const { config, git, sonar } = ctx;
  const scanOut = need<ScanOutput>(ctx, input, "scan");
  const shipOut = need<ShipOutput>(ctx, input, "ship");
  const fixOut = need<FixOutput>(ctx, input, "fix");
  const shippedSha = shipOut.shipped ? shipOut.sha : undefined;
  let analysedSha: string | undefined;
  if (shippedSha !== undefined) {
    await ensureAnalysed(ctx, input, shippedSha, false);
    analysedSha = await waitForAnalysis(ctx, shippedSha);
  }
  const red = await sonar.gate();
  const before = scanOut.gate;
  let rolledBack = false;
  let redAfter: GateStatus | undefined;
  let failed: string[] | undefined;
  let revertSha: string | undefined;
  const fixCommit = fixOut.commit;
  if (shippedSha !== undefined && before === "OK" && red.status === "ERROR" && fixCommit !== undefined) {
    rolledBack = await rollback(ctx, input, fixCommit);
    redAfter = red.status;
    failed = red.conditions.filter((condition) => condition.status === "ERROR").map((condition) => condition.metric);
    revertSha = await git.head(config.patientBranch);
    // Analyse the revert too, so the report never shows the red gate of a fix that is already gone.
    await ensureAnalysed(ctx, input, revertSha);
    analysedSha = await waitForAnalysis(ctx, revertSha);
  }
  const after = (await sonar.gate()).status;
  const transition = before === after ? `gate ${after}` : `gate ${before} -> ${after}`;
  const failedNote = failed !== undefined && failed.length > 0 ? ` (failed: ${failed.join(", ")})` : "";
  let msg: string;
  if (rolledBack) {
    const note = analysedSha !== undefined && analysedSha === revertSha ? `gate ${after} again on ${short(revertSha)}` : "gate after rollback not seen in time";
    msg = `gate ${before} -> ${redAfter} on ${short(fixCommit)}${failedNote}; rolled back; ${note}`;
  } else if (shippedSha !== undefined) {
    msg = transition + (analysedSha === shippedSha ? ` (analysis of ${short(shippedSha)})` : " (analysis not seen in time; read latest)");
  } else {
    msg = transition;
  }
  ctx.log.write("GATE", msg, {
    cycle: input.cycle,
    data: { before, after, sha: shippedSha ?? scanOut.headSha, revertSha, failed, project: sonar.projectUrl() }
  });
  return { before, after, analysedSha, rolledBack, redAfter, failed, revertSha, summary: transition };
}

export const STEPS: Record<StepId, StepFn> = { scan, plan, fix, verify, ship, gate };