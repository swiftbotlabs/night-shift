import type { Config } from "./config.ts";
import type { CycleInput, JsonObject, StepId } from "./engine/types.ts";
import type { RunLog } from "./log.ts";
import type { Git } from "./tools/git.ts";
import { ITEM_TRAILER, STEP_TRAILER } from "./tools/git.ts";
import type { GateStatus, SonarClient, WorkItem } from "./tools/sonar.ts";
import { bySeverity, dedupe } from "./tools/sonar.ts";
import { runTests, testItems } from "./tools/tests.ts";
import { runTirion } from "./tools/tirion.ts";
import { uploadAnalysis } from "./tools/scanner.ts";

export interface ItemRecord {
  readonly key: string;
  readonly rule: string;
  readonly file: string;
  readonly attempts: number;
  readonly status: "open" | "fixed" | "gave-up" | "needs-review";
  readonly sha?: string;
  readonly cycle?: number;
  /** Why the item needs a person: Tirion's reason when it called a finding a false positive. */
  readonly reason?: string;
  /** Set when this item's fix was rolled back by the gate; the next attempt's prompt tells Tirion about it. */
  readonly lastRollback?: string;
}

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
  /** Tirion's reason when it called the finding a false positive. */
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
  /** The status after the revert was analysed; when nothing was rolled back, the status of the shipped fix. */
  readonly after: GateStatus;
  readonly analysedSha?: string;
  readonly rolledBack: boolean;
  /** The status the shipped fix produced (for example "ERROR"); only set when it was rolled back. */
  readonly redAfter?: GateStatus;
  /** The metric keys of the gate conditions that were ERROR when the fix turned the gate red; only set when it was rolled back. */
  readonly failed?: string[];
  /** The revert commit; only set when it was rolled back. */
  readonly revertSha?: string;
  readonly summary: string;
}

export type StepFn = (ctx: CrewContext, input: CycleInput) => Promise<JsonObject>;

/** A readable commit subject: the failing test's name for test items, the rule and file otherwise; cut at 72 characters. */
export function commitSubject(item: WorkItem): string {
  const subject = item.source === "test" ? `fix(test): ${item.key.slice("test:".length)}` : `fix(${item.rule}): ${item.file}`;
  return subject.length <= 72 ? subject : `${subject.slice(0, 69)}...`;
}

const short = (sha: string | undefined): string => (sha ?? "").slice(0, 7);
const need = <T extends JsonObject>(ctx: CrewContext, input: CycleInput, stepId: StepId): T => {
  const value = ctx.output<T>(input, stepId);
  if (value === undefined) throw new Error(`step ${stepId} has no saved output for ${input.cycleId}`);
  return value;
};

/** Dispatcher: start every cycle from a clean checkout of the remote main, then collect the work. */
export const scan: StepFn = async (ctx, input) => {
  const { git, config } = ctx;
  await git.cleanWorkTree();
  await git.fetch(config.remote);
  await git.exec(["checkout", "--quiet", "-B", config.patientBranch, `${config.remote}/${config.patientBranch}`]);
  const headSha = await git.head();
  await ensureAnalysed(ctx, input, headSha);
  const tests = await runTests(config.testArgs, config.patientDir);
  const sonarItems = await ctx.sonar.openItems();
  const gate = await ctx.sonar.gate();
  const items = dedupe([...testItems(tests), ...sonarItems]);
  const output: ScanOutput = {
    headSha,
    items,
    gate: gate.status,
    testsPassed: tests.passed,
    failingTests: tests.failures,
    summary: `main ${short(headSha)}: ${sonarItems.length} SonarQube item(s), ${tests.failures.length} failing test(s), gate ${gate.status}`
  };
  return output;
};

/** Planner: most severe open item that has attempts left. */
export const plan: StepFn = async (ctx, input) => {
  const found = need<ScanOutput>(ctx, input, "scan");
  const records = ctx.items();
  const eligible = found.items
    .filter((item) => {
      const record = records[item.key];
      return record === undefined || (record.status === "open" && record.attempts < ctx.config.maxAttemptsPerItem);
    })
    .sort(bySeverity);
  const item = eligible[0] ?? null;
  const output: PlanOutput = {
    item,
    open: eligible.length,
    summary: item ? `next: ${item.rule} in ${item.file} (${item.severity}); ${eligible.length} open` : "nothing left to fix; watching main"
  };
  return output;
};

/** Fixer: Tirion fixes the item on a branch; the commit carries the step id, so a re-run finds it instead of redoing it. */
export const fix: StepFn = async (ctx, input) => {
  const { git, config } = ctx;
  const planned = need<PlanOutput>(ctx, input, "plan");
  const found = need<ScanOutput>(ctx, input, "scan");
  if (!planned.item) return { status: "skipped", summary: "no item planned" } satisfies FixOutput;
  const stepKey = `${input.cycleId}/fix`;
  const branch = `nightshift/${input.cycleId}`;
  if (await git.branchExists(branch)) {
    const existing = await git.findStepCommit(branch, stepKey);
    if (existing) {
      return { status: "committed", commit: existing, branch, reused: true, summary: `already committed ${short(existing)} before the restart; not asking Tirion again` } satisfies FixOutput;
    }
  }
  await git.cleanWorkTree();
  await git.createBranch(branch, found.headSha);
  const outcome = await runTirion(planned.item, config.patientDir, stepKey, {
    command: config.bins.tirion,
    timeoutSeconds: config.tirion.timeoutSeconds,
    retries: config.tirion.retries,
    retryBaseSeconds: config.tirion.retryBaseSeconds,
    evidenceDir: config.evidenceDir,
    permissionMode: config.tirion.permissionMode,
    sleep: ctx.sleep
  }, { knownFailures: found.failingTests, testCommand: config.testCommand, testDir: config.testDir, testStyle: config.testStyle, previousAttempt: ctx.items()[planned.item.key]?.lastRollback });
  const dirty = await git.isDirty();
  if (!outcome.ok && !(outcome.incomplete && dirty)) return { status: "failed", branch, summary: `Tirion did not finish: ${outcome.summary}` } satisfies FixOutput;
  if (!dirty) {
    if (outcome.falsePositive !== undefined) {
      return { status: "false-positive", branch, reason: outcome.falsePositive, summary: `Tirion says false positive: ${outcome.falsePositive}` } satisfies FixOutput;
    }
    return { status: "failed", branch, summary: "Tirion changed nothing" } satisfies FixOutput;
  }
  const commit = await git.commitAll(commitSubject(planned.item), {
    [STEP_TRAILER]: stepKey,
    [ITEM_TRAILER]: planned.item.key
  });
  const how = outcome.ok ? `Tirion fixed it in ${outcome.attempts} attempt(s)` : "Tirion ended incomplete but left a change; the Verifier decides";
  return { status: "committed", commit, branch, summary: `${how}: commit ${short(commit)}` } satisfies FixOutput;
};

/** Verifier: tests on the fix branch; a test that passed on main must still pass, and a targeted test must now pass. */
export const verify: StepFn = async (ctx, input) => {
  const fixed = need<FixOutput>(ctx, input, "fix");
  const found = need<ScanOutput>(ctx, input, "scan");
  const planned = need<PlanOutput>(ctx, input, "plan");
  if (fixed.status !== "committed" || !fixed.commit) return { status: "skipped", newFailures: [], summary: "nothing to verify" } satisfies VerifyOutput;
  await ctx.git.cleanWorkTree();
  await ctx.git.exec(["checkout", "--quiet", "--detach", fixed.commit]);
  const tests = await runTests(ctx.config.testArgs, ctx.config.patientDir);
  const before = new Set(found.failingTests);
  const newFailures = tests.failures.filter((name) => !before.has(name));
  const target = planned.item?.source === "test" ? planned.item.key.slice("test:".length) : undefined;
  const targetStillFails = target !== undefined && tests.failures.includes(target);
  const passed = newFailures.length === 0 && !targetStillFails;
  const summary = passed
    ? `tests ok on ${short(fixed.commit)} (${tests.failures.length} known failure(s) left)`
    : `blocked: ${targetStillFails ? `"${target}" still fails` : `new failures: ${newFailures.join(", ")}`}`;
  return { status: passed ? "passed" : "failed", newFailures, summary } satisfies VerifyOutput;
};

/** Shipper: fast-forward main to the verified commit and push. Both halves check first, so a re-run is a no-op. */
export const ship: StepFn = async (ctx, input) => {
  const { git, config } = ctx;
  const verified = need<VerifyOutput>(ctx, input, "verify");
  const fixed = need<FixOutput>(ctx, input, "fix");
  if (verified.status !== "passed" || !fixed.commit) return { shipped: false, summary: `not shipped (${verified.status})` } satisfies ShipOutput;
  const main = config.patientBranch;
  const remoteMain = `${config.remote}/${main}`;
  await git.cleanWorkTree();
  await git.checkout(main);
  if (await git.isAncestor(fixed.commit, main)) {
    await ctx.log.write("SKIP", `main already contains ${short(fixed.commit)}; not merging again`, { cycle: input.cycle });
  } else {
    await git.exec(["merge", "--quiet", "--ff-only", fixed.commit]);
  }
  await git.fetch(config.remote);
  if (await git.isAncestor(fixed.commit, remoteMain)) {
    await ctx.log.write("SKIP", `${remoteMain} already has ${short(fixed.commit)}; not pushing again`, { cycle: input.cycle });
  } else {
    await git.push(config.remote, main);
  }
  const sha = await git.head(main);
  return { shipped: true, sha, summary: `main -> ${short(sha)} pushed` } satisfies ShipOutput;
};

/** Gatekeeper: wait for SonarQube Cloud to analyse what we pushed, read the gate, and undo a push that turned it red. */
export const gate: StepFn = async (ctx, input) => {
  const { sonar, config, git } = ctx;
  const found = need<ScanOutput>(ctx, input, "scan");
  const shipped = need<ShipOutput>(ctx, input, "ship");
  const fixed = need<FixOutput>(ctx, input, "fix");
  let analysedSha: string | undefined;
  if (shipped.shipped && shipped.sha) {
    await ensureAnalysed(ctx, input, shipped.sha, false);
    analysedSha = await waitForAnalysis(ctx, shipped.sha);
  }
  const redGate = await sonar.gate();
  const before = found.gate;
  let rolledBack = false;
  let redAfter: GateStatus | undefined;
  let failed: string[] | undefined;
  let revertSha: string | undefined;
  if (shipped.shipped && before === "OK" && redGate.status === "ERROR" && fixed.commit) {
    rolledBack = await rollback(ctx, input, fixed.commit);
    redAfter = redGate.status;
    failed = redGate.conditions.filter((condition) => condition.status === "ERROR").map((condition) => condition.metric);
    const revert = await git.head(config.patientBranch);
    revertSha = revert;
    // The revert is a new commit on main: make sure SonarQube Cloud has analysed it before reading the gate again,
    // so the morning report never shows the failed gate of a fix that is already gone.
    await ensureAnalysed(ctx, input, revert);
    analysedSha = await waitForAnalysis(ctx, revert);
  }
  const after = (await sonar.gate()).status;
  const transition = before === after ? `gate ${after}` : `gate ${before} -> ${after}`;
  const failedNote = failed !== undefined && failed.length > 0 ? ` (failed: ${failed.join(", ")})` : "";
  let msg: string;
  if (rolledBack) {
    // "gate OK -> ERROR on <fix sha> (failed: ...); rolled back; gate OK again on <revert sha>"
    const revertNote = analysedSha === revertSha ? `gate ${after} again on ${short(revertSha)}` : "gate after rollback not seen in time";
    msg = `gate ${before} -> ${redAfter} on ${short(fixed.commit)}${failedNote}; rolled back; ${revertNote}`;
  } else {
    const waited = shipped.shipped ? (analysedSha === shipped.sha ? ` (analysis of ${short(analysedSha)})` : " (analysis not seen in time; read latest)") : "";
    msg = `${transition}${waited}`;
  }
  await ctx.log.write("GATE", msg, {
    cycle: input.cycle,
    data: { before, after, sha: shipped.sha ?? found.headSha, revertSha, failed, project: sonar.projectUrl() }
  });
  return { before, after, analysedSha, rolledBack, redAfter, failed, revertSha, summary: transition } satisfies GateOutput;
};

/**
 * When the crew analyses the patient itself (NIGHTSHIFT_SCANNER), make sure SonarQube Cloud has an analysis of `sha`:
 * ask first, upload only if it is missing, so a re-run after a crash does not upload again. Without a scanner this
 * is a no-op and SonarQube Cloud's automatic analysis of the pushed commit is awaited instead.
 */
async function ensureAnalysed(ctx: CrewContext, input: CycleInput, sha: string, wait = true): Promise<void> {
  const { config, git, sonar } = ctx;
  const scanner = config.sonar.scanner;
  if (!scanner) return;
  if ((await sonar.latestAnalysedRevision().catch(() => undefined)) === sha) return;
  const back = await git.head();
  if (back !== sha) await git.exec(["checkout", "--quiet", "--detach", sha]);
  const upload = await uploadAnalysis(config.patientDir, {
    command: scanner,
    projectKey: config.sonar.projectKey,
    organization: config.sonar.organization,
    baseUrl: config.sonar.baseUrl,
    coverageArgs: config.coverageArgs
  });
  if (back !== sha) await git.exec(["checkout", "--quiet", config.patientBranch]);
  await ctx.log.write("ANALYSE", `${upload.ok ? "uploaded" : "upload FAILED for"} SonarQube analysis of ${short(sha)} (${upload.seconds} s)${upload.ok ? "" : `: ${upload.summary}`}`, { cycle: input.cycle });
  if (!upload.ok) throw new Error(`SonarQube scanner failed: ${upload.summary}`);
  if (wait) await waitForAnalysis(ctx, sha);
}

async function waitForAnalysis(ctx: CrewContext, sha: string): Promise<string | undefined> {
  const deadline = ctx.now().getTime() + ctx.config.sonar.analysisWaitSeconds * 1000;
  let seen: string | undefined;
  while (ctx.now().getTime() < deadline) {
    seen = await ctx.sonar.latestAnalysedRevision().catch(() => undefined);
    if (seen === sha) return seen;
    await ctx.sleep(ctx.config.sonar.pollSeconds * 1000);
  }
  return seen;
}

async function rollback(ctx: CrewContext, input: CycleInput, commit: string): Promise<boolean> {
  const { git, config } = ctx;
  const stepKey = `${input.cycleId}/revert`;
  const main = config.patientBranch;
  if (!(await git.findStepCommit(main, stepKey))) {
    await git.exec(["revert", "--no-edit", "--no-commit", commit]);
    await git.commitAll(`revert: fix from ${input.cycleId} turned the quality gate red`, { [STEP_TRAILER]: stepKey });
  }
  await git.push(config.remote, main);
  await ctx.log.write("ROLLBACK", `reverted ${short(commit)}: it turned the SonarQube gate red`, { cycle: input.cycle });
  return true;
}

export const STEPS: Record<StepId, StepFn> = { scan, plan, fix, verify, ship, gate };
