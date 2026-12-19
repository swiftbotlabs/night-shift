#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { armChaos, runChaos } from "./chaos.ts";
import type { Config } from "./config.ts";
import { configProblems, loadConfig } from "./config.ts";
import type { EngineFactory } from "./engine/types.ts";
import { packEvidence } from "./evidence.ts";
import { KeylessSonar } from "./keyless/fake-sonar.ts";
import { RunLog } from "./log.ts";
import { paths } from "./paths.ts";
import { writeMorningReport } from "./report.ts";
import type { ShiftState } from "./shift.ts";
import { Supervisor } from "./shift.ts";
import { readJson, writeJsonAtomic } from "./store.ts";
import { run } from "./tools/exec.ts";
import { Git } from "./tools/git.ts";
import type { SonarClient } from "./tools/sonar.ts";
import { SonarCloudClient } from "./tools/sonar.ts";

export async function loadEngine(config: Config): Promise<EngineFactory> {
  const specifier = config.engine === "omega" ? new URL("./engine/omega.ts", import.meta.url).href : pathToFileURL(resolve(config.engine)).href;
  const engineModule = (await import(specifier)) as { createEngine: EngineFactory };
  return engineModule.createEngine;
}

export function buildDeps(config: Config): { git: Git; sonar: SonarClient } {
  const git = new Git({ bin: config.bins.git, cwd: config.patientDir, author: config.gitAuthor });
  const sonar = config.mode === "keyless" ? new KeylessSonar(git, config) : new SonarCloudClient(config.sonar);
  return { git, sonar };
}

function shiftLog(config: Config): RunLog | undefined {
  const shift = readJson<ShiftState>(paths(config).shift);
  return shift ? new RunLog(paths(config).logBase(shift.shiftId), { echo: false }) : undefined;
}

async function start(config: Config): Promise<void> {
  const problems = configProblems(config);
  if (problems.length > 0) throw new Error(`config: ${problems.join("; ")}`);
  const stop = (signal: NodeJS.Signals): void => {
    shiftLog(config)?.write("PROCESS_EXIT", `${signal} received; exiting now - every finished step is saved, the next start resumes from there`);
    process.exit(0);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  // If the event loop ever drains mid-shift (a child pipe that never closes, a lost promise), exit non-zero so
  // systemd restarts the crew and it resumes, instead of ending quietly as if the night were over.
  process.on("beforeExit", () => {
    const shift = readJson<ShiftState>(paths(config).shift);
    if (shift?.status !== "running") return;
    shiftLog(config)?.write("WARN", "event loop drained mid-shift; exiting 70 so the supervisor is restarted and resumes");
    process.exit(70);
  });
  const { git, sonar } = buildDeps(config);
  const supervisor = new Supervisor({ config, git, sonar, engineFactory: await loadEngine(config) });
  await supervisor.start();
}

/** systemd ExecStopPost: record how the last process ended, so the next start can say "crashed 03:12 (SIGKILL)". */
function recordExit(config: Config): void {
  const exit = { at: new Date().toISOString(), result: process.env["SERVICE_RESULT"], code: process.env["EXIT_CODE"], status: process.env["EXIT_STATUS"] };
  writeJsonAtomic(paths(config).lastExit, exit);
  const shift = readJson<ShiftState>(paths(config).shift);
  if (shift?.status === "running") shiftLog(config)?.write("PROCESS_EXIT", `crew process ended: ${exit.code ?? "?"}/${exit.status ?? "?"} (${exit.result ?? "unknown"}); ${exit.result === "success" ? "stopped on request, the next start resumes" : "systemd restarts it"}`, { data: exit });
}

function status(config: Config): void {
  const p = paths(config);
  const shift = readJson<ShiftState>(p.shift);
  if (!shift) {
    console.log("no shift yet");
    return;
  }
  const current = readJson<Record<string, unknown>>(p.current);
  const beat = readJson<{ at: string }>(p.heartbeat);
  console.log(`${shift.shiftId}: ${shift.status}, ${shift.cyclesDone} cycle(s), crashes ${shift.crashes}, resumes ${shift.resumes}, deadline ${shift.deadline}`);
  console.log(`now: ${JSON.stringify(current)}; heartbeat ${beat?.at ?? "none"}`);
  const text = readFileSync(`${p.logBase(shift.shiftId)}.log`, "utf8").trimEnd().split("\n");
  console.log(text.slice(-15).join("\n"));
}

async function doctor(config: Config): Promise<void> {
  const checks: Array<[string, () => Promise<string>]> = [
    ["node", async () => process.version],
    ["git", async () => (await run(config.bins.git, ["--version"], { cwd: config.home })).stdout.trim()],
    ["tirion", async () => {
      const [bin, ...args] = config.bins.tirion;
      const result = await run(bin ?? "", [...args, "--version"], { cwd: config.home, timeoutMs: 30_000 });
      return result.code === 0 ? result.stdout.trim() || "ok" : `exit ${result.code}: ${result.stderr.trim()}`;
    }],
    ["patient", async () => (await new Git({ bin: config.bins.git, cwd: config.patientDir, author: config.gitAuthor }).exec(["remote", "get-url", config.remote]))],
    ["sonar gate", async () => (await buildDeps(config).sonar.gate()).status]
  ];
  for (const problem of configProblems(config)) console.log(`FAIL config: ${problem}`);
  for (const [name, check] of checks) {
    try {
      console.log(`ok   ${name}: ${await check()}`);
    } catch (error) {
      console.log(`FAIL ${name}: ${(error as Error).message}`);
    }
  }
}

export async function main(argv: readonly string[]): Promise<void> {
  const config = loadConfig();
  const [command, ...rest] = argv;
  switch (command) {
    case "start":
      await start(config);
      break;
    case "record-exit":
      recordExit(config);
      break;
    case "status":
      status(config);
      break;
    case "report": {
      const shift = readJson<ShiftState>(paths(config).shift);
      if (!shift) throw new Error("no shift to report on");
      console.log((await writeMorningReport(config, shift, `${paths(config).logBase(shift.shiftId)}.jsonl`, new Date(), buildDeps(config).sonar.projectUrl())).markdownPath);
      break;
    }
    case "chaos-arm": {
      const plan = armChaos(config, Number(rest[0] ?? "2"), new Date());
      console.log(`armed ${plan.kills.length} kill(s): ${plan.kills.map((kill) => kill.at).join(", ")}`);
      break;
    }
    case "chaos-run":
      console.log(`chaos fired ${await runChaos(config)} kill(s)`);
      break;
    case "evidence": {
      const [outDir, crewCommit] = rest;
      if (!outDir || !crewCommit) throw new Error("usage: nightshift evidence <outDir> <crewCommit>");
      const packed = await packEvidence(config, outDir, crewCommit);
      for (const file of packed.files) console.log(file);
      console.log(join(outDir, "README.md"));
      break;
    }
    case "doctor":
      await doctor(config);
      break;
    default:
      console.log("usage: nightshift start | status | report | record-exit | chaos-arm [count] | chaos-run | evidence <outDir> <crewCommit> | doctor");
      process.exitCode = command === undefined ? 0 : 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`nightshift: ${(error as Error).message}`);
    process.exit(1);
  });
}
