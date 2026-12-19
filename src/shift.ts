import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import type { Config } from "./config.ts";
import { STEP_IDS } from "./engine/types.ts";
import type { CycleEngine, CycleInput, EngineFactory, JsonObject, SavedCheckpoint, StepId } from "./engine/types.ts";
import { RunLog } from "./log.ts";
import { paths } from "./paths.ts";
import { writeMorningReport } from "./report.ts";
import { ROLES } from "./roles.ts";
import type { CrewContext, FixOutput, GateOutput, ItemRecord, PlanOutput, ShipOutput } from "./steps.ts";
import { STEPS } from "./steps.ts";
import { readJson, writeJsonAtomic } from "./store.ts";
import type { Git } from "./tools/git.ts";
import type { GateStatus, SonarClient } from "./tools/sonar.ts";

export interface ShiftState {
  readonly shiftId: string;
  status: "running" | "finished";
  readonly startedAt: string;
  readonly deadline: string;
  cyclesDone: number;
  current?: { cycle: number; cycleId: string; startedAt: string; done: boolean; failures?: number };
  nextCycleAt?: string;
  items: Record<string, ItemRecord>;
  gate: Array<{ at: string; status: GateStatus; cycle: number }>;
  crashes: number;
  resumes: number;
  /** How many fixes the gate rolled back during this shift; an old state file without it counts as 0. */
  rollbacks?: number;
  finishedAt?: string;
  /** Whole-repository SonarQube Cloud measures at the start and the end of the shift, for the morning report's Code health section. */
  health?: { start?: Record<string, string>; end?: Record<string, string> };
}

export interface SupervisorDeps {
  readonly config: Config;
  readonly git: Git;
  readonly sonar: SonarClient;
  readonly engineFactory: EngineFactory;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly echo?: boolean;
}

const STEP_COUNT = STEP_IDS.length;
/** A cycle that keeps failing (SonarQube down, provider out of quota) is retried this often, then set aside. */
const MAX_CYCLE_FAILURES = 3;
const CYCLE_RETRY_MS = 120_000;
const stepNo = (stepId: StepId): number => STEP_IDS.indexOf(stepId) + 1;
const hhmm = (iso: string): string => iso.slice(11, 19);

export function newShiftId(now: Date): string {
  return `night-${now.toISOString().slice(0, 16).replaceAll("-", "").replace(":", "").replace("T", "-")}`;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Runs one shift: cycles of the six crew steps until the deadline, then the morning report. Every piece of
 * progress is on disk before the next one starts, so the process can be killed at any instant and started
 * again (by systemd, after a reboot, or by hand) and it carries on from the last saved step.
 */
export class Supervisor {
  readonly #deps: SupervisorDeps;
  readonly #p: ReturnType<typeof paths>;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;
  #state!: ShiftState;
  #log!: RunLog;
  #engine!: CycleEngine;
  #heartbeat: NodeJS.Timeout | undefined;
  /** Unique per supervisor, so a restart is recognised even when the new process gets the same pid. */
  readonly #runId = randomUUID();
  #beats = 0;

  constructor(deps: SupervisorDeps) {
    this.#deps = deps;
    this.#p = paths(deps.config);
    this.#now = deps.now ?? (() => new Date());
    this.#sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  }

  /** Run (or continue) the shift to its end. Resolves when the morning report is written. */
  async start(): Promise<ShiftState> {
    this.#openShift();
    const previousPid = this.#takeLock();
    if (this.#state.status === "finished") {
      this.#log.write("INFO", `shift ${this.#state.shiftId} already finished at ${this.#state.finishedAt}; nothing to do`);
      this.#releaseLock();
      return this.#state;
    }
    if (previousPid !== undefined) {
      this.#reportCrash(previousPid);
      // Safe: this runs only after a crash, the crew's git children die with it (kill -9 of the process
      // group / systemd KillMode=control-group), and the patient is the crew's own working clone, so any
      // lock file found now is stale.
      try {
        const locks = await this.#deps.git.clearStaleLocks();
        if (locks.length > 0) {
          this.#log.write("WARN", `removed ${locks.length} stale git lock file(s) the killed run left in the patient repo: ${locks.join(", ")}`, {
            shiftId: this.#state.shiftId,
            data: { locks }
          });
        }
      } catch (error) {
        this.#log.write("WARN", `could not clear stale git lock files in the patient repo (${(error as Error).message}); carrying on`, {
          shiftId: this.#state.shiftId
        });
      }
      this.#announceResumeBetweenCycles();
    }
    this.#engine = await this.#deps.engineFactory({
      runStep: (stepId, input) => this.#runStep(stepId, input),
      saveCheckpoint: (checkpoint) => this.#saveCheckpoint(checkpoint)
    });
    this.#startHeartbeat();
    try {
      await this.#loop();
      await this.#finish();
    } finally {
      this.#stopHeartbeat();
    }
    return this.#state;
  }

  get state(): ShiftState {
    return this.#state;
  }

  /** Opens (or resumes) the shift. A NEW shift gets no health.start snapshot here: on a fresh project there is no
   *  analysis yet, so the snapshot is taken after the first "scan" step has uploaded one (see #runStep). */
  #openShift(): void {
    const existing = readJson<ShiftState>(this.#p.shift);
    if (existing) {
      this.#state = existing;
    } else {
      const now = this.#now();
      const shiftId = newShiftId(now);
      this.#state = {
        shiftId,
        status: "running",
        startedAt: now.toISOString(),
        deadline: new Date(now.getTime() + this.#deps.config.shiftMinutes * 60_000).toISOString(),
        cyclesDone: 0,
        items: {},
        gate: [],
        crashes: 0,
        resumes: 0,
        rollbacks: 0
      };
    }
    this.#log = new RunLog(this.#p.logBase(this.#state.shiftId), { echo: this.#deps.echo ?? true, now: this.#now });
    if (!existing) {
      this.#save();
      const { config } = this.#deps;
      this.#log.write("SHIFT_START", `shift ${this.#state.shiftId} until ${this.#state.deadline} (${config.shiftMinutes} min, a cycle every ${config.cycleMinutes} min, mode ${config.mode}, engine ${config.engine})`, {
        shiftId: this.#state.shiftId,
        data: { patient: config.patientDir, sonar: this.#deps.sonar.projectUrl() }
      });
    }
  }

  /**
   * Reads the whole-repository SonarQube Cloud measures once and stores them under `health.<when>`. A failing
   * read never stops the shift: it is logged as WARN and the field stays undefined. The "start" snapshot is only
   * taken while `health.start` is still undefined or empty, so a later scan never overwrites it.
   */
  async #recordHealth(when: "start" | "end"): Promise<void> {
    try {
      const measures = await this.#deps.sonar.measures();
      this.#state.health = { ...this.#state.health, [when]: measures };
      this.#save();
    } catch (error) {
      this.#log.write("WARN", `could not read SonarQube Cloud measures for the Code health section (${(error as Error).message}); the section stays out of the morning report`, { shiftId: this.#state.shiftId });
    }
  }

  /** Returns the pid of a previous supervisor that died holding the lock, if there was one. */
  #takeLock(): number | undefined {
    // The lock is removed only when a shift finishes, so any lock left behind means the last supervisor died.
    // Compare run ids, not pids: inside a fresh pid namespace (a sandbox, a container) every restart gets the
    // same low pid again, so "same pid" does not mean "same process".
    const lock = readJson<{ pid: number; startedAt: string; runId?: string }>(this.#p.lock);
    if (lock && lock.pid !== process.pid && isAlive(lock.pid)) {
      throw new Error(`another supervisor (pid ${lock.pid}) is running this shift`);
    }
    writeJsonAtomic(this.#p.lock, { pid: process.pid, startedAt: this.#now().toISOString(), runId: this.#runId });
    return lock && lock.runId !== this.#runId ? lock.pid : undefined;
  }

  #releaseLock(): void {
    rmSync(this.#p.lock, { force: true });
  }

  #reportCrash(previousPid: number): void {
    const beat = readJson<{ at: string }>(this.#p.heartbeat);
    const exit = readJson<{ at: string; result?: string; code?: string; status?: string }>(this.#p.lastExit);
    const current = readJson<{ pid: number; stepId?: StepId; cycle?: number }>(this.#p.current);
    const how = exit && exit.at >= (beat?.at ?? "") ? `exit ${exit.code ?? "?"}/${exit.status ?? "?"} (${exit.result ?? "unknown"})` : "no clean exit recorded";
    const during = current?.stepId ? ` during step ${stepNo(current.stepId)}/${STEP_COUNT} ${current.stepId} of cycle ${current.cycle}` : "";
    this.#state.crashes += 1;
    this.#save();
    this.#log.write("CRASH", `previous supervisor pid ${previousPid} stopped without finishing${during}: ${how}; last heartbeat ${beat ? hhmm(beat.at) : "none"}`, {
      shiftId: this.#state.shiftId,
      data: { previousPid, heartbeat: beat?.at, exit, crashes: this.#state.crashes }
    });
  }

  async #loop(): Promise<void> {
    for (;;) {
      const current = this.#state.current;
      if (current && !current.done) {
        if ((current.failures ?? 0) > 0) await this.#sleep(CYCLE_RETRY_MS);
        await this.#runCycle(current.cycle, current.cycleId);
        continue;
      }
      const now = this.#now();
      if (now.toISOString() >= this.#state.deadline) return;
      const nextAt = this.#state.nextCycleAt ?? now.toISOString();
      if (nextAt > now.toISOString()) {
        const wakeAt = nextAt < this.#state.deadline ? nextAt : this.#state.deadline;
        this.#log.write("WAIT", `idle until ${hhmm(wakeAt)}Z (${this.#state.cyclesDone} cycle(s) done)`, { shiftId: this.#state.shiftId });
        await this.#sleep(Math.max(0, new Date(wakeAt).getTime() - now.getTime()));
        continue;
      }
      const cycle = this.#state.cyclesDone + 1;
      const cycleId = `${this.#state.shiftId}-c${String(cycle).padStart(2, "0")}`;
      this.#state.current = { cycle, cycleId, startedAt: now.toISOString(), done: false };
      this.#state.nextCycleAt = new Date(now.getTime() + this.#deps.config.cycleMinutes * 60_000).toISOString();
      this.#save();
      this.#log.write("CYCLE_START", `cycle ${cycle} (${cycleId})`, { shiftId: this.#state.shiftId, cycle });
      await this.#runCycle(cycle, cycleId);
    }
  }

  async #runCycle(cycle: number, cycleId: string): Promise<void> {
    const input: CycleInput = { cycleId, cycle };
    const saved = readJson<SavedCheckpoint>(this.#p.checkpoint(cycleId));
    if (saved) this.#announceResume(input, saved);
    else if (existsSync(this.#p.stepStarted(cycleId, "scan"))) this.#announceRestartBeforeFirstCheckpoint(input);
    const pending = saved ? this.#engine.describe(saved).next : STEP_IDS;
    if (saved && pending.length === 0) {
      this.#log.write("SKIP", "every step of this cycle was already done before the restart", { cycle });
    } else {
      try {
        await this.#engine.run(input, saved);
      } catch (error) {
        if (!this.#cycleFailed(input, error as Error)) return;
      }
    }
    this.#completeCycle(input);
  }

  /** Returns true when the cycle should be set aside, false when it should be retried from its checkpoint. */
  #cycleFailed(input: CycleInput, error: Error): boolean {
    const current = this.#state.current;
    const failures = (current?.failures ?? 0) + 1;
    if (current) current.failures = failures;
    this.#save();
    if (failures >= MAX_CYCLE_FAILURES) {
      this.#log.write("WARN", `cycle ${input.cycle} failed ${failures} times (${error.message}); setting it aside and moving on`, { cycle: input.cycle });
      return true;
    }
    this.#log.write("WARN", `cycle ${input.cycle} failed (${failures}/${MAX_CYCLE_FAILURES}): ${error.message}; retrying from its last checkpoint in ${CYCLE_RETRY_MS / 1000} s`, { cycle: input.cycle });
    return false;
  }

  #announceResume(input: CycleInput, saved: SavedCheckpoint): void {
    const { completed, next } = this.#engine.describe(saved);
    const first = next[0];
    this.#state.resumes += 1;
    this.#save();
    const evidence = completed.map((stepId) => `${stepId}${this.#evidenceFor(input, stepId)}`).join(", ");
    const from = first ? `from step ${stepNo(first)}/${STEP_COUNT} (${first})` : "after its last step";
    const skipped = completed.length > 0 ? ` - steps 1-${completed.length} skipped, already done: ${evidence}` : "";
    this.#log.write("RESUME", `RESUMED cycle ${input.cycle} ${from}${skipped}`, {
      shiftId: this.#state.shiftId,
      cycle: input.cycle,
      data: { completed, next, resumes: this.#state.resumes }
    });
    for (const stepId of completed) {
      this.#log.write("SKIP", `${stepId} not run again (saved in checkpoint)`, { cycle: input.cycle, step: stepId, stepNo: stepNo(stepId), stepCount: STEP_COUNT, role: ROLES[stepId].role });
    }
  }

  #announceResumeBetweenCycles(): void {
    const current = this.#state.current;
    if (current && !current.done) return;
    this.#state.resumes += 1;
    this.#save();
    const next = this.#state.nextCycleAt ? `next cycle at ${hhmm(this.#state.nextCycleAt)}Z` : "starting the first cycle";
    this.#log.write("RESUME", `RESUMED between cycles: ${this.#state.cyclesDone} cycle(s) already done and not repeated; ${next}`, { shiftId: this.#state.shiftId });
  }

  #announceRestartBeforeFirstCheckpoint(input: CycleInput): void {
    this.#state.resumes += 1;
    this.#save();
    this.#log.write("RESUME", `RESUMED cycle ${input.cycle} from step 1/${STEP_COUNT} (scan) - killed before the first checkpoint, nothing to skip`, {
      shiftId: this.#state.shiftId,
      cycle: input.cycle
    });
  }

  #evidenceFor(input: CycleInput, stepId: StepId): string {
    const output = readJson<JsonObject>(this.#p.stepOutput(input.cycleId, stepId));
    const commit = output?.["commit"] ?? output?.["sha"];
    return typeof commit === "string" ? ` (${commit.slice(0, 7)})` : "";
  }

  async #runStep(stepId: StepId, input: CycleInput): Promise<JsonObject> {
    const where = { cycle: input.cycle, step: stepId, stepNo: stepNo(stepId), stepCount: STEP_COUNT, role: ROLES[stepId].role };
    const startedFile = this.#p.stepStarted(input.cycleId, stepId);
    const earlier = readJson<{ pid: number; at: string }>(startedFile);
    if (earlier && earlier.pid !== process.pid) {
      this.#log.write("REDO", `${stepId} was in flight at the crash (started ${hhmm(earlier.at)}Z by pid ${earlier.pid}); running it again - it checks its own effects first`, where);
    }
    const at = this.#now().toISOString();
    writeJsonAtomic(startedFile, { pid: process.pid, at });
    writeJsonAtomic(this.#p.current, { pid: process.pid, cycle: input.cycle, cycleId: input.cycleId, stepId, since: at });
    this.#log.write("STEP_START", ROLES[stepId].does, where);
    const began = Date.now();
    try {
      const output = await STEPS[stepId](this.#context(), input);
      writeJsonAtomic(this.#p.stepOutput(input.cycleId, stepId), output);
      this.#log.write("STEP_DONE", `${String(output["summary"] ?? "done")} (${((Date.now() - began) / 1000).toFixed(1)} s)`, where);
      // The scan step is the first one that makes an analysis exist on a fresh project, so the start snapshot of
      // the Code health section is taken right after it, never before.
      if (stepId === "scan" && (this.#state.health?.start === undefined || Object.keys(this.#state.health.start).length === 0)) {
        await this.#recordHealth("start");
      }
      return output;
    } catch (error) {
      this.#log.write("STEP_FAIL", (error as Error).message, where);
      throw error;
    } finally {
      writeJsonAtomic(this.#p.current, { pid: process.pid, cycle: input.cycle, cycleId: input.cycleId, since: this.#now().toISOString() });
    }
  }

  #context(): CrewContext {
    return {
      config: this.#deps.config,
      log: this.#log,
      git: this.#deps.git,
      sonar: this.#deps.sonar,
      items: () => this.#state.items,
      output: <T extends JsonObject>(input: CycleInput, stepId: StepId) => readJson<T>(this.#p.stepOutput(input.cycleId, stepId)),
      sleep: this.#sleep,
      now: this.#now
    };
  }

  #saveCheckpoint(checkpoint: SavedCheckpoint): void {
    const cycleId = this.#state.current?.cycleId;
    if (!cycleId) throw new Error("checkpoint outside a cycle");
    writeJsonAtomic(this.#p.checkpoint(cycleId), checkpoint);
  }

  /** Fold the cycle's outcome into the shift state. Safe to repeat: it reads only the cycle's saved outputs. */
  #completeCycle(input: CycleInput): void {
    const read = <T extends JsonObject>(stepId: StepId) => readJson<T>(this.#p.stepOutput(input.cycleId, stepId));
    const planned = read<PlanOutput>("plan");
    const fixed = read<FixOutput>("fix");
    const shipped = read<ShipOutput>("ship");
    const gated = read<GateOutput>("gate");
    const item = planned?.item;
    if (item) {
      const before = this.#state.items[item.key] ?? { key: item.key, rule: item.rule, file: item.file, attempts: 0, status: "open" as const };
      const success = shipped?.shipped === true && gated?.rolledBack !== true;
      const attempts = before.attempts + 1;
      const rolledBack = gated?.rolledBack === true;
      this.#state.items[item.key] = success
        ? { ...before, attempts, status: "fixed", sha: fixed?.commit, cycle: input.cycle, lastRollback: undefined }
        : fixed?.status === "false-positive"
          ? { ...before, attempts, status: "needs-review", reason: fixed.reason, cycle: input.cycle }
          : rolledBack
            ? { ...before, attempts, status: attempts >= this.#deps.config.maxAttemptsPerItem ? "gave-up" : "open", cycle: input.cycle, lastRollback: `your previous fix was rolled back because the quality gate failed on ${(gated.failed ?? []).join(", ") || "the gate"}` }
            : { ...before, attempts, status: attempts >= this.#deps.config.maxAttemptsPerItem ? "gave-up" : "open", cycle: input.cycle };
      if (rolledBack) this.#state.rollbacks = (this.#state.rollbacks ?? 0) + 1;
    }
    if (gated?.rolledBack === true && gated.redAfter !== undefined && this.#state.gate.at(-1)?.status !== gated.redAfter) {
      this.#state.gate.push({ at: this.#now().toISOString(), status: gated.redAfter, cycle: input.cycle });
    }
    if (gated && this.#state.gate.at(-1)?.status !== gated.after) {
      this.#state.gate.push({ at: this.#now().toISOString(), status: gated.after, cycle: input.cycle });
    }
    if (this.#state.current) this.#state.current.done = true;
    this.#state.cyclesDone = input.cycle;
    this.#save();
    this.#log.write("CYCLE_DONE", `cycle ${input.cycle} done${item ? `: ${item.key} -> ${this.#state.items[item.key]?.status}` : ""}`, { shiftId: this.#state.shiftId, cycle: input.cycle });
  }

  async #finish(): Promise<void> {
    await this.#recordHealth("end");
    const report = await writeMorningReport(this.#deps.config, this.#state, this.#log.jsonlPath, this.#now(), this.#deps.sonar.projectUrl());
    this.#log.write("REPORT", `morning report written: ${report.markdownPath}`, { shiftId: this.#state.shiftId, data: { ...report.headline } });
    this.#state.status = "finished";
    this.#state.finishedAt = this.#now().toISOString();
    this.#save();
    this.#log.write("SHIFT_END", report.headline.line, { shiftId: this.#state.shiftId });
    this.#releaseLock();
  }

  #startHeartbeat(): void {
    const beat = (): void => {
      this.#beats += 1;
      const at = this.#now().toISOString();
      writeJsonAtomic(this.#p.heartbeat, { pid: process.pid, at });
      this.#log.write("HEARTBEAT", `alive, ${this.#state.cyclesDone} cycle(s) done`, { shiftId: this.#state.shiftId, data: { toText: this.#beats % 10 === 0 } });
    };
    beat();
    this.#heartbeat = setInterval(beat, this.#deps.config.heartbeatSeconds * 1000);
    this.#heartbeat.unref();
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
  }

  #save(): void {
    writeJsonAtomic(this.#p.shift, this.#state);
  }
}
