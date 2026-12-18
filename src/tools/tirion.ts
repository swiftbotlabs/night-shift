import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, tail } from "./exec.ts";
import type { WorkItem } from "./sonar.ts";

/** Tirion exit code for a lost provider connection: the docs say it is safe to retry. */
export const EXIT_PROVIDER_LOST = 75;

export interface TirionOptions {
  readonly command: readonly string[];
  readonly timeoutSeconds: number;
  readonly retries: number;
  readonly retryBaseSeconds: number;
  readonly evidenceDir: string;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface TirionOutcome {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly attempts: number;
  readonly summary: string;
  readonly evidence: string;
}

export function fixPrompt(item: WorkItem): string {
  const where = item.line === undefined ? item.file : `${item.file}:${item.line}`;
  const what = item.source === "test" ? `Make the failing test pass by fixing the code, not the test: ${item.message}` : `Fix SonarQube ${item.type} ${item.rule} at ${where}: ${item.message}`;
  return [
    what,
    "Rules: keep behaviour the same unless the issue is a bug; change only what the fix needs; keep the tests green;",
    "do not add new SonarQube issues; do not touch files under test/ unless the item is a test; do not ask questions."
  ].join("\n");
}

/**
 * Run Tirion headless on one work item. It never waits for a human (`fail-on-ask`), its JSONL session is kept
 * as evidence, and a lost provider connection (exit 75) is retried with backoff.
 */
export async function runTirion(item: WorkItem, cwd: string, stepKey: string, options: TirionOptions): Promise<TirionOutcome> {
  const [bin, ...fixedArgs] = options.command;
  if (bin === undefined) throw new Error("TIRION_BIN is empty");
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const evidence = join(options.evidenceDir, "tirion", `${stepKey.replaceAll("/", "_")}.jsonl`);
  mkdirSync(join(options.evidenceDir, "tirion"), { recursive: true });
  const args = [
    ...fixedArgs,
    "--prompt",
    fixPrompt(item),
    "--cd",
    cwd,
    "--timeout",
    String(options.timeoutSeconds),
    "--format",
    "jsonl",
    "--prompt-permission-mode",
    "fail-on-ask"
  ];
  let attempts = 0;
  for (;;) {
    attempts += 1;
    const result = await run(bin, args, { cwd, timeoutMs: (options.timeoutSeconds + 60) * 1000 });
    writeFileSync(evidence, result.stdout);
    writeFileSync(`${evidence}.stderr.log`, result.stderr);
    if (result.code === EXIT_PROVIDER_LOST && attempts <= options.retries) {
      await sleep(options.retryBaseSeconds * 1000 * 2 ** (attempts - 1));
      continue;
    }
    const ok = result.code === 0 && !result.timedOut;
    const summary = ok ? lastAnswer(result.stdout) : `exit ${result.code ?? result.signal}${result.timedOut ? " (timeout)" : ""}: ${tail(result.stderr, 3)}`;
    return { ok, exitCode: result.code, attempts, summary, evidence };
  }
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
