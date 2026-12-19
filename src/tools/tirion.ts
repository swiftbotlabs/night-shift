import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PermissionMode } from "../config.ts";
import { run, tail } from "./exec.ts";
import type { WorkItem } from "./sonar.ts";

/** Tirion exit code for a lost provider connection: the docs say it is safe to retry. */
export const EXIT_PROVIDER_LOST = 75;

/** True when the provider connection was lost and the run is safe to retry: exit 75, or exit 1 with a stalled provider stream on stderr. */
export function isProviderLost(code: number | null, stderr: string): boolean {
  return code === EXIT_PROVIDER_LOST || (code === 1 && stderr.includes("provider stream failed"));
}

export interface TirionOptions {
  readonly command: readonly string[];
  readonly timeoutSeconds: number;
  readonly retries: number;
  readonly retryBaseSeconds: number;
  readonly evidenceDir: string;
  /** fail-on-ask (default) cancels the session when Tirion needs approval; auto-approve-ask lets it through. */
  readonly permissionMode?: PermissionMode;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface TirionOutcome {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly attempts: number;
  readonly summary: string;
  readonly evidence: string;
  /** Tirion ran to its end but reported the task incomplete (exit 1); its edits are left for the Verifier to judge. */
  readonly incomplete: boolean;
  /** The reason Tirion gave when it ended its answer with "FALSE POSITIVE: <reason>"; undefined otherwise. */
  readonly falsePositive?: string;
}

export interface PromptContext {
  /** Tests that already failed on main before this fix; they are other work items, not this one. */
  readonly knownFailures?: readonly string[];
  /** How to run the tests in the patient repo. */
  readonly testCommand?: string;
  /** Where the patient's tests live; coverage items ask Tirion to add tests there. */
  readonly testDir?: string;
  /** How the patient's tests are written; coverage items tell Tirion to test in that style. */
  readonly testStyle?: string;
  /** What happened to the previous attempt at this item (for example a rolled-back fix); only set when there was one. */
  readonly previousAttempt?: string;
}

export function fixPrompt(item: WorkItem, context: PromptContext = {}): string {
  const where = item.line === undefined ? item.file : `${item.file}:${item.line}`;
  const testDir = context.testDir ?? "test/";
  const testStyle = context.testStyle ?? "node:test and node:assert";
  const what =
    item.source === "test"
      ? `Make the failing test pass by fixing the code, not the test: ${item.message}`
      : item.source === "coverage"
        ? `Add tests under ${testDir} that cover ${item.file}: ${item.message}. Test real behaviour with ${testStyle}; do not change ${item.file} itself; if a test shows a real bug, keep the test and fix the bug in the smallest way.`
        : `Fix SonarQube ${item.type} ${item.rule} at ${where}: ${item.message}`;
  const others = (context.knownFailures ?? []).filter((name) => item.source !== "test" || `test:${name}` !== item.key);
  const inTestFile = item.source !== "coverage" && item.source !== "test" && item.file.startsWith(testDir);
  const scope =
    item.source === "coverage"
      ? `you may add files under ${testDir}`
      : inTestFile
        ? `the fix belongs in ${item.file} itself; keep every existing test case and its assertions`
        : `do not touch files under ${testDir} unless the item is a test`;
  const isSonar = item.source === "sonar-issue" || item.source === "sonar-hotspot";
  return [
    what,
    "Rules: keep behaviour the same unless the issue is a bug; change only what the fix needs; add no new failing test;",
    `do not add new SonarQube issues; ${scope}; do not ask questions.`,
    ...(isSonar
      ? ["If you are certain this finding is a false positive (the code is correct as it is), change nothing and end your answer with one line: FALSE POSITIVE: <the reason in one sentence>"]
      : []),
    ...(context.testCommand ? [`Run the tests with: ${context.testCommand}`] : []),
    ...(others.length > 0 ? [`These tests already fail on main and are separate work items, so leave them failing: ${others.join("; ")}`] : []),
    ...(context.previousAttempt ? [`A previous attempt at this item was rolled back: ${context.previousAttempt}. Make a fix that does not add a new SonarQube issue.`] : [])
  ].join("\n");
}

/**
 * Run Tirion headless on one work item. It never waits for a human (`fail-on-ask` by default; a crew that runs
 * inside a sandbox can set `auto-approve-ask` so a tool call needing approval is approved instead of cancelling
 * the session), its JSONL session is kept as evidence, and a lost provider connection (exit 75, or a stalled
 * provider stream reported on stderr) is retried with backoff.
 */
export async function runTirion(item: WorkItem, cwd: string, stepKey: string, options: TirionOptions, context: PromptContext = {}): Promise<TirionOutcome> {
  const [bin, ...fixedArgs] = options.command;
  if (bin === undefined) throw new Error("TIRION_BIN is empty");
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const evidenceBase = join(options.evidenceDir, "tirion", stepKey.replaceAll("/", "_"));
  mkdirSync(join(options.evidenceDir, "tirion"), { recursive: true });
  const args = [
    ...fixedArgs,
    "--prompt",
    fixPrompt(item, context),
    "--cd",
    cwd,
    "--timeout",
    String(options.timeoutSeconds),
    "--format",
    "jsonl",
    "--prompt-permission-mode",
    options.permissionMode ?? "fail-on-ask"
  ];
  let attempts = 0;
  for (;;) {
    attempts += 1;
    // Every session gets its own file, numbered: the first keeps the original name, later ones get
    // `.attempt-<n>` before `.jsonl`. The number is the lowest whose files do not exist yet, so a retry inside
    // this call and a new call for the same step after a restart never touch a cut session's files.
    const evidence = openSessionFiles(evidenceBase, attempts);
    // Tirion streams straight into its own files: a kill of the crew leaves the partial session on disk.
    const result = await run(bin, args, { cwd, timeoutMs: (options.timeoutSeconds + 60) * 1000, stdoutFd: evidence.stdoutFd, stderrFd: evidence.stderrFd });
    // Read the session back now that the child has ended and its descriptors are closed.
    const stdout = readFileSync(evidence.jsonl, "utf8");
    const stderr = readFileSync(evidence.stderrLog, "utf8");
    if (isProviderLost(result.code, stderr) && attempts <= options.retries) {
      await sleep(options.retryBaseSeconds * 1000 * 2 ** (attempts - 1));
      continue;
    }
    const ok = result.code === 0 && !result.timedOut;
    const incomplete = !ok && result.code === 1 && !result.timedOut && /"status":"incomplete"/.test(stdout);
    const summary = ok ? lastAnswer(stdout) : `exit ${result.code ?? result.signal}${result.timedOut ? " (timeout)" : ""}${incomplete ? " (incomplete)" : ""}: ${tail(stderr, 3)}`;
    return { ok, exitCode: result.code, attempts, summary, evidence: evidence.jsonl, incomplete, falsePositive: falsePositiveReason(finalText(stdout)) };
  }
}

/**
 * Open the session's two files with the exclusive-create flag ("wx", never overwrite) and hand back their
 * descriptors. `attempt` is the session's number within this call; the number actually used is the lowest one
 * whose `.jsonl` and `.jsonl.stderr.log` do not exist yet, so a file left by a killed session is never touched.
 */
function openSessionFiles(evidenceBase: string, attempt: number): { jsonl: string; stderrLog: string; stdoutFd: number; stderrFd: number } {
  for (let n = attempt; ; n += 1) {
    const jsonl = n === 1 ? `${evidenceBase}.jsonl` : `${evidenceBase}.attempt-${n}.jsonl`;
    const stderrLog = `${jsonl}.stderr.log`;
    if (existsSync(jsonl) || existsSync(stderrLog)) continue;
    let stdoutFd: number | undefined;
    let stderrFd: number | undefined;
    try {
      stdoutFd = openSync(jsonl, "wx");
      stderrFd = openSync(stderrLog, "wx");
    } catch (error) {
      // Another process claimed the name between the check and the open: move on to the next number.
      if (stdoutFd !== undefined) closeSync(stdoutFd);
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      continue;
    }
    return { jsonl, stderrLog, stdoutFd, stderrFd };
  }
}

/** The text Tirion streamed after its last tool call: the answer it gives the crew. Lines that are not JSON are skipped. */
export function finalText(jsonl: string): string {
  let text = "";
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof event !== "object" || event === null) continue;
    const record = event as Record<string, unknown>;
    if (record["type"] === "tool_call_completed") {
      text = "";
    } else if (record["type"] === "text_delta" && typeof record["data"] === "string") {
      text += record["data"];
    }
  }
  return text;
}

const FALSE_POSITIVE_PREFIX = "FALSE POSITIVE:";

/** The reason on the last line of `text` that starts with "FALSE POSITIVE:", trimmed and cut to 2000 characters; undefined when there is none or the reason is empty. */
export function falsePositiveReason(text: string): string | undefined {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (!line.startsWith(FALSE_POSITIVE_PREFIX)) continue;
    const reason = line.slice(FALSE_POSITIVE_PREFIX.length).trim().slice(0, 2000);
    return reason === "" ? undefined : reason;
  }
  return undefined;
}

/** The last text line of a JSONL session, trimmed for the log. */
function lastAnswer(jsonl: string): string {
  const lines = jsonl.trim().split("\n").filter((line) => line !== "");
  for (const line of lines.reverse()) {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      const text = event["text"] ?? event["answer"] ?? event["message"];
      if (typeof text === "string" && text !== "") return text.slice(0, 200);
    } catch {
      return line.slice(0, 200);
    }
  }
  return "done";
}
