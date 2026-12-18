import { randomInt } from "node:crypto";
import type { Config } from "./config.ts";
import { RunLog } from "./log.ts";
import { paths } from "./paths.ts";
import { isAlive } from "./shift.ts";
import type { ShiftState } from "./shift.ts";
import { readJson, writeJsonAtomic } from "./store.ts";

export interface ChaosPlan {
  readonly armedAt: string;
  kills: Array<{ at: string; done: boolean; firedAt?: string; pid?: number; step?: string; skipped?: string }>;
}

/**
 * Pre-arm the pull-the-plug test before the shift starts, so nobody touches the run: pick `count` random
 * moments inside the shift (away from its first and last stretch) at which the chaos unit will SIGKILL the crew.
 */
export function armChaos(config: Config, count: number, now: Date): ChaosPlan {
  const shift = readJson<ShiftState>(paths(config).shift);
  const start = shift ? new Date(shift.startedAt).getTime() : now.getTime();
  const end = shift ? new Date(shift.deadline).getTime() : now.getTime() + config.shiftMinutes * 60_000;
  const margin = Math.min(30 * 60_000, (end - start) / 6);
  const from = Math.max(start + margin, now.getTime());
  const to = end - margin;
  if (to <= from) throw new Error("the shift is too short to arm chaos kills");
  const slice = (to - from) / count;
  const kills = Array.from({ length: count }, (_, index) => {
    const at = from + index * slice + randomInt(0, Math.max(1, Math.floor(slice)));
    return { at: new Date(at).toISOString(), done: false };
  });
  const plan: ChaosPlan = { armedAt: now.toISOString(), kills };
  writeJsonAtomic(paths(config).chaos, plan);
  return plan;
}

/**
 * Fire the armed kills. Each waits until the crew is doing real work on a real item (a fix, verify, ship or
 * gate step of a cycle whose Planner picked something), so the plug is only ever pulled mid-work; a kill whose
 * moment passes without such a working cycle is marked skipped and never fires.
 */
export async function runChaos(config: Config, sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<number> {
  const p = paths(config);
  let fired = 0;
  for (;;) {
    const plan = readJson<ChaosPlan>(p.chaos);
    const next = plan?.kills.find((kill) => !kill.done);
    if (!plan || !next) return fired;
    const wait = new Date(next.at).getTime() - Date.now();
    if (wait > 0) {
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    const shift = readJson<ShiftState>(p.shift);
    if (shift?.status === "finished") return fired;
    const target = await waitForWork(config, sleep);
    if (!target) {
      next.done = true;
      next.skipped = "no working cycle before the shift ended";
      writeJsonAtomic(p.chaos, plan);
      if (shift) {
        new RunLog(p.logBase(shift.shiftId), { echo: true }).write("CHAOS", `kill not fired: ${next.skipped} (pre-armed at ${plan.armedAt})`, {
          shiftId: shift.shiftId,
          data: { skipped: next.skipped }
        });
      }
      continue;
    }
    const lock = readJson<{ pid: number }>(p.lock);
    if (!lock || !isAlive(lock.pid)) {
      await sleep(5_000);
      continue;
    }
    process.kill(lock.pid, "SIGKILL");
    fired += 1;
    next.done = true;
    next.firedAt = new Date().toISOString();
    next.pid = lock.pid;
    next.step = target;
    writeJsonAtomic(p.chaos, plan);
    if (shift) {
      new RunLog(p.logBase(shift.shiftId), { echo: true }).write("CHAOS", `pulled the plug: kill -9 pid ${lock.pid} during ${target} (pre-armed at ${plan.armedAt})`, {
        shiftId: shift.shiftId,
        data: { pid: lock.pid, step: target }
      });
    }
  }
}

/** Steps where the crew is in the middle of real work (Tirion editing, tests, a push, an analysis upload). */
const WORK_STEPS = new Set(["fix", "verify", "ship", "gate"]);

/**
 * True only when the crew is doing real work on a real item: a working step (fix, verify, ship, gate) of a
 * cycle whose Planner picked a work item. A cycle whose Planner found nothing ("nothing left to fix; watching
 * main") is idle and never counts.
 */
export function isWorkingMoment(current: { stepId?: string; cycleId?: string } | undefined, planned: { item?: unknown } | undefined): boolean {
  return current?.stepId !== undefined && WORK_STEPS.has(current.stepId) && typeof planned?.item === "object" && planned.item !== null;
}

/**
 * Wait until the crew is doing real work on a real item, then describe it as `cycle <n> step <stepId> on
 * <item.key>`. There is no fallback to other steps: the plug is only pulled mid-work. Returns undefined when
 * the shift is finished or after six hours of waiting.
 */
async function waitForWork(config: Config, sleep: (ms: number) => Promise<void>): Promise<string | undefined> {
  const p = paths(config);
  for (let tries = 0; tries < 21_600; tries += 1) {
    const shift = readJson<ShiftState>(p.shift);
    if (shift?.status === "finished") return undefined;
    const current = readJson<{ stepId?: string; cycle?: number; cycleId?: string }>(p.current);
    if (current?.cycleId) {
      const planned = readJson<{ item?: unknown }>(p.stepOutput(current.cycleId, "plan"));
      if (isWorkingMoment(current, planned)) {
        const key = (planned?.item as { key?: unknown } | undefined)?.key;
        return `cycle ${current.cycle} step ${current.stepId} on ${typeof key === "string" ? key : "?"}`;
      }
    }
    await sleep(1_000);
  }
  return undefined;
}
