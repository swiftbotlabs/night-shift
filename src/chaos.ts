import { randomInt } from "node:crypto";
import type { Config } from "./config.ts";
import { RunLog } from "./log.ts";
import { paths } from "./paths.ts";
import { isAlive } from "./shift.ts";
import type { ShiftState } from "./shift.ts";
import { readJson, writeJsonAtomic } from "./store.ts";

export interface ChaosPlan {
  readonly armedAt: string;
  kills: Array<{ at: string; done: boolean; firedAt?: string; pid?: number; step?: string }>;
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

/** Fire the armed kills. Each waits for the crew to be inside a step, so the plug is pulled mid-work. */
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
    const target = await waitForStep(p.current, sleep);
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
      new RunLog(p.logBase(shift.shiftId), { echo: true }).write("CHAOS", `pulled the plug: kill -9 pid ${lock.pid}${target ? ` during ${target}` : ""} (pre-armed at ${plan.armedAt})`, {
        shiftId: shift.shiftId,
        data: { pid: lock.pid, step: target }
      });
    }
  }
}

/** Steps where the crew is in the middle of real work (Tirion editing, tests, a push, an analysis upload). */
const WORK_STEPS = new Set(["fix", "verify", "ship", "gate"]);

/**
 * Wait until the crew is inside a step. For the first 20 minutes only a working step counts, so the plug is
 * pulled while Tirion is editing or a push is in flight; after that any step will do.
 */
async function waitForStep(currentFile: string, sleep: (ms: number) => Promise<void>): Promise<string | undefined> {
  for (let tries = 0; tries < 1_800; tries += 1) {
    const current = readJson<{ stepId?: string; cycle?: number }>(currentFile);
    if (current?.stepId && (tries >= 1_200 || WORK_STEPS.has(current.stepId))) return `cycle ${current.cycle} step ${current.stepId}`;
    await sleep(1_000);
  }
  return undefined;
}
