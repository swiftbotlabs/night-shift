import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { run, tail } from "./exec.ts";

export interface ScannerOptions {
  readonly command: readonly string[];
  readonly projectKey: string;
  readonly organization?: string;
  readonly baseUrl: string;
  readonly timeoutSeconds?: number;
  /** When set, coverage/lcov.info is written with this command first, so the gate's coverage condition is real. */
  readonly coverageArgs?: readonly string[];
}

export interface ScanUpload {
  readonly ok: boolean;
  readonly seconds: number;
  readonly summary: string;
}

/**
 * Upload one analysis of the checkout in `cwd` to SonarQube Cloud with the official scanner. The token comes from the
 * SONAR_TOKEN environment variable (the scanner reads it itself), so it never appears in an argument list or the log.
 * Running it twice for one commit is harmless: SonarQube Cloud keeps the newest analysis.
 */
export async function uploadAnalysis(cwd: string, options: ScannerOptions): Promise<ScanUpload> {
  const [bin, ...fixed] = options.command;
  if (bin === undefined) throw new Error("NIGHTSHIFT_SCANNER is empty");
  if (options.coverageArgs) await writeCoverage(options.coverageArgs, cwd);
  const args = [
    ...fixed,
    `-Dsonar.projectKey=${options.projectKey}`,
    `-Dsonar.host.url=${options.baseUrl}`,
    ...(options.organization ? [`-Dsonar.organization=${options.organization}`] : []),
  ];
  const started = Date.now();
  const result = await run(bin, args, { cwd, timeoutMs: (options.timeoutSeconds ?? 900) * 1000 });
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const ok = result.code === 0 && !result.timedOut;
  const summary = ok ? "analysis uploaded" : `scanner exit ${result.code ?? result.signal}${result.timedOut ? " (timeout)" : ""}: ${tail(result.stdout + result.stderr, 4)}`;
  return { ok, seconds, summary };
}

/** lcov coverage of the checkout from the configured test command (failing tests still produce coverage). */
export async function writeCoverage(args: readonly string[], cwd: string): Promise<void> {
  const [bin, ...fixed] = args;
  if (bin === undefined) throw new Error("coverage command is empty");
  mkdirSync(join(cwd, "coverage"), { recursive: true });
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  await run(bin, fixed, { cwd, env, timeoutMs: 300_000 });
}
