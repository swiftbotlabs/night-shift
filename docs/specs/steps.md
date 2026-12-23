# Spec: src/steps.ts (the six crew roles: one function per cycle step)

Purpose: the work of one cycle, split into six steps that the engine runs in order (scan, plan, fix, verify, ship,
gate). Every step can be killed at any moment and run again; each side effect checks first whether it already
happened (git trailers, ancestry, SonarQube's latest analysis), so a re-run never does it twice.

## Read these, and nothing else from src/ (signatures only; they do not change)
- src/engine/types.ts (StepId, CycleInput, JsonObject)
- src/config.ts lines 1-78 (the Config interface)
- src/log.ts lines 1-75 (RunLog.write(kind, msg, fields) and LogKind)
- src/tools/git.ts lines 1-100 (class Git, STEP_TRAILER, ITEM_TRAILER)
- src/tools/sonar.ts lines 1-40 (WorkItem, GateStatus, GateResult, SonarClient, bySeverity) and its `dedupe` export
- src/tools/tests.ts (runTests, testItems), src/tools/tirion.ts lines 1-50 (runTirion options/outcome), src/tools/scanner.ts lines 1-25 (uploadAnalysis)

## Exports (src/shift.ts, src/needs-you.ts, src/report.ts and the tests import them; names and fields must not change)
Interfaces, exactly these fields (they are saved to disk as step outputs; a resumed cycle reads them back):
- `ItemRecord { key; rule; file; attempts: number; status: "open" | "fixed" | "gave-up" | "needs-review"; sha?; cycle?: number; reason?; lastRollback? }` (strings unless noted; all readonly)
- `CrewContext { config: Config; log: RunLog; git: Git; sonar: SonarClient; items: () => Readonly<Record<string, ItemRecord>>; output: <T extends JsonObject>(input: CycleInput, stepId: StepId) => T | undefined; sleep: (ms: number) => Promise<void>; now: () => Date }`
- `ScanOutput extends JsonObject { headSha: string; items: WorkItem[]; gate: GateStatus; testsPassed: boolean; failingTests: string[]; passingTests?: number; failingFiles?: string[]; summary: string }`
- `PlanOutput extends JsonObject { item: WorkItem | null; open: number; summary: string }`
- `FixOutput extends JsonObject { status: "committed" | "skipped" | "failed" | "false-positive"; commit?; branch?; reused?: boolean; reason?; summary }`
- `VerifyOutput extends JsonObject { status: "passed" | "failed" | "skipped"; newFailures: string[]; summary }`
- `ShipOutput extends JsonObject { shipped: boolean; sha?; summary }`
- `GateOutput extends JsonObject { before: GateStatus; after: GateStatus; analysedSha?; rolledBack: boolean; redAfter?: GateStatus; failed?: string[]; revertSha?; summary }`
- `type StepFn = (ctx: CrewContext, input: CycleInput) => Promise<JsonObject>`
- `commitSubject(item: WorkItem): string`: for `source === "test"`: `fix(test): <key without the "test:" prefix>`;
  otherwise `fix(<rule>): <file>`; longer than 72 characters -> first 69 characters + `...`.
- `STEPS: Record<StepId, StepFn>` = `{ scan, plan, fix, verify, ship, gate }` (each also exported by name).
Helpers: `short(sha)` = first 7 characters ("" for undefined). `need(ctx, input, stepId)` = the saved output of an
earlier step of the same cycle, or throw `step <stepId> has no saved output for <cycleId>`.

## The steps (text in quotes is exact: the morning report, the evidence tools and the tests read it)
1. scan (Dispatcher). `git.cleanWorkTree()`, `git.fetch(remote)`, `git.exec(["checkout","--quiet","-B", patientBranch, "<remote>/<patientBranch>"])`,
   headSha = `git.head()`; `ensureAnalysed(ctx, input, headSha)`; `runTests(config.testArgs, config.patientDir)`;
   `sonar.openItems()`; `sonar.gate()`; items = `dedupe([...testItems(tests), ...sonarItems])`.
   Output: headSha, items, gate (status), testsPassed, failingTests (= tests.failures), summary
   "main <short head>: <n> SonarQube item(s), <m> failing test(s), gate <status>".
2. plan (Planner). Eligible = scan items whose record is missing, or is "open" with attempts < config.maxAttemptsPerItem;
   sort by `bySeverity`; item = the first or null. Summary: "next: <rule> in <file> (<severity>); <n> open" or
   "nothing left to fix; watching main".
3. fix (Fixer). No planned item -> `{ status: "skipped", summary: "no item planned" }`.
   stepKey = "<cycleId>/fix", branch = "nightshift/<cycleId>". If the branch exists and `git.findStepCommit(branch, stepKey)`
   finds a commit -> `{ status: "committed", commit, branch, reused: true, summary: "already committed <short> before the restart; not asking Tirion again" }`.
   Else cleanWorkTree, `createBranch(branch, scan.headSha)`, then `runTirion(item, config.patientDir, stepKey, { command: config.bins.tirion,
   timeoutSeconds, retries, retryBaseSeconds (all from config.tirion), evidenceDir: config.evidenceDir, permissionMode: config.tirion.permissionMode,
   sleep: ctx.sleep }, { knownFailures: scan.failingTests, testCommand, testDir, testStyle (from config), previousAttempt: items()[item.key]?.lastRollback })`.
   dirty = `git.isDirty()`.
   - not ok and not (incomplete and dirty) -> `{ status: "failed", branch, summary: "Tirion did not finish: <outcome.summary>" }`
   - not dirty and outcome.falsePositive set -> `{ status: "false-positive", branch, reason, summary: "Tirion says false positive: <reason>" }`
   - not dirty otherwise -> `{ status: "failed", branch, summary: "Tirion changed nothing" }`
   - else `git.commitAll(commitSubject(item), { [STEP_TRAILER]: stepKey, [ITEM_TRAILER]: item.key })` ->
     `{ status: "committed", commit, branch, summary: "<how>: commit <short>" }`, how = "Tirion fixed it in <attempts> attempt(s)"
     when ok, else "Tirion ended incomplete but left a change; the Verifier decides".
4. verify (Verifier). Fix not "committed" or no commit -> `{ status: "skipped", newFailures: [], summary: "nothing to verify" }`.
   Else cleanWorkTree, `exec(["checkout","--quiet","--detach", commit])`, runTests. newFailures = failures not in scan.failingTests.
   Changed on 23 Dec (`cb06143`, `e0a5b8b`, after the third night; the 21 Dec rewrite worked from the version before):
   `blockReason(tests, scanOut, item)` gives the reason not to ship, the first that applies: the run timed out; the planned
   test (key without "test:") still fails; new failures; a test file that fails as a whole and did not on main; fewer
   passing tests than on main (scan.passingTests); the command failed without naming a test. passed = no reason.
   Summary passed: "tests ok on <short commit> (<k> known failure(s) left)" (k = all failures now); failed: "blocked: <reason>".
5. ship (Shipper). Verify not "passed" or no fix commit -> `{ shipped: false, summary: "not shipped (<verify status>)" }`.
   Else cleanWorkTree, `checkout(patientBranch)`; if `isAncestor(commit, patientBranch)` log SKIP
   "main already contains <short>; not merging again", else `exec(["merge","--quiet","--ff-only", commit])`;
   `fetch(remote)`; if `isAncestor(commit, "<remote>/<branch>")` log SKIP "<remote>/<branch> already has <short>; not pushing again",
   else `push(remote, patientBranch)`. sha = `git.head(patientBranch)` -> `{ shipped: true, sha, summary: "main -> <short sha> pushed" }`.
   (Log calls: `ctx.log.write(kind, msg, { cycle: input.cycle })`.)
6. gate (Gatekeeper). If shipped: `ensureAnalysed(ctx, input, shipped.sha, false)` then analysedSha = `waitForAnalysis(ctx, shipped.sha)`.
   red = `sonar.gate()`; before = scan.gate. If shipped and before === "OK" and red.status === "ERROR" and the fix has a commit:
   rolledBack = `rollback(...)`, redAfter = red.status, failed = metrics of red conditions with status "ERROR",
   revertSha = `git.head(patientBranch)`, then `ensureAnalysed(ctx, input, revertSha)` and analysedSha = `waitForAnalysis(ctx, revertSha)`
   (so the report never shows the red gate of a fix that is already gone). after = `(await sonar.gate()).status`.
   transition = "gate <after>" if before === after else "gate <before> -> <after>"; failedNote = " (failed: <m1, m2>)" when failed is non-empty.
   Log GATE message: rolled back -> "gate <before> -> <redAfter> on <short fix commit><failedNote>; rolled back; <note>", note =
   "gate <after> again on <short revert>" when analysedSha === revertSha else "gate after rollback not seen in time";
   not rolled back -> transition + (shipped ? (analysedSha === shipped.sha ? " (analysis of <short>)" : " (analysis not seen in time; read latest)") : "").
   GATE log fields: `{ cycle, data: { before, after, sha: shipped.sha ?? scan.headSha, revertSha, failed, project: sonar.projectUrl() } }`.
   Output: before, after, analysedSha, rolledBack, redAfter, failed, revertSha, summary = transition.

## Private helpers
- `ensureAnalysed(ctx, input, sha, wait = true)`: no `config.sonar.scanner` -> return. If `sonar.latestAnalysedRevision()`
  (errors count as undefined) is already sha -> return. Remember HEAD; if it is not sha, `exec(["checkout","--quiet","--detach", sha])`;
  `uploadAnalysis(config.patientDir, { command: scanner, projectKey, organization, baseUrl (config.sonar), coverageArgs: config.coverageArgs })`;
  check out `patientBranch` again if HEAD was moved; log ANALYSE "uploaded SonarQube analysis of <short> (<seconds> s)" or
  "upload FAILED for SonarQube analysis of <short> (<seconds> s): <summary>"; on failure throw "SonarQube scanner failed: <summary>";
  if wait, `waitForAnalysis(ctx, sha)`.
- `waitForAnalysis(ctx, sha): Promise<string | undefined>`: until `ctx.now()` passes now + config.sonar.analysisWaitSeconds,
  poll `latestAnalysedRevision()` (errors = undefined); when it equals sha return sha; else `ctx.sleep(pollSeconds * 1000)`.
  On timeout return the last revision seen.
- `rollback(ctx, input, commit): Promise<boolean>`: stepKey "<cycleId>/revert". If `findStepCommit(patientBranch, stepKey)` finds
  nothing: `exec(["revert","--no-edit","--no-commit", commit])` and `commitAll("revert: fix from <cycleId> turned the quality gate red", { [STEP_TRAILER]: stepKey })`.
  Then `push(remote, patientBranch)` (also on a re-run: pushing an already pushed branch is harmless), log ROLLBACK
  "reverted <short commit>: it turned the SonarQube gate red", return true. Write it so SonarQube does not see a function
  that always returns the same value (S3516): for example return whether a revert commit is now on the branch.

## Tests that define the behaviour
test/rollback.test.ts, test/chaos.test.ts, test/plug.test.ts, test/report-needs-you.test.ts and `npm run plug-test`.
