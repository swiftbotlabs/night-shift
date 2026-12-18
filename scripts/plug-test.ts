/**
 * Pull the plug yourself. Runs a short keyless shift, SIGKILLs the crew twice mid-step (once while the
 * Verifier runs, once while Tirion is working), restarts it the way systemd would, and checks that it resumed
 * from the saved step without redoing finished work. About two minutes, no accounts, no keys.
 *
 *   npm run plug-test
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../src/paths.ts";
import { loadConfig } from "../src/config.ts";
import type { ShiftState } from "../src/shift.ts";
import { readJson } from "../src/store.ts";
import { REPO_ROOT, createWorld, mainHistory, stepTrailers } from "./keyless-world.ts";

interface Kill {
  readonly cycle: number;
  readonly step: string;
}

const KILLS: readonly Kill[] = [
  { cycle: 2, step: "verify" },
  { cycle: 3, step: "fix" }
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

async function killDuring(child: ChildProcess, currentFile: string, kill: Kill): Promise<boolean> {
  for (;;) {
    if (child.exitCode !== null) return false;
    const current = readJson<{ cycle?: number; stepId?: string }>(currentFile);
    const atTarget = current?.stepId === kill.step && current.cycle === kill.cycle;
    const pastTarget = (current?.cycle ?? 0) > kill.cycle && current?.stepId !== undefined;
    if (atTarget || pastTarget) {
      process.kill(-(child.pid ?? 0), "SIGKILL");
      console.log(`\n>>> PLUG PULLED: kill -9 crew (pid ${child.pid}) during cycle ${current?.cycle} step ${current?.stepId}\n`);
      return true;
    }
    await sleep(20);
  }
}

export async function plugTest(home = join(REPO_ROOT, ".plug-test")): Promise<boolean> {
  const world = await createWorld(home);
  const env = { ...world.env, ...(process.env["NIGHTSHIFT_ENGINE"] ? { NIGHTSHIFT_ENGINE: process.env["NIGHTSHIFT_ENGINE"] } : {}) };
  const config = loadConfig({ ...process.env, ...env });
  const p = paths(config);
  const before: string[][] = [];
  let child = startCrew(env);
  for (const kill of KILLS) {
    const killed = await killDuring(child, p.current, kill);
    await exited(child);
    if (!killed) break;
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
  const checks: Array<[string, boolean]> = [
    ["crew finished the shift (exit 0)", code === 0 && shift?.status === "finished"],
    [`pulled the plug ${KILLS.length} times and saw ${KILLS.length} CRASH lines`, before.length === KILLS.length && (log.match(/ CRASH /g) ?? []).length === KILLS.length],
    ["resumed from the saved step (RESUMED ... from step k/6)", /RESUMED cycle \d+ from step [2-6]\/6/.test(log)],
    ["no finished work redone: every Night-Shift-Step trailer appears once on main", new Set(trailers).size === trailers.length],
    ["commits made before each kill kept their hashes", before.every((snapshot) => snapshot.every((sha, index) => history[index] === sha))],
    ["quality gate ended green (ERROR -> OK)", shift?.gate[0]?.status === "ERROR" && shift.gate.at(-1)?.status === "OK"]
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
