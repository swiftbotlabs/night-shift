# Spec: src/shift.ts (the supervisor: one shift of cycles, crash-safe)

Purpose: run one shift (cycles of the six steps until the deadline, then the morning report). Every piece of progress
is on disk before the next one starts, so the process can be killed at any instant (SIGKILL by the chaos unit, a reboot)
and started again by systemd; it then carries on from the last saved step and says so in the log.

## Read these, and nothing else from src/ (signatures only; they do not change)
- src/engine/types.ts (STEP_IDS, CycleEngine, CycleInput, EngineFactory, JsonObject, SavedCheckpoint, StepId)
- src/steps.ts: only the exported names CrewContext, ItemRecord, PlanOutput, FixOutput, ShipOutput, GateOutput, STEPS
  (read docs/specs/steps.md, section "Exports", instead of the file)
- src/paths.ts (paths(config): shift, lock, heartbeat, lastExit, current, logBase(shiftId), checkpoint(cycleId),
  stepStarted(cycleId, stepId), stepOutput(cycleId, stepId)), src/store.ts (readJson, writeJsonAtomic), src/roles.ts (ROLES)
- src/log.ts lines 1-75 (RunLog: constructor(base, { echo, now }), write(kind, msg, fields), jsonlPath)
- src/report.ts: only `writeMorningReport(config, state, jsonlPath, now, projectUrl)`, which returns
  `{ markdownPath, headline: { line, ... } }`
- src/tools/git.ts: only `clearStaleLocks(): Promise<string[]>`; src/tools/sonar.ts: GateStatus, SonarClient (measures, projectUrl)
- src/config.ts lines 1-78 (Config: shiftMinutes, cycleMinutes, mode, engine, patientDir, maxAttemptsPerItem, heartbeatSeconds)

## Exports (src/cli.ts, src/chaos.ts, src/report.ts, scripts/ and the tests import them; must not change)
- `interface ShiftState` (saved as JSON in the shift file; old files must still load):
  `shiftId` (readonly), `status: "running" | "finished"`, `startedAt` and `deadline` (readonly ISO), `cyclesDone: number`,
  `current?: { cycle: number; cycleId: string; startedAt: string; done: boolean; failures?: number }`, `nextCycleAt?: string`,
  `items: Record<string, ItemRecord>`, `gate: Array<{ at: string; status: GateStatus; cycle: number }>`, `crashes: number`,
  `resumes: number`, `rollbacks?: number` (missing in old files = 0), `finishedAt?: string`,
  `health?: { start?: Record<string, string>; end?: Record<string, string> }`.
- `interface SupervisorDeps { config; git; sonar; engineFactory: EngineFactory; now?: () => Date; sleep?: (ms) => Promise<void>; echo?: boolean }` (readonly).
- `newShiftId(now: Date): string` = "night-" + ISO date and time "YYYYMMDD-HHMM" of `now` in UTC (e.g. night-20261219-0400).
- `isAlive(pid: number): boolean`: `process.kill(pid, 0)` succeeds -> true; it throws EPERM -> true; any other error -> false.
- `class Supervisor` with `constructor(deps: SupervisorDeps)`, `async start(): Promise<ShiftState>` and a `state` getter.
  Defaults: now = () => new Date(); sleep = a setTimeout promise. Keep internals private (`#fields`).

## Constants
6 steps (STEP_COUNT = STEP_IDS.length); stepNo(stepId) = its 1-based position. A failing cycle is retried at most 3 times
(MAX_CYCLE_FAILURES), 120 s apart (CYCLE_RETRY_MS), then set aside. hhmm(iso) = characters 11-19 of the ISO string (HH:MM:SS).
A run id (`randomUUID()` from node:crypto) is made once per Supervisor.

## start() (text in quotes is exact: the morning report, the video and the evidence tools read these log lines)
1. Open the shift: read the shift file. If none: shiftId = newShiftId(now), status running, startedAt now, deadline =
   now + shiftMinutes, cyclesDone 0, items {}, gate [], crashes 0, resumes 0, rollbacks 0. Create the RunLog
   (`paths.logBase(shiftId)`, echo = deps.echo ?? true, now). For a NEW shift only: save, then log SHIFT_START
   "shift <id> until <deadline> (<shiftMinutes> min, a cycle every <cycleMinutes> min, mode <mode>, engine <engine>)"
   with `{ shiftId, data: { patient: config.patientDir, sonar: sonar.projectUrl() } }`.
2. Take the lock: read the lock file `{ pid, startedAt, runId? }`. If its pid is not ours and isAlive(pid): throw
   "another supervisor (pid <pid>) is running this shift". Write `{ pid: process.pid, startedAt: now, runId }`. The previous
   supervisor died if a lock existed with a different runId (compare run ids, not pids: in a fresh pid namespace every
   restart gets the same pid); remember its pid.
3. Status already "finished": log INFO "shift <id> already finished at <finishedAt>; nothing to do", remove the lock, return the state.
4. If the previous supervisor died: report the crash (below); then `git.clearStaleLocks()`: if it removed files, log WARN
   "removed <n> stale git lock file(s) the killed run left in the patient repo: <a, b>" with `{ shiftId, data: { locks } }`;
   if it throws, log WARN "could not clear stale git lock files in the patient repo (<message>); carrying on" and go on.
   Then announce a resume between cycles (below).
5. engine = `await deps.engineFactory({ runStep: (stepId, input) => <run step>, saveCheckpoint: (c) => <save checkpoint> })`.
6. Start the heartbeat; run the loop; finish; always stop the heartbeat (try/finally). Return the state.

## Crash report
Read heartbeat `{ at }`, last exit `{ at, result?, code?, status? }` and current `{ pid, stepId?, cycle? }`.
how = "exit <code ?? ?>/<status ?? ?> (<result ?? unknown>)" when the exit record exists and its `at` >= the heartbeat's `at`
(no heartbeat = ""), else "no clean exit recorded". during = " during step <n>/6 <stepId> of cycle <cycle>" when current has a stepId.
crashes += 1, save, log CRASH "previous supervisor pid <pid> stopped without finishing<during>: <how>; last heartbeat <hhmm or none>"
with `{ shiftId, data: { previousPid, heartbeat: beat?.at, exit, crashes } }`.

## Loop
Forever: if `current` exists and is not done: if its failures > 0, sleep 120 s; run that cycle; continue.
Else if now >= deadline (ISO string compare): return. nextAt = nextCycleAt ?? now. If nextAt > now: wakeAt = the earlier of
nextAt and the deadline; log WAIT "idle until <hhmm(wakeAt)>Z (<cyclesDone> cycle(s) done)" `{ shiftId }`; sleep until wakeAt; continue.
Else start cycle n = cyclesDone + 1 with cycleId "<shiftId>-c<n, 2 digits>": current = `{ cycle, cycleId, startedAt: now, done: false }`,
nextCycleAt = now + cycleMinutes, save, log CYCLE_START "cycle <n> (<cycleId>)" `{ shiftId, cycle }`, run the cycle.

## Run a cycle
saved = the checkpoint file of the cycle. If saved: announce the resume. Else if the "scan" step-started file exists:
announce a restart before the first checkpoint. pending = saved ? engine.describe(saved).next : all steps.
If saved and nothing is pending: log SKIP "every step of this cycle was already done before the restart" `{ cycle }`.
Else `await engine.run(input, saved)`; on an error: failures = (current.failures ?? 0) + 1, store it, save; if failures >= 3
log WARN "cycle <n> failed <failures> times (<message>); setting it aside and moving on" `{ cycle }` and complete the cycle;
otherwise log WARN "cycle <n> failed (<failures>/3): <message>; retrying from its last checkpoint in 120 s" `{ cycle }` and return
(the loop retries it). After a successful run (or set aside): complete the cycle.

## Resume messages (the video and the plug test match these)
- With a checkpoint: `{ completed, next } = engine.describe(saved)`; resumes += 1, save. evidence = completed steps joined by ", ",
  each "<stepId>" plus " (<first 7 chars of its saved output's commit, or else sha>)" when that is a string.
  from = "from step <n>/6 (<next[0]>)" or "after its last step" when nothing is next; skipped = " - steps 1-<k> skipped, already done: <evidence>"
  when k = completed.length > 0. Log RESUME "RESUMED cycle <n> <from><skipped>" `{ shiftId, cycle, data: { completed, next, resumes } }`,
  then for each completed step SKIP "<stepId> not run again (saved in checkpoint)" `{ cycle, step, stepNo, stepCount: 6, role: ROLES[step].role }`.
- Between cycles (after a crash, when there is no unfinished current cycle): resumes += 1, save, log RESUME
  "RESUMED between cycles: <cyclesDone> cycle(s) already done and not repeated; <next>" `{ shiftId }`, next =
  "next cycle at <hhmm(nextCycleAt)>Z" or "starting the first cycle".
- Killed before the first checkpoint: resumes += 1, save, log RESUME
  "RESUMED cycle <n> from step 1/6 (scan) - killed before the first checkpoint, nothing to skip" `{ shiftId, cycle }`.

## Run a step (the engine calls this through runStep)
where = `{ cycle, step: stepId, stepNo, stepCount: 6, role: ROLES[stepId].role }`. If the step-started file exists with another pid:
log REDO "<stepId> was in flight at the crash (started <hhmm(at)>Z by pid <pid>); running it again - it checks its own effects first" (where).
Write the step-started file `{ pid, at: now }` and the current file `{ pid, cycle, cycleId, stepId, since: now }`; log STEP_START
`ROLES[stepId].does` (where). Run `STEPS[stepId](context, input)`; write its output to the step-output file; log STEP_DONE
"<output.summary ?? done> (<seconds, 1 decimal> s)" (where). After "scan", when health.start is missing or empty, record health "start".
On an error log STEP_FAIL "<message>" (where) and rethrow. Always (finally) write current `{ pid, cycle, cycleId, since: now }` (no stepId).
Context: `{ config, log, git, sonar, items: () => state.items, output: (input, stepId) => readJson(stepOutput file), sleep, now }`.
Save checkpoint: needs `current.cycleId` (else throw "checkpoint outside a cycle"); write it to the cycle's checkpoint file.

## Health
`sonar.measures()` -> `state.health = { ...state.health, [when]: measures }`, save. On an error log WARN
"could not read SonarQube Cloud measures for the Code health section (<message>); the section stays out of the morning report" `{ shiftId }`.

## Complete a cycle (must be safe to repeat: it reads only the cycle's saved outputs)
Read plan, fix, ship, gate outputs. If plan has an item: before = items[key] ?? `{ key, rule, file, attempts: 0, status: "open" }`,
attempts = before.attempts + 1. success = ship.shipped === true and gate.rolledBack !== true. New record:
- success: `{ ...before, attempts, status: "fixed", sha: fix.commit, cycle, lastRollback: undefined }`
- else fix.status "false-positive": `{ ...before, attempts, status: "needs-review", reason: fix.reason, cycle }`
- else rolled back: `{ ...before, attempts, status: attempts >= maxAttemptsPerItem ? "gave-up" : "open", cycle,
  lastRollback: "your previous fix was rolled back because the quality gate failed on <gate.failed joined by ", " or "the gate">" }`
- else: `{ ...before, attempts, status: (attempts >= max ? "gave-up" : "open"), cycle }`.
If rolled back: rollbacks = (rollbacks ?? 0) + 1. Gate history: if rolled back and redAfter is set and the last entry's status is
not redAfter, push `{ at: now, status: redAfter, cycle }`; then if there is a gate output and the last entry's status is not
gate.after, push `{ at: now, status: after, cycle }`. current.done = true, cyclesDone = n, save, log CYCLE_DONE
"cycle <n> done" + (item ? ": <key> -> <new status>" : "") `{ shiftId, cycle }`.

## Finish
Record health "end"; report = writeMorningReport(config, state, log.jsonlPath, now, sonar.projectUrl()); log REPORT
"morning report written: <markdownPath>" `{ shiftId, data: { ...report.headline } }`; status "finished", finishedAt now, save;
log SHIFT_END report.headline.line `{ shiftId }`; remove the lock.

## Heartbeat
A beat: count it, write the heartbeat file `{ pid, at: now }`, log HEARTBEAT "alive, <cyclesDone> cycle(s) done"
`{ shiftId, data: { toText: beats % 10 === 0 } }`. One beat at once, then every heartbeatSeconds (setInterval, unref()); stop clears it.
Save = writeJsonAtomic(shift file, state).

## Tests that define the behaviour
test/chaos.test.ts, test/rollback.test.ts, test/plug.test.ts, test/store-and-log.test.ts and `npm run plug-test`
(kill at every step, resume, no step done twice, stale lock cleared, morning report).
