import { run, tail } from "./exec.ts";
import type { WorkItem } from "./sonar.ts";

export interface TestRun {
  readonly passed: boolean;
  readonly failures: string[];
  readonly output: string;
}

/** Run the patient's tests with `node --test` and list the failing test names. */
export async function runTests(nodeBin: string, cwd: string): Promise<TestRun> {
  // A parent `node --test` (our own suite) would otherwise turn the child into a subtest and hide its results.
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const result = await run(nodeBin, ["--test", "--test-reporter=tap"], { cwd, env, timeoutMs: 300_000 });
  const failures = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("not ok "))
    .map((line) => line.slice(line.indexOf(" - ") + 3).trim())
    .filter((name) => name !== "" && !name.endsWith(".js") && !name.endsWith(".ts"));
  return { passed: result.code === 0, failures: [...new Set(failures)], output: tail(result.stdout + result.stderr, 40) };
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
