import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { ShiftState } from "./shift.ts";
import type { ItemRecord } from "./steps.ts";
import type { PlanOutput, ScanOutput, FixOutput, VerifyOutput } from "./steps.ts";
import { paths } from "./paths.ts";
import { readJson } from "./store.ts";
import { run } from "./tools/exec.ts";
import { falsePositiveReason, finalText } from "./tools/tirion.ts";

/** What a person needs to check one item the crew left behind, gathered from the saved step outputs and the patient repo. */
export interface NeedsYouDetail {
  readonly key: string;
  readonly status: ItemRecord["status"];
  readonly attempts: number;
  readonly cycle?: number;
  readonly rule?: string;
  readonly file?: string;
  /** Where the item came from: "sonar-issue", "sonar-hotspot", "coverage" or "test". */
  readonly source?: string;
  readonly line?: number;
  readonly message?: string;
  readonly type?: string;
  readonly severity?: string;
  /** The commit the scan ran on. */
  readonly scannedSha?: string;
  /** The text of the flagged line at the scanned commit. */
  readonly flaggedLine?: string;
  readonly link?: { readonly url: string; readonly rev: string; readonly line: number };
  /** Set when the flagged line could not be found at the revision the link would point to. */
  readonly notFoundAt?: string;
  readonly reason?: string;
  /** Name of the last session file of the cycle's fix step. */
  readonly session?: string;
  readonly lastAttempt?: string;
}

const cycleIdOf = (shiftId: string, cycle: number): string => `${shiftId}-c${String(cycle).padStart(2, "0")}`;

/** The text of `file` at `rev` in the patient repo, or undefined when git fails or the file does not exist there. */
async function showFile(config: Config, rev: string, file: string): Promise<string[] | undefined> {
  const result = await run(config.bins.git, ["show", `${rev}:${file}`], { cwd: config.patientDir });
  if (result.code !== 0) return undefined;
  return result.stdout.split("\n");
}

/**
 * Where the flagged line is at `rev`: the same number when the text there matches, else the only line at `rev`
 * with the same trimmed text; undefined when there is none or several.
 */
function findLine(lines: readonly string[], flagged: string, line: number): number | undefined {
  const at = lines[line - 1];
  if (at !== undefined && at.trim() === flagged.trim()) return line;
  const matches: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? "").trim() === flagged.trim()) matches.push(i + 1);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** The name of the last session file of the cycle's fix step, or undefined when there is none. */
function lastSessionFile(config: Config, cycleId: string): string | undefined {
  const dir = join(config.evidenceDir, "tirion");
  if (!existsSync(dir)) return undefined;
  let best: { name: string; attempt: number } | undefined;
  for (const name of readdirSync(dir)) {
    const match = /^([A-Za-z0-9._-]+)_fix(?:\.attempt-(\d+))?\.jsonl$/.exec(name);
    if (match === null || match[1] !== cycleId) continue;
    const attempt = match[2] === undefined ? 1 : Number(match[2]);
    if (best === undefined || attempt > best.attempt) best = { name, attempt };
  }
  return best?.name;
}

/** One detail per item the crew left for a person (needs-review, open or gave-up), in the order of state.items. */
export async function collectNeedsYou(config: Config, state: ShiftState): Promise<NeedsYouDetail[]> {
  const details: NeedsYouDetail[] = [];
  for (const item of Object.values(state.items)) {
    if (item.status !== "needs-review" && item.status !== "open" && item.status !== "gave-up") continue;
    const cycleId = item.cycle === undefined ? undefined : cycleIdOf(state.shiftId, item.cycle);
    const plan = cycleId === undefined ? undefined : readJson<PlanOutput>(paths(config).stepOutput(cycleId, "plan"));
    const scan = cycleId === undefined ? undefined : readJson<ScanOutput>(paths(config).stepOutput(cycleId, "scan"));
    const work = plan?.item;
    const scannedSha = scan?.headSha;
    const file = work?.file ?? item.file;
    const line = work?.line;

    let flaggedLine: string | undefined;
    if (scannedSha !== undefined && file !== undefined && line !== undefined) {
      const lines = await showFile(config, scannedSha, file);
      const text = lines?.[line - 1];
      if (text !== undefined && text.trim() !== "") flaggedLine = text;
    }

    let link: NeedsYouDetail["link"];
    let notFoundAt: string | undefined;
    if (config.codeUrl !== undefined && scannedSha !== undefined && file !== undefined && line !== undefined) {
      const rev = config.codeRev ?? scannedSha;
      const lines = await showFile(config, rev, file);
      const at = lines === undefined ? undefined : findLine(lines, flaggedLine ?? "", line);
      if (at === undefined) {
        notFoundAt = rev;
      } else {
        link = { url: config.codeUrl.replaceAll("{rev}", rev).replaceAll("{file}", file).replaceAll("{line}", String(at)), rev, line: at };
      }
    }

    const detail: NeedsYouDetail = { key: item.key, status: item.status, attempts: item.attempts, cycle: item.cycle };
    if (work != null) {
      Object.assign(detail, {
        rule: work.rule,
        file: work.file,
        source: work.source,
        line: work.line,
        message: work.message,
        type: work.type,
        severity: work.severity
      });
    } else if (file !== undefined) {
      Object.assign(detail, { rule: item.rule, file });
    }
    if (scannedSha !== undefined) Object.assign(detail, { scannedSha });
    if (flaggedLine !== undefined) Object.assign(detail, { flaggedLine });
    if (link !== undefined) Object.assign(detail, { link });
    if (notFoundAt !== undefined) Object.assign(detail, { notFoundAt });

    if (item.status === "needs-review") {
      const session = cycleId === undefined ? undefined : lastSessionFile(config, cycleId);
      if (session !== undefined) {
        Object.assign(detail, { session });
        const reason = falsePositiveReason(finalText(readFileSync(join(config.evidenceDir, "tirion", session), "utf8"))) ?? item.reason;
        if (reason !== undefined) Object.assign(detail, { reason });
      } else if (item.reason !== undefined) {
        Object.assign(detail, { reason: item.reason });
      }
    } else {
      const fix = cycleId === undefined ? undefined : readJson<FixOutput>(paths(config).stepOutput(cycleId, "fix"));
      const verify = cycleId === undefined ? undefined : readJson<VerifyOutput>(paths(config).stepOutput(cycleId, "verify"));
      const parts = [fix?.summary, verify?.summary].filter((part): part is string => part !== undefined && part !== "");
      if (parts.length > 0) Object.assign(detail, { lastAttempt: parts.join("; ") });
    }
    details.push(detail);
  }
  return details;
}

const short = (sha: string): string => sha.slice(0, 7);

/** Collapse every run of whitespace (newlines included) into one space and trim, so free text stays on one Markdown line. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A CommonMark code span for `text`: a fence of backticks one longer than the longest run inside, with a space inside the fence when the text starts or ends with a backtick. */
function codeSpan(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** The test name from a failing-test message `test "<name>" fails`, or the whole message when it does not have that shape. */
function testNameOf(message: string): string {
  const match = /^test "([\s\S]*)" fails$/.exec(message);
  return match === null ? message : match[1];
}

/** Markdown lines for the report's "Needs you" section: one numbered block per detail. */
export function renderNeedsYou(details: readonly NeedsYouDetail[]): string[] {
  const lines: string[] = [];
  details.forEach((detail, index) => {
    const isTest = detail.source === "test";
    const where = isTest || detail.file === undefined ? "" : ` in \`${detail.file}${detail.line === undefined ? "" : `:${detail.line}`}\``;
    const verdict = detail.status === "needs-review"
      ? "Tirion says false positive"
      : detail.status === "gave-up" ? `gave up after ${detail.attempts} attempt(s)` : `open after ${detail.attempts} attempt(s)`;
    lines.push(`### ${index + 1}. \`${detail.rule ?? detail.key}\`${where}: ${verdict}`);

    const tail: string[] = [];
    if (detail.cycle !== undefined) tail.push(`cycle ${detail.cycle}`);
    if (detail.scannedSha !== undefined) tail.push(`${isTest ? "tests run on" : "scanned on"} \`${short(detail.scannedSha)}\``);
    const paren = tail.length > 0 ? `(${tail.join(", ")})` : "";
    if (isTest) {
      const parts: string[] = [];
      if (detail.message !== undefined) parts.push(`"${oneLine(testNameOf(detail.message))}"`);
      if (paren !== "") parts.push(paren);
      const head = parts.join(" ");
      lines.push(head === "" ? "- Failing test:" : `- Failing test: ${head}`);
    } else {
      const sonar: string[] = [];
      if (detail.type !== undefined && detail.severity !== undefined) sonar.push(`${detail.type}, ${detail.severity}`);
      if (detail.message !== undefined) sonar.push(`"${oneLine(detail.message)}"`);
      const head = sonar.join(", ");
      const sonarParts = [head, paren].filter((part) => part !== "").join(" ");
      if (sonarParts !== "") lines.push(`- SonarQube: ${sonarParts}`);
    }

    if (detail.link !== undefined) {
      lines.push(`- Code: [${detail.file} line ${detail.link.line} at ${short(detail.link.rev)}](${detail.link.url})`);
    } else if (detail.file !== undefined && detail.line !== undefined && detail.scannedSha !== undefined) {
      lines.push(`- Code: \`${detail.file}:${detail.line}\` at \`${short(detail.scannedSha)}\`${detail.notFoundAt === undefined ? "" : ` (not found at ${short(detail.notFoundAt)})`}`);
    }

    if (detail.flaggedLine !== undefined) lines.push(`- The flagged line: ${codeSpan(detail.flaggedLine.trim())}`);

    if (detail.status === "needs-review") {
      if (detail.reason !== undefined) lines.push(`- Tirion's reason: ${oneLine(detail.reason)}`);
      if (detail.session !== undefined) lines.push(`- Tirion's session: \`tirion/${detail.session}\``);
    } else if (detail.lastAttempt !== undefined) {
      lines.push(`- Last attempt: ${oneLine(detail.lastAttempt)}`);
    }
    lines.push("");
  });
  return lines;
}
