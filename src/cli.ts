#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { armChaos, runChaos } from "./chaos.ts";
import type { Config } from "./config.ts";
import { configProblems, loadConfig } from "./config.ts";
import { packEvidence } from "./evidence.ts";
import type { EngineFactory } from "./engine/types.ts";
import { KeylessSonar } from "./keyless/fake-sonar.ts";
import { RunLog } from "./log.ts";
import { paths } from "./paths.ts";
import { writeMorningReport } from "./report.ts";
import { Supervisor } from "./shift.ts";
import type { ShiftState } from "./shift.ts";
import { readJson, writeJsonAtomic } from "./store.ts";
import { run } from "./tools/exec.ts";
import { Git } from "./tools/git.ts";
import { SonarCloudClient } from "./tools/sonar.ts";
import type { SonarClient } from "./tools/sonar.ts";

const USAGE =
  "usage: nightshift start | status | report | record-exit | chaos-arm [count] | chaos-run | evidence <outDir> <crewCommit> | doctor";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readShift(config: Config): ShiftState | undefined {
  return readJson<ShiftState>(paths(config).shift);
}

/** The shift log of a config: a RunLog on the shift's log base with echo false, when a shift file exists. */
function shiftLog(config: Config): RunLog | undefined {
  const shift = readShift(config);
  return shift ? new RunLog(paths(config).logBase(shift.shiftId), { echo: false }) : undefined;
}

/** The last `count` non-empty lines of a text file, for the status command's tail of the run log. */
function tailLines(file: string, count: number): string[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n").filter((line) => line.trim().length > 0);
  return lines.slice(-count);
}

function ok(name: string, result: string): void {
  console.log(`ok   ${name}: ${result}`);
}

/** Run one doctor check: print its result, or FAIL with the message it threw. */
async function check(name: string, body: () => Promise<string>): Promise<void> {
  try {
    ok(name, await body());
  } catch (error) {
    console.log(`FAIL ${name}: ${messageOf(error)}`);
  }
}

/** Resolve the engine module named by config and return its `createEngine` factory. */
export async function loadEngine(config: Config): Promise<EngineFactory> {
  const specifier =
    config.engine === "omega"
      ? new URL("./engine/omega.ts", import.meta.url).href
      : pathToFileURL(resolve(config.engine)).href;
  const module = (await import(specifier)) as { createEngine: EngineFactory };
  return module.createEngine;
}

/** The git and sonar clients every command that talks to the outside world shares. */
export function buildDeps(config: Config): { git: Git; sonar: SonarClient } {
  const git = new Git({ bin: config.bins.git, cwd: config.patientDir, author: config.gitAuthor });
  const sonar = config.mode === "keyless" ? new KeylessSonar(git, config) : new SonarCloudClient(config.sonar);
  return { git, sonar };
}

async function commandStart(config: Config): Promise<void> {
  const problems = configProblems(config);
  if (problems.length > 0) throw new Error(`config: ${problems.join("; ")}`);
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      shiftLog(config)?.write(
        "PROCESS_EXIT",
        `${signal} received; exiting now - every finished step is saved, the next start resumes from there`
      );
      process.exit(0);
    });
  }
  process.on("beforeExit", () => {
    const shift = readShift(config);
    if (shift?.status === "running") {
      shiftLog(config)?.write("WARN", "event loop drained mid-shift; exiting 70 so the supervisor is restarted and resumes");
      process.exit(70);
    }
  });
  const { git, sonar } = buildDeps(config);
  await new Supervisor({ config, git, sonar, engineFactory: await loadEngine(config) }).start();
}

async function commandRecordExit(config: Config): Promise<void> {
  const exit = {
    at: new Date().toISOString(),
    result: process.env.SERVICE_RESULT,
    code: process.env.EXIT_CODE,
    status: process.env.EXIT_STATUS
  };
  writeJsonAtomic(paths(config).lastExit, exit);
  const shift = readShift(config);
  if (shift?.status === "running") {
    const tail = exit.result === "success" ? "stopped on request, the next start resumes" : "systemd restarts it";
    const message = `crew process ended: ${exit.code ?? "?"}/${exit.status ?? "?"} (${exit.result ?? "unknown"}); ${tail}`;
    shiftLog(config)?.write("PROCESS_EXIT", message, { data: exit });
  }
}

async function commandStatus(config: Config): Promise<void> {
  const shift = readShift(config);
  if (!shift) {
    console.log("no shift yet");
    return;
  }
  console.log(
    `${shift.shiftId}: ${shift.status}, ${shift.cyclesDone} cycle(s), crashes ${shift.crashes}, resumes ${shift.resumes}, deadline ${shift.deadline}`
  );
  const current = readJson(paths(config).current);
  const heartbeat = readJson<{ at: string }>(paths(config).heartbeat);
  console.log(`now: ${JSON.stringify(current)}; heartbeat ${heartbeat?.at ?? "none"}`);
  for (const line of tailLines(`${paths(config).logBase(shift.shiftId)}.log`, 15)) console.log(line);
}

async function commandReport(config: Config): Promise<void> {
  const shift = readShift(config);
  if (!shift) throw new Error("no shift to report on");
  const logBase = paths(config).logBase(shift.shiftId);
  const report = await writeMorningReport(config, shift, `${logBase}.jsonl`, new Date(), buildDeps(config).sonar.projectUrl());
  console.log(report.markdownPath);
}

async function commandChaosArm(config: Config, count?: string): Promise<void> {
  const plan = armChaos(config, Number(count ?? "2"), new Date());
  console.log(`armed ${plan.kills.length} kill(s): ${plan.kills.map((kill) => kill.at).join(", ")}`);
}

async function commandChaosRun(config: Config): Promise<void> {
  const fired = await runChaos(config);
  console.log(`chaos fired ${fired} kill(s)`);
}

async function commandEvidence(config: Config, outDir?: string, crewCommit?: string): Promise<void> {
  if (outDir === undefined || crewCommit === undefined) throw new Error("usage: nightshift evidence <outDir> <crewCommit>");
  const packed = await packEvidence(config, outDir, crewCommit);
  for (const file of packed.files) console.log(file);
  console.log(join(outDir, "README.md"));
}

async function commandDoctor(config: Config): Promise<void> {
  for (const problem of configProblems(config)) console.log(`FAIL config: ${problem}`);
  await check("node", async () => process.version);
  await check("git", async () => (await run(config.bins.git, ["--version"], { cwd: config.home })).stdout.trim());
  await check("tirion", async () => {
    const [bin, ...args] = config.bins.tirion;
    const result = await run(bin, [...args, "--version"], { cwd: config.home, timeoutMs: 30_000 });
    if (result.code === 0) return result.stdout.trim() || "ok";
    return `exit ${result.code}: ${result.stderr.trim()}`;
  });
  await check("patient", async () =>
    (await run(config.bins.git, ["remote", "get-url", config.remote], { cwd: config.patientDir })).stdout.trim()
  );
  await check("sonar gate", async () => (await buildDeps(config).sonar.gate()).status);
}

export async function main(argv: readonly string[]): Promise<void> {
  const config = loadConfig();
  const [command, ...rest] = argv;
  switch (command) {
    case "start":
      await commandStart(config);
      return;
    case "record-exit":
      await commandRecordExit(config);
      return;
    case "status":
      await commandStatus(config);
      return;
    case "report":
      await commandReport(config);
      return;
    case "chaos-arm":
      await commandChaosArm(config, rest[0]);
      return;
    case "chaos-run":
      await commandChaosRun(config);
      return;
    case "evidence":
      await commandEvidence(config, rest[0], rest[1]);
      return;
    case "doctor":
      await commandDoctor(config);
      return;
    default:
      console.log(USAGE);
      process.exitCode = command === undefined ? 0 : 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`nightshift: ${messageOf(error)}`);
    process.exit(1);
  });
}