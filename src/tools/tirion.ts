import { mkdirSync, writeFileSync } from "node:fs";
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
    // Keep every attempt: attempt 1 keeps its original name, later attempts get `.attempt-<n>` before `.jsonl`.
    const evidence = attempts === 1 ? `${evidenceBase}.jsonl` : `${evidenceBase}.attempt-${attempts}.jsonl`;
    const result = await run(bin, args, { cwd, timeoutMs: (options.timeoutSeconds + 60) * 1000 });
    writeFileSync(evidence, result.stdout);
    writeFileSync(`${evidence}.stderr.log`, result.stderr);
    if (isProviderLost(result.code, result.stderr) && attempts <= options.retries) {
      await sleep(options.retryBaseSeconds * 1000 * 2 ** (attempts - 1));
      continue;
    }
    const ok = result.code === 0 && !result.timedOut;
    const incomplete = !ok && result.code === 1 && !result.timedOut && /"status":"incomplete"/.test(result.stdout);
    const summary = ok ? lastAnswer(result.stdout) : `exit ${result.code ?? result.signal}${result.timedOut ? " (timeout)" : ""}${incomplete ? " (incomplete)" : ""}: ${tail(result.stderr, 3)}`;
    return { ok, exitCode: result.code, attempts, summary, evidence, incomplete, falsePositive: falsePositiveReason(finalText(result.stdout)) };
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

/** The reason on the last line of `text` that starts with "FALSE POSITIVE:", trimmed and cut to 300 characters; undefined when there is none or the reason is empty. */
export function falsePositiveReason(text: string): string | undefined {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (!line.startsWith(FALSE_POSITIVE_PREFIX)) continue;
    const reason = line.slice(FALSE_POSITIVE_PREFIX.length).trim().slice(0, 300);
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
