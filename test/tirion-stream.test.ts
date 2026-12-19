import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runTirion } from "../src/tools/tirion.ts";
import type { WorkItem } from "../src/tools/sonar.ts";

let scratch = 0;

/** A fresh scratch home per test, removed first so a leftover run cannot leak into the next one. */
function scratchHome(): string {
  scratch += 1;
  const home = join(import.meta.dirname, "..", ".test-scratch", `tirion-stream-${scratch}`);
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  return home;
}

const item: WorkItem = { key: "javascript:S1764:src/a.js", source: "sonar-issue", rule: "javascript:S1764", file: "src/a.js", message: "m", severity: "MAJOR", type: "BUG" };

/**
 * A fake Tirion: two JSON lines on stdout and one on stderr, then either waits forever (so a kill cuts it
 * mid-session) or, when NIGHTSHIFT_FAKE_FINISH is set, prints a final line and exits 0.
 */
function fakeTirion(home: string): string {
  const file = join(home, "fake-tirion.mjs");
  writeFileSync(
    file,
    [
      'process.stdout.write(JSON.stringify({ type: "session.started", stub: true }) + "\\n");',
      'process.stdout.write(JSON.stringify({ type: "text_delta", data: "working..." }) + "\\n");',
      'process.stderr.write("fake tirion: thinking\\n");',
      'if (process.env["NIGHTSHIFT_FAKE_FINISH"]) {',
      '  process.stdout.write(JSON.stringify({ type: "result", ok: true, text: "fixed it" }) + "\\n");',
      '  process.exit(0);',
      '}',
      'setInterval(() => {}, 60_000);',
      ""
    ].join("\n")
  );
  return file;
}

interface Crew {
  readonly pid: number;
  readonly done: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** The crew's stdout, read once it has ended: the outcome runTirion returned, as JSON. */
  readonly outcome: () => { evidence: string; ok: boolean };
}

/** A separate "crew" process, detached so it has its own process group, running runTirion on the fake Tirion. */
function startCrew(home: string, fake: string, finish: boolean): Crew {
  const script = join(home, "crew.mjs");
  writeFileSync(
    script,
    [
      `import { runTirion } from ${JSON.stringify(join(import.meta.dirname, "..", "src", "tools", "tirion.ts"))};`,
      `const item = ${JSON.stringify(item)};`,
      `const outcome = await runTirion(item, ${JSON.stringify(home)}, "shift-c05/fix", {`,
      `  command: [process.execPath, ${JSON.stringify(fake)}],`,
      "  timeoutSeconds: 60,",
      "  retries: 0,",
      "  retryBaseSeconds: 0,",
      `  evidenceDir: ${JSON.stringify(home)}`,
      "});",
      'process.stdout.write(JSON.stringify({ evidence: outcome.evidence, ok: outcome.ok }) + "\\n");',
      ""
    ].join("\n")
  );
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", script], {
    cwd: home,
    env: { ...process.env, NIGHTSHIFT_FAKE_FINISH: finish ? "1" : "" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true
  });
  let out = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    out += chunk;
  });
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return {
    pid: child.pid as number,
    done,
    outcome: () => JSON.parse(lines(out).at(-1) ?? "{}") as { evidence: string; ok: boolean }
  };
}

const sessionFile = (home: string): string => join(home, "tirion", "shift-c05_fix.jsonl");
const stderrFile = (home: string): string => `${sessionFile(home)}.stderr.log`;

const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");

const waitFor = async (condition: () => boolean, what: string, timeoutMs = 15_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
};

test("a Tirion session cut by a kill keeps its partial stream and the rerun writes the next file", async () => {
  const home = scratchHome();
  const fake = fakeTirion(home);
  const crew = startCrew(home, fake, false);
  try {
    // Wait until the session file holds the two streamed lines, then kill the whole process group the way
    // systemd's KillMode=control-group kills the crew and Tirion together.
    await waitFor(() => existsSync(sessionFile(home)) && lines(readFileSync(sessionFile(home), "utf8")).length >= 2, "the session file to hold two lines");
    process.kill(-crew.pid, "SIGKILL");
    const { signal } = await crew.done;
    assert.equal(signal, "SIGKILL");

    // The cut session's files are still there, byte for byte what the session streamed before the kill.
    const kept = readFileSync(sessionFile(home), "utf8");
    const keptLines = lines(kept);
    assert.equal(keptLines.length, 2);
    assert.deepEqual(keptLines.map((line) => (JSON.parse(line) as { type: string }).type), ["session.started", "text_delta"]);
    const keptStderr = readFileSync(stderrFile(home), "utf8");
    assert.deepEqual(lines(keptStderr), ["fake tirion: thinking"]);

    // The rerun after a restart: the same step key, the fake set to finish. It must not touch the cut files.
    const rerun = startCrew(home, fake, true);
    const { code } = await rerun.done;
    assert.equal(code, 0);

    const attempt2 = join(home, "tirion", "shift-c05_fix.attempt-2.jsonl");
    assert.ok(existsSync(attempt2), "the rerun wrote the attempt-2 session file");
    // The outcome's evidence is the file of the last session: the attempt-2 file, not the cut one.
    assert.equal(rerun.outcome().evidence, attempt2);
    assert.equal(rerun.outcome().ok, true);
    const attempt2Lines = lines(readFileSync(attempt2, "utf8"));
    assert.equal(attempt2Lines.length, 3);
    assert.equal((JSON.parse(attempt2Lines[2]!) as { type: string }).type, "result");
    assert.ok(existsSync(`${attempt2}.stderr.log`));

    // The first file is byte for byte what it was before the rerun.
    assert.equal(readFileSync(sessionFile(home), "utf8"), kept);
    assert.equal(readFileSync(stderrFile(home), "utf8"), keptStderr);
  } finally {
    try {
      process.kill(-crew.pid, "SIGKILL");
    } catch {
      // already dead
    }
    rmSync(home, { recursive: true, force: true });
  }
});
