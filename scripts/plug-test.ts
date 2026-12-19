/**
 * Pull the plug yourself. Runs a short keyless shift, SIGKILLs the crew twice mid-step (once while the
 * Verifier runs, once while Tirion is working), restarts it the way systemd would, and checks that it resumed
 * from the saved step without redoing finished work. About two minutes, no accounts, no keys.
 *
 *   npm run plug-test
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../src/paths.ts";
import { loadConfig } from "../src/config.ts";
import type { ShiftState } from "../src/shift.ts";
import { readJson } from "../src/store.ts";
import { REPO_ROOT, createWorld, mainHistory, stepTrailers } from "./keyless-world.ts";

interface Kill {
  readonly cycle: number;
  readonly step: string;
  /** Wait until this step's Tirion session file exists and holds at least one line, so the kill cuts a running session. */
  readonly waitTirion?: boolean;
}

const KILLS: readonly Kill[] = [
  { cycle: 2, step: "verify" },
  { cycle: 3, step: "fix", waitTirion: true }
];

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function startCrew(env: Record<string, string>): ChildProcess {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(REPO_ROOT, "src", "cli.ts"), "start"], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true
  });
  return child;
}

const exited = (child: ChildProcess) =>
  new Promise<number | null>((done) => {
    if (child.exitCode !== null || child.signalCode !== null) done(child.exitCode);
    else child.once("exit", (code) => done(code));
  });

async function killDuring(child: ChildProcess, currentFile: string, kill: Kill, evidenceDir: string): Promise<boolean> {
  for (;;) {
    if (child.exitCode !== null) return false;
    const current = readJson<{ cycle?: number; cycleId?: string; stepId?: string }>(currentFile);
    const atTarget = current?.stepId === kill.step && current.cycle === kill.cycle;
    const pastTarget = (current?.cycle ?? 0) > kill.cycle && current?.stepId !== undefined;
    if ((atTarget || pastTarget) && kill.waitTirion && current?.cycleId !== undefined && !tirionSessionHasLine(evidenceDir, current.cycleId, kill.step)) {
      // The crew is at the kill's step but Tirion has not streamed its first line yet: wait for the session.
      await sleep(20);
      continue;
    }
    if (atTarget || pastTarget) {
      process.kill(-(child.pid ?? 0), "SIGKILL");
      console.log(`\n>>> PLUG PULLED: kill -9 crew (pid ${child.pid}) during cycle ${current?.cycle} step ${current?.stepId}\n`);
      return true;
    }
    await sleep(20);
  }
}

/** True when the step's first Tirion session file exists and holds at least one line. */
function tirionSessionHasLine(evidenceDir: string, cycleId: string, step: string): boolean {
  const file = join(evidenceDir, "tirion", `${cycleId}_${step}.jsonl`);
  if (!existsSync(file)) return false;
  return readFileSync(file, "utf8").split("\n").some((line) => line.trim() !== "");
}

/** The first Tirion session file of a step (the one a kill cut), or undefined when there is none. */
function firstTirionSession(evidenceDir: string, cycleId: string, step: string): string | undefined {
  const file = join(evidenceDir, "tirion", `${cycleId}_${step}.jsonl`);
  return existsSync(file) ? file : undefined;
}

const hasResultLine = (file: string): boolean => readFileSync(file, "utf8").split("\n").some((line) => line.includes('"type":"result"'));

export async function plugTest(home = join(REPO_ROOT, ".plug-test")): Promise<boolean> {
  const world = await createWorld(home);
  const env = { ...world.env, ...(process.env["NIGHTSHIFT_ENGINE"] ? { NIGHTSHIFT_ENGINE: process.env["NIGHTSHIFT_ENGINE"] } : {}) };
  const config = loadConfig({ ...process.env, ...env });
  const p = paths(config);
  const before: string[][] = [];
  let child = startCrew(env);
  for (const kill of KILLS) {
    const killed = await killDuring(child, p.current, kill, config.evidenceDir);
    await exited(child);
    if (!killed) break;
    if (before.length === 0) {
      // The first kill landed mid-git-write: plant the lock file git leaves behind, as kill -9 would.
      writeFileSync(join(world.patient, ".git", "index.lock"), "");
      console.log(">>> planted a stale .git/index.lock in the patient repo, as a kill mid-git-write would\n");
    }
    before.push(await mainHistory(world));
    await sleep(1500);
    console.log(">>> restarting the crew, as systemd Restart=on-failure would\n");
    child = startCrew(env);
  }
  const code = await exited(child);
  const shift = readJson<ShiftState>(p.shift);
  const log = shift ? readFileSync(`${p.logBase(shift.shiftId)}.log`, "utf8") : "";
  const trailers = await stepTrailers(world);
  const history = await mainHistory(world);
  // The kill's cycle: its fix step's first session file is the one the kill cut; the rerun wrote the next one.
  const cutCycleId = shift ? `${shift.shiftId}-c${String(KILLS[1]!.cycle).padStart(2, "0")}` : "";
  const cutSession = firstTirionSession(config.evidenceDir, cutCycleId, KILLS[1]!.step);
  const rerunSession = cutSession ? join(config.evidenceDir, "tirion", `${cutCycleId}_${KILLS[1]!.step}.attempt-2.jsonl`) : undefined;
  const checks: Array<[string, boolean]> = [
    ["crew finished the shift (exit 0)", code === 0 && shift?.status === "finished"],
    [`pulled the plug ${KILLS.length} times and saw ${KILLS.length} CRASH lines`, before.length === KILLS.length && (log.match(/ CRASH /g) ?? []).length === KILLS.length],
    ["resumed from the saved step (RESUMED ... from step k/6)", /RESUMED cycle \d+ from step [2-6]\/6/.test(log)],
    ["no finished work redone: every Night-Shift-Step trailer appears once on main", new Set(trailers).size === trailers.length],
    ["commits made before each kill kept their hashes", before.every((snapshot) => snapshot.every((sha, index) => history[index] === sha))],
    ["quality gate ended green (ERROR -> OK)", shift?.gate[0]?.status === "ERROR" && shift.gate.at(-1)?.status === "OK"],
    ["a Tirion session cut by the kill kept its partial stream", cutSession !== undefined && readFileSync(cutSession, "utf8").trim() !== "" && !hasResultLine(cutSession) && rerunSession !== undefined && existsSync(rerunSession) && hasResultLine(rerunSession)],
    ["a stale git lock left by the kill was cleared on resume", log.split("\n").some((line) => line.includes("WARN") && line.includes("stale git lock") && line.includes("index.lock"))]
  ];
  console.log("\n=== PLUG TEST ===");
  for (const line of log.split("\n").filter((text) => / (CRASH|RESUME|REDO|GATE) /.test(text))) console.log(line);
  console.log("");
  for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  const passed = checks.every(([, ok]) => ok);
  console.log(`\n${passed ? "PLUG TEST PASSED" : "PLUG TEST FAILED"} - full log: ${shift ? `${p.logBase(shift.shiftId)}.log` : "(none)"}`);
  return passed;
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file://").href) {
  process.exitCode = (await plugTest()) ? 0 : 1;
}
