import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { paths } from "./paths.ts";
import type { ShiftState } from "./shift.ts";
import { readJson } from "./store.ts";
import { run } from "./tools/exec.ts";

export interface PackedEvidence {
  /** Relative paths (POSIX separators) of every file copied into outDir, README.md excluded. */
  readonly files: string[];
  readonly readme: string;
}

/**
 * Pack a finished shift's evidence into one directory, unedited: the run log, the morning report, the chaos
 * plan, this shift's Tirion session files and the patient's git log, plus a README with a SHA-256 of each file.
 * Nothing here changes a byte of what it copies; the hashes are what let a reader check later that nothing did.
 */
export async function packEvidence(config: Config, outDir: string, crewCommit: string): Promise<PackedEvidence> {
  const p = paths(config);
  const shift = readJson<ShiftState>(p.shift);
  if (!shift) throw new Error("no shift to pack");
  if (shift.status !== "finished") throw new Error(`shift ${shift.shiftId} is not finished`);
  const shiftId = shift.shiftId;
  mkdirSync(outDir, { recursive: true });

  const copied: Array<{ rel: string; what: string }> = [];
  const copy = (from: string, rel: string, what: string): void => {
    if (!existsSync(from)) return;
    mkdirSync(join(outDir, rel, ".."), { recursive: true });
    copyFileSync(from, join(outDir, rel));
    copied.push({ rel, what });
  };

  const logBase = p.logBase(shiftId);
  copy(`${logBase}.log`, `${shiftId}.log`, "the crew's human-readable run log");
  copy(`${logBase}.jsonl`, `${shiftId}.jsonl`, "the crew's machine-readable run log, one JSON record per line");
  copy(join(config.reportsDir, `morning-${shiftId}.md`), `morning-${shiftId}.md`, "the morning report for a person to read");
  copy(join(config.reportsDir, `morning-${shiftId}.json`), `morning-${shiftId}.json`, "the morning report as JSON");
  copy(p.chaos, "chaos.json", "the chaos plan the pull-the-plug test armed, if any");

  const tirionDir = join(config.evidenceDir, "tirion");
  if (existsSync(tirionDir)) {
    for (const name of readdirSync(tirionDir).sort()) {
      if (!name.startsWith(shiftId)) continue;
      copy(join(tirionDir, name), `tirion/${name}`, "a Tirion session file from this shift");
    }
  }

  const gitLog = await patientGitLog(config);
  writeFileSync(join(outDir, "patient-git-log.txt"), gitLog);
  copied.push({ rel: "patient-git-log.txt", what: "the patient's git log with the crew's step and item trailers" });

  copied.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const hashes = copied.map((entry) => `${createHash("sha256").update(readFileSync(join(outDir, entry.rel))).digest("hex")}  ./${entry.rel}`);
  const readme = renderReadme(shift, crewCommit, copied, hashes, gitLog);
  writeFileSync(join(outDir, "README.md"), readme);
  return { files: copied.map((entry) => entry.rel), readme };
}

/** The patient's git log with the crew's trailers, or the error that stopped it: packing never fails on this. */
async function patientGitLog(config: Config): Promise<string> {
  const ref = `${config.remote}/${config.patientBranch}`;
  try {
    const result = await run(config.bins.git, ["log", "--format=%H %ad %s%n%(trailers:key=Night-Shift-Step,key=Night-Shift-Item)", "--date=iso-strict", ref], { cwd: config.patientDir, timeoutMs: 120_000 });
    if (result.code !== 0) return `git log ${ref} failed (exit ${result.code ?? result.signal}): ${result.stderr.trim()}`;
    return result.stdout;
  } catch (error) {
    return `git log ${ref} failed: ${(error as Error).message}`;
  }
}

function renderReadme(shift: ShiftState, crewCommit: string, copied: ReadonlyArray<{ rel: string; what: string }>, hashes: readonly string[], gitLog: string): string {
  const lines = [
    `# Shift ${shift.shiftId}`,
    "",
    `Copied unedited from the run directory after the shift ended by \`nightshift evidence\`. Crew code that ran: commit \`${crewCommit}\`.`,
    "",
    `- Started: ${shift.startedAt}`,
    `- Finished: ${shift.finishedAt ?? "unknown"}`,
    "",
    "## Files",
    "",
    "| File | What |",
    "| --- | --- |"
  ];
  for (const entry of copied) lines.push(`| ${entry.rel} | ${entry.what} |`);
  lines.push("", "## SHA-256 of each file", "", "```text");
  lines.push(...hashes);
  lines.push("```");
  if (gitLog.startsWith("git log ") && gitLog.includes("failed")) lines.push("", "Note: the patient git log could not be read; patient-git-log.txt holds the error instead.");
  lines.push("");
  return lines.join("\n");
}
