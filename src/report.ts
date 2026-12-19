import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { LogRecord } from "./log.ts";
import { collectNeedsYou, renderNeedsYou, type NeedsYouDetail } from "./needs-you.ts";
import type { ShiftState } from "./shift.ts";

export interface Headline {
  readonly line: string;
  readonly minutes: number;
  readonly cycles: number;
  readonly crashes: number;
  readonly resumes: number;
  readonly stepsSkippedOnResume: number;
  readonly stepsRedone: number;
  readonly fixed: number;
  /** How many fixes the gate rolled back during the shift. */
  readonly rollbacks: number;
  readonly gateFirst: string;
  readonly gateLast: string;
  readonly gateGreenAt?: string;
}

export interface ReportResult {
  readonly markdownPath: string;
  readonly jsonPath: string;
  readonly headline: Headline;
}

export function readLog(jsonlPath: string): LogRecord[] {
  if (!existsSync(jsonlPath)) return [];
  const records: LogRecord[] = [];
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line) as LogRecord);
    } catch {
      // A line torn by a kill mid-write is skipped; every other line still counts.
    }
  }
  return records;
}

const hm = (minutes: number): string => `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, "0")} m`;
const time = (iso: string): string => `${iso.slice(11, 16)}Z`;

export function headline(state: ShiftState, records: readonly LogRecord[], now: Date): Headline {
  const end = state.finishedAt ?? now.toISOString();
  const minutes = (new Date(end).getTime() - new Date(state.startedAt).getTime()) / 60_000;
  const count = (kind: LogRecord["kind"]) => records.filter((record) => record.kind === kind).length;
  const fixed = Object.values(state.items).filter((item) => item.status === "fixed").length;
  const gateFirst = state.gate[0]?.status ?? "NONE";
  const gateLast = state.gate.at(-1)?.status ?? "NONE";
  const green = state.gate.find((entry, index) => entry.status === "OK" && index > 0);
  const gateText = gateFirst === gateLast ? `gate ${gateLast}` : `gate ${gateFirst} -> ${gateLast}${green ? ` at ${time(green.at)}` : ""}`;
  const crashes = state.crashes;
  const resumes = state.resumes;
  const rollbacks = state.rollbacks ?? 0;
  const rollbackText = rollbacks > 0 ? `, ${rollbacks} fix(es) rolled back by the gate` : "";
  const line = `Worked ${hm(minutes)} unattended, ${state.cyclesDone} cycles, crashed ${crashes}x, resumed ${resumes}x from the saved step, ${fixed} item(s) fixed${rollbackText}, ${gateText}`;
  return {
    line,
    minutes: Math.round(minutes),
    cycles: state.cyclesDone,
    crashes,
    resumes,
    stepsSkippedOnResume: records.filter((record) => record.kind === "SKIP" && record.msg.includes("checkpoint")).length,
    stepsRedone: count("REDO"),
    fixed,
    rollbacks,
    gateFirst,
    gateLast,
    gateGreenAt: green?.at
  };
}

/** The lines worth a morning read: crashes and resumes, real fixes, and gate changes (not the quiet cycles). */
function isNotable(record: LogRecord, index: number, all: readonly LogRecord[]): boolean {
  if (["CRASH", "RESUME", "ROLLBACK", "CHAOS", "PROCESS_EXIT"].includes(record.kind)) return true;
  if (record.kind === "STEP_DONE") return record.step === "fix" && record.msg.includes("commit");
  if (record.kind !== "GATE") return false;
  return record.msg.includes("->") || all.findIndex((other) => other.kind === "GATE") === index;
}

export function renderReport(state: ShiftState, records: readonly LogRecord[], now: Date, projectUrl: string, details?: readonly NeedsYouDetail[]): string {
  const head = headline(state, records, now);
  const timeline = records.filter((record, index, all) => isNotable(record, index, all));
  const items = Object.values(state.items);
  const needsYou = items.filter((item) => item.status === "gave-up" || item.status === "open" || item.status === "needs-review");
  const gateLast = state.gate.at(-1)?.status;
  const gateLine = gateLast !== undefined && gateLast !== "OK" ? `- Quality gate is ${gateLast}: look at ${projectUrl}` : undefined;
  const needsYouLines = details !== undefined
    ? [
        ...renderNeedsYou(details),
        ...(gateLine ? [gateLine] : []),
        ...(details.length === 0 && gateLine === undefined ? ["- Nothing. Every item the crew picked up is fixed and the gate is green."] : [])
      ]
    : needsYou.length === 0 && gateLine === undefined
    ? ["- Nothing. Every item the crew picked up is fixed and the gate is green."]
    : [
        ...needsYou.map((item) =>
          item.status === "needs-review"
            ? `- \`${item.key}\`: Tirion says this is a false positive, needs a person to confirm: ${item.reason ?? "no reason given"}`
            : `- \`${item.key}\`: ${item.status} after ${item.attempts} attempt(s)`
        ),
        ...(gateLine ? [gateLine] : [])
      ];
  const healthSection = renderHealth(state.health);
  const lines = [
    `# Morning report - ${state.shiftId}`,
    "",
    `**${head.line}.**`,
    "",
    `- Shift: ${state.startedAt} -> ${state.finishedAt ?? now.toISOString()}`,
    `- Steps skipped on resume (already done, not redone): ${head.stepsSkippedOnResume}; in-flight steps re-run idempotently: ${head.stepsRedone}`,
    `- SonarQube Cloud: ${projectUrl}`,
    "",
    "## Needs you",
    "",
    ...needsYouLines,
    "",
    ...(healthSection.length > 0 ? [...healthSection, ""] : []),
    "## What happened overnight",
    "",
    ...timeline.map((record) => `- \`${record.at.slice(11, 19)}Z\` **${record.kind}**${record.cycle === undefined ? "" : ` (cycle ${record.cycle})`} ${record.kind === "CHAOS" && record.msg.startsWith("kill not fired: ") ? `not fired: ${record.msg.slice("kill not fired: ".length)}` : record.msg}`),
    "",
    "## Work items",
    "",
    "| Item | Status | Attempts | Commit | Cycle |",
    "|---|---|---|---|---|",
    ...items.map((item) => `| \`${item.key}\` | ${item.status} | ${item.attempts} | ${item.sha ? `\`${item.sha.slice(0, 7)}\`` : "-"} | ${item.cycle ?? "-"} |`),
    "",
    "## Gate history",
    "",
    ...state.gate.map((entry) => `- \`${entry.at.slice(11, 19)}Z\` cycle ${entry.cycle}: **${entry.status}**`),
    "",
    "_Generated by the crew from its own run log (`logs/run-" + state.shiftId + ".jsonl`); nothing in this report was written by hand._",
    ""
  ];
  return lines.join("\n");
}

/** Ratings come from the API as "1.0".."5.0"; the report shows them as letters A..E. */
const RATING_LETTERS: Record<string, string> = { "1": "A", "2": "B", "3": "C", "4": "D", "5": "E" };
const rating = (value: string | undefined): string => (value === undefined ? "-" : RATING_LETTERS[value.split(".")[0]] ?? value);

/**
 * The "Code health" section: what SonarQube Cloud says about the whole repository when the shift started and
 * when it ended. Rows where both sides are missing are left out; when nothing is known at all the section is
 * left out entirely.
 */
function renderHealth(health: ShiftState["health"] | undefined): string[] {
  if (health === undefined) return [];
  const start = health.start ?? {};
  const end = health.end ?? {};
  if (Object.keys(start).length === 0 && Object.keys(end).length === 0) return [];
  const cell = (value: string | undefined, format: (raw: string) => string = (raw) => raw): string => (value === undefined ? "-" : format(value));
  const rows: Array<[string, string, string]> = [
    ["Bugs", cell(start["bugs"]), cell(end["bugs"])],
    ["Vulnerabilities", cell(start["vulnerabilities"]), cell(end["vulnerabilities"])],
    ["Code smells", cell(start["code_smells"]), cell(end["code_smells"])],
    ["Security hotspots", cell(start["security_hotspots"]), cell(end["security_hotspots"])],
    ["Coverage", cell(start["coverage"], (raw) => `${raw}%`), cell(end["coverage"], (raw) => `${raw}%`)],
    ["Reliability", cell(start["reliability_rating"], rating), cell(end["reliability_rating"], rating)],
    ["Security", cell(start["security_rating"], rating), cell(end["security_rating"], rating)],
    ["Maintainability", cell(start["sqale_rating"], rating), cell(end["sqale_rating"], rating)],
    ["Lines of code", cell(start["ncloc"]), cell(end["ncloc"])]
  ];
  const shown = rows.filter(([, from, to]) => from !== "-" || to !== "-");
  if (shown.length === 0) return [];
  return [
    "## Code health (SonarQube Cloud, whole repository)",
    "",
    "| Measure | Start | End |",
    "|---|---|---|",
    ...shown.map(([label, from, to]) => `| ${label} | ${from} | ${to} |`)
  ];
}

export async function writeMorningReport(config: Config, state: ShiftState, jsonlPath: string, now: Date, projectUrl = ""): Promise<ReportResult> {
  const records = readLog(jsonlPath);
  mkdirSync(config.reportsDir, { recursive: true });
  const markdownPath = join(config.reportsDir, `morning-${state.shiftId}.md`);
  const jsonPath = join(config.reportsDir, `morning-${state.shiftId}.json`);
  const head = headline(state, records, now);
  const details = await collectNeedsYou(config, state);
  writeFileSync(markdownPath, renderReport(state, records, now, projectUrl, details));
  writeFileSync(jsonPath, `${JSON.stringify({ shiftId: state.shiftId, headline: head, items: state.items, gate: state.gate }, null, 2)}\n`);
  return { markdownPath, jsonPath, headline: head };
}
