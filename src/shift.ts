import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import type { Config } from "./config.ts";
import {
  STEP_IDS,
  type CycleEngine,
  type CycleInput,
  type EngineFactory,
  type JsonObject,
  type SavedCheckpoint,
  type StepId
} from "./engine/types.ts";
import { paths } from "./paths.ts";
import { readJson, writeJsonAtomic } from "./store.ts";
import { ROLES } from "./roles.ts";
import { RunLog } from "./log.ts";
import { writeMorningReport } from "./report.ts";
import type { GateStatus, SonarClient } from "./tools/sonar.ts";
import type { Git } from "./tools/git.ts";
import { STEPS, type CrewContext, type ItemRecord, type PlanOutput, type FixOutput, type ShipOutput, type GateOutput } from "./steps.ts";

/** The shift file: everything the supervisor knows, saved before the next piece of progress starts. */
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
  rollbacks?: number;
  finishedAt?: string;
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
const MAX_CYCLE_FAILURES = 3;
const CYCLE_RETRY_MS = 120_000;

function stepNo(stepId: StepId): number {
  return STEP_IDS.indexOf(stepId) + 1;
}

function hhmm(iso: string): string {
  return iso.slice(11, 19);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** "night-" + the UTC date and time to the minute, e.g. night-20261219-0400. */
export function newShiftId(now: Date): string {
  const iso = now.toISOString();
  return `night-${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 13)}${iso.slice(14, 16)}`;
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
 * One shift: cycles of the six steps until the deadline, then the morning report. Every piece of progress is
 * on disk before the next one starts, so the process can be killed at any instant and started again; it then
 * carries on from the last saved step and says so in the log.
 */
export class Supervisor {
  readonly #deps: SupervisorDeps;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #runId = randomUUID();
  #state!: ShiftState;
  #log!: RunLog;
  #engine!: CycleEngine;
  #heartbeat?: ReturnType<typeof setInterval>;
  #beats = 0;

  constructor(deps: SupervisorDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
    this.#sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get state(): ShiftState {
    return this.#state;
  }

  async start(): Promise<ShiftState> {
    this.#openShift();
    const previousPid = this.#takeLock();
    if (this.#state.status === "finished") {
      this.#log.write("INFO", `shift ${this.#state.shiftId} already finished at ${this.#state.finishedAt}; nothing to do`, {
        shiftId: this.#state.shiftId
      });
      rmSync(paths(this.#deps.config).lock, { force: true });
      return this.#state;
    }
    if (previousPid !== undefined) {
      this.#reportCrash(previousPid);
      try {
        const removed = await this.#deps.git.clearStaleLocks();
        if (removed.length > 0) {
          this.#log.write(
            "WARN",
            `removed ${removed.length} stale git lock file(s) the killed run left in the patient repo: ${removed.join(", ")}`,
            { shiftId: this.#state.shiftId, data: { locks: removed } }
          );
        }
      } catch (error) {
        this.#log.write(
          "WARN",
          `could not clear stale git lock files in the patient repo (${message(error)}); carrying on`,
          { shiftId: this.#state.shiftId }
        );
      }
      const current = this.#state.current;
      if (!current || current.done) this.#announceBetweenCycles();
    }
    this.#engine = await this.#deps.engineFactory({
      runStep: (stepId, input) => this.#runStep(stepId, input),
      saveCheckpoint: (checkpoint) => this.#saveCheckpoint(checkpoint)
    });
    try {
      this.#startHeartbeat();
      await this.#loop();
      await this.#finish();
    } finally {
      this.#stopHeartbeat();
    }
    return this.#state;
  }

  /** Read the shift file, or open a new shift and log its start. */
  #openShift(): void {
    const { config } = this.#deps;
    const p = paths(config);
    const existing = readJson<ShiftState>(p.shift);
    if (existing) {
      this.#state = existing;
      this.#log = new RunLog(p.logBase(existing.shiftId), { echo: this.#deps.echo ?? true, now: this.#now });
      return;
    }
    const now = this.#now();
    const shiftId = newShiftId(now);
    this.#state = {
      shiftId,
      status: "running",
      startedAt: now.toISOString(),
      deadline: new Date(now.getTime() + config.shiftMinutes * 60_000).toISOString(),
      cyclesDone: 0,
      items: {},
      gate: [],
      crashes: 0,
      resumes: 0,
      rollbacks: 0
    };
    this.#log = new RunLog(p.logBase(shiftId), { echo: this.#deps.echo ?? true, now: this.#now });
    this.#save();
    this.#log.write(
      "SHIFT_START",
      `shift ${shiftId} until ${this.#state.deadline} (${config.shiftMinutes} min, a cycle every ${config.cycleMinutes} min, mode ${config.mode}, engine ${config.engine})`,
      { shiftId, data: { patient: config.patientDir, sonar: this.#deps.sonar.projectUrl() } }
    );
  }

  /** Take the lock; return the pid of the previous supervisor if it died (different run id), else undefined. */
  #takeLock(): number | undefined {
    const p = paths(this.#deps.config);
    const lock = readJson<{ pid: number; startedAt: string; runId?: string }>(p.lock);
    if (lock && lock.pid !== process.pid && isAlive(lock.pid)) {
      throw new Error(`another supervisor (pid ${lock.pid}) is running this shift`);
    }
    const previousPid = lock && lock.runId !== this.#runId ? lock.pid : undefined;
    writeJsonAtomic(p.lock, { pid: process.pid, startedAt: this.#now().toISOString(), runId: this.#runId });
    return previousPid;
  }

  /** Say what the killed supervisor left behind, from the heartbeat, the last exit and the current file. */
  #reportCrash(previousPid: number): void {
    const p = paths(this.#deps.config);
    const beat = readJson<{ at: string }>(p.heartbeat);
    const exit = readJson<{ at: string; result?: string; code?: number; status?: string }>(p.lastExit);
    const current = readJson<{ pid: number; stepId?: string; cycle?: number }>(p.current);
    const how =
      exit && exit.at >= (beat?.at ?? "")
        ? `exit ${exit.code ?? "?"}/${exit.status ?? "?"} (${exit.result ?? "unknown"})`
        : "no clean exit recorded";
    const during =
      current?.stepId !== undefined ? ` during step ${stepNo(current.stepId as StepId)}/6 ${current.stepId} of cycle ${current.cycle}` : "";
    this.#state.crashes += 1;
    this.#save();
    this.#log.write(
      "CRASH",
      `previous supervisor pid ${previousPid} stopped without finishing${during}: ${how}; last heartbeat ${beat ? hhmm(beat.at) : "none"}`,
      { shiftId: this.#state.shiftId, data: { previousPid, heartbeat: beat?.at, exit, crashes: this.#state.crashes } }
    );
  }

  /** Read SonarQube Cloud measures for the Code health section of the morning report. */
  async #recordHealth(when: "start" | "end"): Promise<void> {
    try {
      const measures = await this.#deps.sonar.measures();
      this.#state.health = { ...this.#state.health, [when]: measures };
      this.#save();
    } catch (error) {
      this.#log.write(
        "WARN",
        `could not read SonarQube Cloud measures for the Code health section (${message(error)}); the section stays out of the morning report`,
        { shiftId: this.#state.shiftId }
      );
    }
  }

  /** Cycles until the deadline; a cycle that fails is retried at most MAX_CYCLE_FAILURES times, then set aside. */
  async #loop(): Promise<void> {
    for (;;) {
      const current = this.#state.current;
      if (current && !current.done) {
        if ((current.failures ?? 0) > 0) await this.#sleep(CYCLE_RETRY_MS);
        await this.#runCycle();
        continue;
      }
      const now = this.#now().toISOString();
      if (now >= this.#state.deadline) return;
      const nextAt = this.#state.nextCycleAt ?? now;
      if (nextAt > now) {
        const wakeAt = nextAt < this.#state.deadline ? nextAt : this.#state.deadline;
        this.#log.write("WAIT", `idle until ${hhmm(wakeAt)}Z (${this.#state.cyclesDone} cycle(s) done)`, { shiftId: this.#state.shiftId });
        await this.#sleep(Math.max(0, new Date(wakeAt).getTime() - this.#now().getTime()));
        continue;
      }
      const n = this.#state.cyclesDone + 1;
      const cycleId = `${this.#state.shiftId}-c${String(n).padStart(2, "0")}`;
      this.#state.current = { cycle: n, cycleId, startedAt: this.#now().toISOString(), done: false };
      this.#state.nextCycleAt = new Date(this.#now().getTime() + this.#deps.config.cycleMinutes * 60_000).toISOString();
      this.#save();
      this.#log.write("CYCLE_START", `cycle ${n} (${cycleId})`, { shiftId: this.#state.shiftId, cycle: n });
      await this.#runCycle();
    }
  }

  /** Run one cycle from its checkpoint (or the start), or set it aside after too many failures. */
  async #runCycle(): Promise<void> {
    const p = paths(this.#deps.config);
    const current = this.#state.current!;
    const saved = readJson<SavedCheckpoint>(p.checkpoint(current.cycleId));
    if (saved) {
      this.#announceResume(saved);
    } else if (existsSync(p.stepStarted(current.cycleId, "scan"))) {
      this.#announceRestart();
    }
    const pending = saved ? this.#engine.describe(saved).next : STEP_IDS;
    if (saved && pending.length === 0) {
      this.#log.write("SKIP", "every step of this cycle was already done before the restart", { cycle: current.cycle });
    } else {
      const input: CycleInput = { cycleId: current.cycleId, cycle: current.cycle };
      try {
        await this.#engine.run(input, saved);
      } catch (error) {
        const failures = (current.failures ?? 0) + 1;
        current.failures = failures;
        this.#save();
        if (failures >= MAX_CYCLE_FAILURES) {
          this.#log.write(
            "WARN",
            `cycle ${current.cycle} failed ${failures} times (${message(error)}); setting it aside and moving on`,
            { cycle: current.cycle }
          );
          await this.#completeCycle();
        } else {
          this.#log.write(
            "WARN",
            `cycle ${current.cycle} failed (${failures}/3): ${message(error)}; retrying from its last checkpoint in 120 s`,
            { cycle: current.cycle }
          );
        }
        return;
      }
    }
    await this.#completeCycle();
  }

  /** Announce that a cycle carries on from its saved checkpoint, and list the steps it will not repeat. */
  #announceResume(saved: SavedCheckpoint): void {
    const { completed, next } = this.#engine.describe(saved);
    this.#state.resumes += 1;
    this.#save();
    const current = this.#state.current!;
    const evidence = completed
      .map((stepId) => {
        const output = readJson<JsonObject>(paths(this.#deps.config).stepOutput(current.cycleId, stepId));
        const sha = output?.["commit"] ?? output?.["sha"];
        return typeof sha === "string" ? `${stepId} (${sha.slice(0, 7)})` : stepId;
      })
      .join(", ");
    const from = next.length > 0 ? `from step ${stepNo(next[0])}/6 (${next[0]})` : "after its last step";
    const skipped = completed.length > 0 ? ` - steps 1-${completed.length} skipped, already done: ${evidence}` : "";
    this.#log.write("RESUME", `RESUMED cycle ${current.cycle} ${from}${skipped}`, {
      shiftId: this.#state.shiftId,
      cycle: current.cycle,
      data: { completed, next, resumes: this.#state.resumes }
    });
    for (const stepId of completed) {
      this.#log.write("SKIP", `${stepId} not run again (saved in checkpoint)`, {
        cycle: current.cycle,
        step: stepId,
        stepNo: stepNo(stepId),
        stepCount: STEP_COUNT,
        role: ROLES[stepId].role
      });
    }
  }

  /** Announce that the shift carries on between cycles: finished cycles are not repeated. */
  #announceBetweenCycles(): void {
    this.#state.resumes += 1;
    this.#save();
    const next = this.#state.nextCycleAt ? `next cycle at ${hhmm(this.#state.nextCycleAt)}Z` : "starting the first cycle";
    this.#log.write(
      "RESUME",
      `RESUMED between cycles: ${this.#state.cyclesDone} cycle(s) already done and not repeated; ${next}`,
      { shiftId: this.#state.shiftId }
    );
  }

  /** Announce that the killed run died before the first checkpoint of this cycle: nothing to skip. */
  #announceRestart(): void {
    const current = this.#state.current!;
    this.#state.resumes += 1;
    this.#save();
    this.#log.write(
      "RESUME",
      `RESUMED cycle ${current.cycle} from step 1/6 (scan) - killed before the first checkpoint, nothing to skip`,
      { shiftId: this.#state.shiftId, cycle: current.cycle }
    );
  }

  /** Run one step with logging, markers and idempotency checks; the engine calls this through runStep. */
  async #runStep(stepId: StepId, input: CycleInput): Promise<JsonObject> {
    const p = paths(this.#deps.config);
    const current = this.#state.current!;
    const where = { cycle: current.cycle, step: stepId, stepNo: stepNo(stepId), stepCount: STEP_COUNT, role: ROLES[stepId].role };
    const started = readJson<{ pid: number; at: string }>(p.stepStarted(current.cycleId, stepId));
    if (started && started.pid !== process.pid) {
      this.#log.write(
        "REDO",
        `${stepId} was in flight at the crash (started ${hhmm(started.at)}Z by pid ${started.pid}); running it again - it checks its own effects first`,
        where
      );
    }
    const now = this.#now().toISOString();
    writeJsonAtomic(p.stepStarted(current.cycleId, stepId), { pid: process.pid, at: now });
    writeJsonAtomic(p.current, { pid: process.pid, cycle: current.cycle, cycleId: current.cycleId, stepId, since: now });
    this.#log.write("STEP_START", ROLES[stepId].does, where);
    const startedAt = Date.now();
    try {
      const output = await STEPS[stepId](this.#context(), input);
      writeJsonAtomic(p.stepOutput(current.cycleId, stepId), output);
      const seconds = (Date.now() - startedAt) / 1000;
      this.#log.write("STEP_DONE", `${(output["summary"] as string | undefined) ?? "done"} (${seconds.toFixed(1)} s)`, where);
      if (stepId === "scan" && Object.keys(this.#state.health?.["start"] ?? {}).length === 0) await this.#recordHealth("start");
      return output;
    } catch (error) {
      this.#log.write("STEP_FAIL", message(error), where);
      throw error;
    } finally {
      writeJsonAtomic(p.current, { pid: process.pid, cycle: current.cycle, cycleId: current.cycleId, since: this.#now().toISOString() });
    }
  }

  /** What every step gets: the world, the log, and the saved outputs of earlier steps. */
  #context(): CrewContext {
    const { config, git, sonar } = this.#deps;
    const p = paths(config);
    return {
      config,
      log: this.#log,
      git,
      sonar,
      items: () => this.#state.items,
      output: <T extends JsonObject>(input: CycleInput, stepId: StepId): T | undefined =>
        readJson<T>(p.stepOutput(input.cycleId, stepId)),
      sleep: this.#sleep,
      now: this.#now
    };
  }

  #saveCheckpoint(checkpoint: SavedCheckpoint): void {
    const current = this.#state.current;
    if (!current) throw new Error("checkpoint outside a cycle");
    writeJsonAtomic(paths(this.#deps.config).checkpoint(current.cycleId), checkpoint);
  }

  /** Fold a finished cycle's saved outputs into the item records and the gate history; safe to repeat. */
  async #completeCycle(): Promise<void> {
    const p = paths(this.#deps.config);
    const current = this.#state.current!;
    const plan = readJson<PlanOutput>(p.stepOutput(current.cycleId, "plan"));
    const fix = readJson<FixOutput>(p.stepOutput(current.cycleId, "fix"));
    const ship = readJson<ShipOutput>(p.stepOutput(current.cycleId, "ship"));
    const gate = readJson<GateOutput>(p.stepOutput(current.cycleId, "gate"));
    if (plan?.item) {
      const key = plan.item.key;
      const before = this.#state.items[key] ?? { key, rule: plan.item.rule, file: plan.item.file, attempts: 0, status: "open" };
      const attempts = before.attempts + 1;
      const rolledBack = gate?.rolledBack === true;
      const success = ship?.shipped === true && !rolledBack;
      let record: ItemRecord;
      if (success) {
        record = { ...before, attempts, status: "fixed", sha: fix!.commit, cycle: current.cycle, lastRollback: undefined };
      } else if (fix?.status === "false-positive") {
        record = { ...before, attempts, status: "needs-review", reason: fix.reason, cycle: current.cycle };
      } else if (rolledBack) {
        const reason = gate?.failed && gate.failed.length > 0 ? `your previous fix was rolled back because the quality gate failed on ${gate.failed.join(", ")}` : "your previous fix was rolled back because the quality gate failed";
        record = {
          ...before,
          attempts,
          status: attempts >= this.#deps.config.maxAttemptsPerItem ? "gave-up" : "open",
          cycle: current.cycle,
          lastRollback: reason
        };
      } else {
        record = { ...before, attempts, status: attempts >= this.#deps.config.maxAttemptsPerItem ? "gave-up" : "open", cycle: current.cycle };
      }
      this.#state.items[key] = record;
      if (rolledBack) this.#state.rollbacks = (this.#state.rollbacks ?? 0) + 1;
    }
    if (gate?.rolledBack === true && gate.redAfter && this.#state.gate[this.#state.gate.length - 1]?.status !== gate.redAfter) {
      this.#state.gate.push({ at: this.#now().toISOString(), status: gate.redAfter, cycle: current.cycle });
    }
    if (gate && this.#state.gate[this.#state.gate.length - 1]?.status !== gate.after) {
      this.#state.gate.push({ at: this.#now().toISOString(), status: gate.after, cycle: current.cycle });
    }
    current.done = true;
    this.#state.cyclesDone = current.cycle;
    this.#save();
    const item = plan?.item;
    const status = item ? this.#state.items[item.key]?.status : undefined;
    this.#log.write("CYCLE_DONE", `cycle ${current.cycle} done${item && status ? `: ${item.key} -> ${status}` : ""}`, {
      shiftId: this.#state.shiftId,
      cycle: current.cycle
    });
  }

  /** The morning report, then the shift is finished and the lock goes. */
  async #finish(): Promise<void> {
    await this.#recordHealth("end");
    const report = await writeMorningReport(this.#deps.config, this.#state, this.#log.jsonlPath, this.#now(), this.#deps.sonar.projectUrl());
    this.#log.write("REPORT", `morning report written: ${report.markdownPath}`, {
      shiftId: this.#state.shiftId,
      data: { ...report.headline }
    });
    this.#state.status = "finished";
    this.#state.finishedAt = this.#now().toISOString();
    this.#save();
    this.#log.write("SHIFT_END", report.headline.line, { shiftId: this.#state.shiftId });
    rmSync(paths(this.#deps.config).lock, { force: true });
  }

  #startHeartbeat(): void {
    this.#beat();
    this.#heartbeat = setInterval(() => this.#beat(), this.#deps.config.heartbeatSeconds * 1000);
    this.#heartbeat.unref();
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }

  #beat(): void {
    this.#beats += 1;
    writeJsonAtomic(paths(this.#deps.config).heartbeat, { pid: process.pid, at: this.#now().toISOString() });
    this.#log.write("HEARTBEAT", `alive, ${this.#state.cyclesDone} cycle(s) done`, {
      shiftId: this.#state.shiftId,
      data: { toText: this.#beats % 10 === 0 }
    });
  }

  #save(): void {
    writeJsonAtomic(paths(this.#deps.config).shift, this.#state);
  }
}