import { run, tail } from "./exec.ts";
import type { WorkItem } from "./sonar.ts";

export interface TestRun {
  readonly passed: boolean;
  readonly failures: string[];
  readonly output: string;
}

/** Run the patient's tests with `args` (a TAP-printing command) and list the failing test names. */
export async function runTests(args: readonly string[], cwd: string): Promise<TestRun> {
  const [bin, ...fixed] = args;
  if (bin === undefined) throw new Error("test command is empty");
  // A parent `node --test` (our own suite) would otherwise turn the child into a subtest and hide its results.
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const result = await run(bin, fixed, { cwd, env, timeoutMs: 300_000 });
  return { passed: result.code === 0, failures: parseTapFailures(result.stdout), output: tail(result.stdout + result.stderr, 40) };
}

/** Failing test names from TAP output; a trailing directive (" # time=1.2ms", as vitest prints) is removed. */
export function parseTapFailures(stdout: string): string[] {
  const failures = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("not ok "))
    .map((line) => line.slice(line.indexOf(" - ") + 3).trim())
    .map((name) => (name.includes(" # ") ? name.slice(0, name.indexOf(" # ")).trim() : name))
    .filter((name) => name !== "" && !name.endsWith(".js") && !name.endsWith(".ts"));
  return [...new Set(failures)];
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
