import { run, tail } from "./exec.ts";
import type { WorkItem } from "./sonar.ts";

export interface TestRun {
  readonly passed: boolean;
  readonly failures: string[];
  readonly output: string;
  readonly timedOut: boolean;
  readonly passes: number;
  readonly failedFiles: string[];
}

/** Run the patient's tests with `args` (a TAP-printing command) and list the failing test names. */
export async function runTests(args: readonly string[], cwd: string, timeoutMs = 300_000): Promise<TestRun> {
  const [bin, ...fixed] = args;
  if (bin === undefined) throw new Error("test command is empty");
  // A parent `node --test` (our own suite) would otherwise turn the child into a subtest and hide its results.
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const result = await run(bin, fixed, { cwd, env, timeoutMs });
  return {
    passed: result.code === 0 && !result.timedOut,
    failures: parseTapFailures(result.stdout),
    output: tail(result.stdout + result.stderr, 40),
    timedOut: result.timedOut,
    passes: parseTapPasses(result.stdout),
    failedFiles: parseTapFailedFiles(result.stdout)
  };
}

/** The test name of a TAP result line, without a trailing directive (" # time=1.2ms", as vitest prints). */
function tapName(line: string): string {
  const name = line.slice(line.indexOf(" - ") + 3).trim();
  return name.includes(" # ") ? name.slice(0, name.indexOf(" # ")).trim() : name;
}

/** True when the name is a whole test file: it ends in ".js" or ".ts" and has no " > " (vitest joins file, describe blocks and test with " > "). */
function isWholeFile(name: string): boolean {
  return (name.endsWith(".js") || name.endsWith(".ts")) && !name.includes(" > ");
}

/** Failing test names from TAP output; a trailing directive (" # time=1.2ms", as vitest prints) is removed. */
export function parseTapFailures(stdout: string): string[] {
  const failures = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("not ok "))
    .map(tapName)
    .filter((name) => name !== "" && !isWholeFile(name));
  return [...new Set(failures)];
}

/** How many tests pass in TAP output: "ok" lines that are not skipped and not a whole test file. */
export function parseTapPasses(stdout: string): number {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ok ") && !line.includes("# SKIP"))
    .map(tapName)
    .filter((name) => name !== "" && !isWholeFile(name)).length;
}

/** Names of whole test files that fail ("not ok ... .js"), which parseTapFailures drops. */
export function parseTapFailedFiles(stdout: string): string[] {
  const files = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("not ok "))
    .map(tapName)
    .filter(isWholeFile);
  return [...new Set(files)];
}

export function testItems(run: TestRun): WorkItem[] {
  return run.failures.map((name) => ({
    key: `test:${name}`,
    source: "test",
    rule: "failing-test",
    file: "test",
    message: `test "${name}" fails`,
    severity: "CRITICAL",
    type: "BUG"
  }));
}
