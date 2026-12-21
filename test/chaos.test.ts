import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { armChaos, runChaos } from "../src/chaos.ts";
import type { ChaosPlan } from "../src/chaos.ts";
import { loadConfig } from "../src/config.ts";
import { paths } from "../src/paths.ts";
import type { ShiftState } from "../src/shift.ts";
import { readJson, writeJsonAtomic } from "../src/store.ts";

let scratch = 0;

/** A fresh scratch home per test, removed first so a leftover run cannot leak into the next one. */
function scratchHome(): string {
  scratch += 1;
  const home = join(import.meta.dirname, "..", ".test-scratch", `chaos-runner-${scratch}`);
  rmSync(home, { recursive: true, force: true });
  return home;
}

function shiftState(overrides: Partial<ShiftState> = {}): ShiftState {
  const now = Date.now();
  return {
    shiftId: "night-chaos-1",
    status: "running",
    startedAt: new Date(now - 60 * 60_000).toISOString(),
    deadline: new Date(now + 5 * 60 * 60_000).toISOString(),
    cyclesDone: 0,
    items: {},
    gate: [],
    crashes: 0,
    resumes: 0,
    ...overrides
  };
}

/** A fake sleep that resolves at once and lets the test rewrite the state files on every call. */
function fakeSleep(onCall: () => void): (ms: number) => Promise<void> {
  return async () => {
    onCall();
  };
}

function spawnVictim(): { pid: number; kill: (signal: NodeJS.Signals) => void; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> } {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return { pid: child.pid as number, kill: (signal) => child.kill(signal), exited };
}

test("runChaos kills the crew mid-work once the kill's time has come", async () => {
  const home = scratchHome();
  const config = loadConfig({ NIGHTSHIFT_MODE: "keyless", NIGHTSHIFT_HOME: home }, home);
  const p = paths(config);
  const victim = spawnVictim();
  try {
    const now = new Date();
    writeJsonAtomic(p.shift, shiftState());
    writeJsonAtomic(p.lock, { pid: victim.pid, startedAt: now.toISOString(), runId: "test-run" });
    writeJsonAtomic(p.current, { pid: process.pid, cycle: 1, cycleId: "c1", stepId: "scan", since: now.toISOString() });
    writeJsonAtomic(p.stepOutput("c1", "plan"), { item: { key: "javascript:S1481:src/a.js", source: "sonar-issue", rule: "javascript:S1481", file: "src/a.js", message: "m", severity: "MAJOR", type: "BUG" }, open: 1, summary: "" });
    const plan = armChaos(config, 1, now);
    plan.kills[0]!.at = new Date(Date.now() - 1_000).toISOString();
    writeJsonAtomic(p.chaos, plan);

    // The kill's moment passes while the crew is still in "scan": not a working step, so the runner waits.
    // On the next sleep the crew moves to "fix" of cycle 2, whose Planner picked an item: the runner must fire.
    let moved = false;
    const fired = await runChaos(config, fakeSleep(() => {
      if (!moved) {
        moved = true;
        writeJsonAtomic(p.current, { pid: process.pid, cycle: 2, cycleId: "c2", stepId: "fix", since: new Date().toISOString() });
        writeJsonAtomic(p.stepOutput("c2", "plan"), { item: { key: "javascript:S1481:src/a.js", source: "sonar-issue", rule: "javascript:S1481", file: "src/a.js", message: "m", severity: "MAJOR", type: "BUG" }, open: 1, summary: "" });
      }
    }));

    assert.equal(fired, 1);
    const saved = readJson<ChaosPlan>(p.chaos)!;
    assert.equal(saved.kills.length, 1);
    const kill = saved.kills[0]!;
    assert.equal(kill.done, true);
    assert.ok(typeof kill.firedAt === "string" && kill.firedAt.length > 0);
    assert.equal(kill.pid, victim.pid);
    assert.equal(kill.step, "cycle 2 step fix on javascript:S1481:src/a.js");
    const { code, signal } = await victim.exited;
    assert.equal(signal, "SIGKILL");
    assert.equal(code, null);
  } finally {
    try {
      process.kill(victim.pid, "SIGKILL");
    } catch {
      // already dead
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("runChaos never fires a kill whose cycle found nothing to work on", async () => {
  const home = scratchHome();
  const config = loadConfig({ NIGHTSHIFT_MODE: "keyless", NIGHTSHIFT_HOME: home }, home);
  const p = paths(config);
  const victim = spawnVictim();
  try {
    const now = new Date();
    const shift = shiftState();
    writeJsonAtomic(p.shift, shift);
    writeJsonAtomic(p.lock, { pid: victim.pid, startedAt: now.toISOString(), runId: "test-run" });
    writeJsonAtomic(p.current, { pid: process.pid, cycle: 1, cycleId: "c1", stepId: "fix", since: now.toISOString() });
    writeJsonAtomic(p.stepOutput("c1", "plan"), { item: null, open: 0, summary: "nothing left to fix; watching main" });
    const plan = armChaos(config, 1, now);
    plan.kills[0]!.at = new Date(Date.now() - 1_000).toISOString();
    writeJsonAtomic(p.chaos, plan);

    // The crew stays on a step whose Planner picked nothing; then the shift ends: the kill is skipped, never fired.
    let finished = false;
    const fired = await runChaos(config, fakeSleep(() => {
      if (!finished) {
        finished = true;
        writeJsonAtomic(p.shift, shiftState({ status: "finished", finishedAt: new Date().toISOString() }));
      }
    }));

    assert.equal(fired, 0);
    const saved = readJson<ChaosPlan>(p.chaos)!;
    const kill = saved.kills[0]!;
    assert.equal(kill.done, true);
    assert.equal(kill.skipped, "no working cycle before the shift ended");
    assert.equal(kill.firedAt, undefined);
    assert.equal(kill.pid, undefined);
    assert.equal(kill.step, undefined);
    const outcome = await Promise.race([
      victim.exited,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 200))
    ]);
    assert.equal(outcome, null, "the victim must still be alive: nothing was killed");
    const log = readFileSync(`${p.logBase(shift.shiftId)}.jsonl`, "utf8");
    assert.match(log, /kill not fired/);
  } finally {
    victim.kill("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  }
});

test("armChaos spreads three kills over the thirds of a six-hour shift", () => {
  const home = scratchHome();
  try {
    const config = loadConfig({ NIGHTSHIFT_MODE: "keyless", NIGHTSHIFT_HOME: home, NIGHTSHIFT_SHIFT_MINUTES: "360" }, home);
    const p = paths(config);
    const now = new Date();
    writeJsonAtomic(p.shift, shiftState({ startedAt: now.toISOString(), deadline: new Date(now.getTime() + 6 * 3_600_000).toISOString() }));
    const plan = armChaos(config, 3, now);
    assert.equal(plan.kills.length, 3);
    const from = now.getTime() + 30 * 60_000;
    const to = now.getTime() + 6 * 3_600_000 - 30 * 60_000;
    const third = (to - from) / 3;
    const bounds = [from, from + third, from + 2 * third, to];
    for (const kill of plan.kills) {
      const at = new Date(kill.at).getTime();
      const index = Math.min(2, Math.max(0, Math.floor((at - from) / third)));
      assert.ok(at >= bounds[index]! && at < bounds[index + 1]!, `${kill.at} is not in third ${index}`);
    }
    const sorted = plan.kills.map((kill) => new Date(kill.at).getTime());
    assert.ok(sorted[0]! < sorted[1]! && sorted[1]! < sorted[2]!, "kills must be ordered");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
