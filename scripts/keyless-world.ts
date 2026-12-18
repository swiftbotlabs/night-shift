import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/tools/exec.ts";

export const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SEED = join(REPO_ROOT, "fixtures", "patient-seed");

export interface World {
  readonly home: string;
  readonly patient: string;
  readonly remote: string;
  readonly env: Record<string, string>;
}

async function git(bin: string, cwd: string, args: string[]): Promise<string> {
  const result = await run(bin, args, { cwd });
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/**
 * A throwaway world for keyless runs: a bare "remote" holding the seeded patient repo, a working clone for
 * the crew, and the environment that points the crew at them. Nothing leaves the directory.
 */
export async function createWorld(home: string, gitBin = process.env["GIT_BIN"] ?? "/usr/bin/git"): Promise<World> {
  rmSync(home, { recursive: true, force: true });
  const remote = join(home, "remote.git");
  const seedWork = join(home, "seed");
  const patient = join(home, "patient");
  mkdirSync(home, { recursive: true });
  cpSync(SEED, seedWork, { recursive: true });
  const id = ["-c", "user.name=seed", "-c", "user.email=seed@example.invalid"];
  await git(gitBin, home, ["init", "--quiet", "--bare", "-b", "main", remote]);
  await git(gitBin, seedWork, ["init", "--quiet", "-b", "main"]);
  await git(gitBin, seedWork, ["add", "--all"]);
  await git(gitBin, seedWork, [...id, "commit", "--quiet", "-m", "seed: bar-tab ledger workload"]);
  await git(gitBin, seedWork, ["push", "--quiet", remote, "main"]);
  await git(gitBin, home, ["clone", "--quiet", remote, patient]);
  rmSync(seedWork, { recursive: true, force: true });
  const env: Record<string, string> = {
    NIGHTSHIFT_MODE: "keyless",
    NIGHTSHIFT_HOME: home,
    NIGHTSHIFT_PATIENT_DIR: patient,
    GIT_BIN: gitBin,
    NIGHTSHIFT_SHIFT_MINUTES: "1.2",
    NIGHTSHIFT_CYCLE_MINUTES: "0.1",
    NIGHTSHIFT_HEARTBEAT_SECONDS: "2",
    NIGHTSHIFT_POLL_SECONDS: "1",
    NIGHTSHIFT_ANALYSIS_WAIT_SECONDS: "10",
    NIGHTSHIFT_FAKE_TIRION_MS: "2500"
  };
  return { home, patient, remote, env };
}

/** Every `Night-Shift-Step:` trailer on the remote main, oldest first. */
export async function stepTrailers(world: World, gitBin = world.env["GIT_BIN"] ?? "/usr/bin/git"): Promise<string[]> {
  const out = await git(gitBin, world.home, ["--git-dir", world.remote, "log", "main", "--reverse", "--format=%(trailers:key=Night-Shift-Step,valueonly)"]);
  return out.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

export async function mainHistory(world: World, gitBin = world.env["GIT_BIN"] ?? "/usr/bin/git"): Promise<string[]> {
  return (await git(gitBin, world.home, ["--git-dir", world.remote, "log", "main", "--reverse", "--format=%H"])).split("\n");
}
