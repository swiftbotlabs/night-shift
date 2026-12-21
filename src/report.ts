import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { LogRecord } from "./log.ts";
import type { ShiftState } from "./shift.ts";
import { collectNeedsYou, renderNeedsYou, type NeedsYouDetail } from "./needs-you.ts";

/** The one-paragraph summary of a shift, as it goes at the top of the morning report. */
export interface Headline {
  readonly line: string;
  readonly minutes: number;
  readonly cycles: number;
  readonly crashes: number;
  readonly resumes: number;
  readonly stepsSkippedOnResume: number;
  readonly stepsRedone: number;
  readonly fixed: number;
  readonly rollbacks: number;
  readonly gateFirst: string;
  readonly gateLast: string;
  readonly gateGreenAt?: string;
}

/** Where the morning report landed on disk. */
export interface ReportResult {
  readonly markdownPath: string;
  readonly jsonPath: string;
  readonly headline: Headline;
}

/** Read the run log: [] when missing, one record per non-blank line, torn lines skipped. */
export function readLog(jsonlPath: string): LogRecord[] {
  if (!existsSync(jsonlPath)) return [];
  const records: LogRecord[] = [];
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line) as LogRecord);
    } catch {
      // Torn by a kill mid-write: skip it, the rest still count.
    }
  }
  return records;
}

/** Minutes as "N h MM m". */
function hm(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = String(Math.round(minutes % 60)).padStart(2, "0");
  return `${hours} h ${mins} m`;
}

/** An ISO timestamp as its clock time, e.g. "03:14Z". */
function time(iso: string): string {
  return `${iso.slice(11, 16)}Z`;
}

/** The headline of the morning report: what the crew did while nobody watched. */
export function headline(state: ShiftState, records: readonly LogRecord[], now: Date): Headline {
  const end = state.finishedAt ?? now.toISOString();
  const minutes = (Date.parse(end) - Date.parse(state.startedAt)) / 60000;
  const fixed = Object.values(state.items).filter((item) => item.status === "fixed").length;
  const gateFirst = state.gate[0]?.status ?? "NONE";
  const gateLast = state.gate[state.gate.length - 1]?.status ?? "NONE";
  const green = state.gate.find((entry, index) => index > 0 && entry.status === "OK");
  const gateText =
    gateFirst === gateLast
      ? `gate ${gateLast}`
      : `gate ${gateFirst} -> ${gateLast}${green ? ` at ${time(green.at)}` : ""}`;
  const rollbacks = state.rollbacks ?? 0;
  const rollbackText = rollbacks > 0 ? `, ${rollbacks} fix(es) rolled back by the gate` : "";
  const line =
    `Worked ${hm(minutes)} unattended, ${state.cyclesDone} cycles, crashed ${state.crashes}x, ` +
    `resumed ${state.resumes}x from the saved step, ${fixed} item(s) fixed${rollbackText}, ${gateText}`;
  return {
    line,
    minutes: Math.round(minutes),
    cycles: state.cyclesDone,
    crashes: state.crashes,
    resumes: state.resumes,
    stepsSkippedOnResume: records.filter((r) => r.kind === "SKIP" && r.msg.includes("checkpoint")).length,
    stepsRedone: records.filter((r) => r.kind === "REDO").length,
    fixed,
    rollbacks,
    gateFirst,
    gateLast,
    gateGreenAt: green?.at
  };
}

/** Is this record worth a line in "What happened overnight"? firstGate is the first GATE record of the log, if any. */
function isNotable(record: LogRecord, firstGate: LogRecord | undefined): boolean {
  switch (record.kind) {
    case "CRASH":
    case "RESUME":
    case "ROLLBACK":
    case "CHAOS":
    case "PROCESS_EXIT":
      return true;
    case "STEP_DONE":
      return record.step === "fix" && record.msg.includes("commit");
    case "GATE":
      return record.msg.includes("->") || record === firstGate;
    default:
      return false;
  }
}

/** The "Code health" table rows, or [] when there is nothing to show. */
function healthRows(state: ShiftState): Array<[string, string, string]> {
  const health = state.health;
  if (!health) return [];
  const start = health.start ?? {};
  const end = health.end ?? {};
  if (Object.keys(start).length === 0 && Object.keys(end).length === 0) return [];
  const rating = (value: string | undefined): string => {
    if (value === undefined) return "-";
    const letter = "ABCDE"[Number(value.split(".")[0]) - 1];
    return letter ?? value;
  };
  const rows: Array<[string, string, string]> = [];
  const add = (label: string, metric: string, format: (v: string) => string = (v) => v): void => {
    const from = start[metric];
    const to = end[metric];
    const startText = from === undefined ? "-" : format(from);
    const endText = to === undefined ? "-" : format(to);
    if (startText === "-" && endText === "-") return;
    rows.push([label, startText, endText]);
  };
  add("Bugs", "bugs");
  add("Vulnerabilities", "vulnerabilities");
  add("Code smells", "code_smells");
  add("Security hotspots", "security_hotspots");
  add("Coverage", "coverage", (v) => `${v}%`);
  add("Reliability", "reliability_rating", rating);
  add("Security", "security_rating", rating);
  add("Maintainability", "sqale_rating", rating);
  add("Lines of code", "ncloc");
  return rows;
}

/** Render the morning report as markdown. */
export function renderReport(
  state: ShiftState,
  records: readonly LogRecord[],
  now: Date,
  projectUrl: string,
  details?: readonly NeedsYouDetail[]
): string {
  const head = headline(state, records, now);
  const lines: string[] = [];

  // 1. Header and "Needs you".
  lines.push(
    `# Morning report - ${state.shiftId}`,
    "",
    `**${head.line}.**`,
    "",
    `- Shift: ${state.startedAt} -> ${state.finishedAt ?? now.toISOString()}`,
    `- Steps skipped on resume (already done, not redone): ${head.stepsSkippedOnResume}; in-flight steps re-run idempotently: ${head.stepsRedone}`,
    `- SonarQube Cloud: ${projectUrl}`,
    "",
    "## Needs you",
    ""
  );
  const gateLine =
    head.gateLast !== "NONE" && head.gateLast !== "OK" ? `- Quality gate is ${head.gateLast}: look at ${projectUrl}` : undefined;
  const nothing = "- Nothing. Every item the crew picked up is fixed and the gate is green.";
  if (details) {
    const detailLines = renderNeedsYou(details);
    lines.push(...detailLines);
    if (gateLine) lines.push(gateLine);
    if (detailLines.length === 0 && !gateLine) lines.push(nothing);
  } else {
    const open = Object.values(state.items).filter(
      (item) => item.status === "gave-up" || item.status === "open" || item.status === "needs-review"
    );
    if (open.length === 0 && !gateLine) {
      lines.push(nothing);
    } else {
      for (const item of open) {
        if (item.status === "needs-review") {
          lines.push(`- \`${item.key}\`: Tirion says this is a false positive, needs a person to confirm: ${item.reason ?? "no reason given"}`);
        } else {
          lines.push(`- \`${item.key}\`: ${item.status} after ${item.attempts} attempt(s)`);
        }
      }
      if (gateLine) lines.push(gateLine);
    }
  }
  lines.push("");

  // 2. Code health, only when it has rows.
  const rows = healthRows(state);
  if (rows.length > 0) {
    lines.push(
      "## Code health (SonarQube Cloud, whole repository)",
      "",
      "| Measure | Start | End |",
      "|---|---|---|"
    );
    for (const [label, startText, endText] of rows) lines.push(`| ${label} | ${startText} | ${endText} |`);
    lines.push("");
  }

  // 3. What happened overnight.
  lines.push("## What happened overnight", "");
  const firstGate = records.find((r) => r.kind === "GATE");
  for (const record of records.filter((r) => isNotable(r, firstGate))) {
    const cycle = record.cycle !== undefined ? ` (cycle ${record.cycle})` : "";
    let msg = record.msg;
    if (record.kind === "CHAOS" && msg.startsWith("kill not fired: ")) msg = `not fired: ${msg.slice("kill not fired: ".length)}`;
    lines.push(`- \`${record.at.slice(11, 19)}Z\` **${record.kind}**${cycle} ${msg}`);
  }
  lines.push("");

  // 4. Work items.
  lines.push("## Work items", "", "| Item | Status | Attempts | Commit | Cycle |", "|---|---|---|---|---|");
  for (const item of Object.values(state.items)) {
    const sha = item.sha ? `\`${item.sha.slice(0, 7)}\`` : "-";
    lines.push(`| \`${item.key}\` | ${item.status} | ${item.attempts} | ${sha} | ${item.cycle ?? "-"} |`);
  }
  lines.push("");

  // 5. Gate history.
  lines.push("## Gate history", "");
  for (const entry of state.gate) lines.push(`- \`${entry.at.slice(11, 19)}Z\` cycle ${entry.cycle}: **${entry.status}**`);
  lines.push("");

  // 6. Footer.
  lines.push(
    "_Generated by the crew from its own run log (`logs/run-<shiftId>.jsonl`); nothing in this report was written by hand._",
    ""
  );

  return lines.join("\n");
}

/** Write the morning report (markdown + json) into the reports directory. */
export async function writeMorningReport(
  config: Config,
  state: ShiftState,
  jsonlPath: string,
  now: Date,
  projectUrl = ""
): Promise<ReportResult> {
  const records = readLog(jsonlPath);
  const reportsDir = config.reportsDir;
  mkdirSync(reportsDir, { recursive: true });
  const markdownPath = join(reportsDir, `morning-${state.shiftId}.md`);
  const jsonPath = join(reportsDir, `morning-${state.shiftId}.json`);
  const details = await collectNeedsYou(config, state);
  writeFileSync(markdownPath, renderReport(state, records, now, projectUrl, details));
  const head = headline(state, records, now);
  writeFileSync(
    jsonPath,
    JSON.stringify({ shiftId: state.shiftId, headline: head, items: state.items, gate: state.gate }, null, 2) + "\n"
  );
  return { markdownPath, jsonPath, headline: head };
}
