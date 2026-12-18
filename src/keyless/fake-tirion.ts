#!/usr/bin/env node
/**
 * KEYLESS STAND-IN for the Tirion CLI. It takes the same flags the crew passes to the real `tirion`
 * (--prompt, --cd, --format jsonl, --prompt-permission-mode fail-on-ask), applies the scripted fix for the
 * seeded workload's known items, and prints a JSONL session. It exists so judges can re-run the plug test
 * without a model key; the official overnight run uses the real Tirion with Vortex.
 *
 * NIGHTSHIFT_FAKE_TIRION_MS makes it think for that long first, which leaves a window to pull the plug mid-step.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface Fix {
  readonly match: RegExp;
  readonly file: string;
  readonly apply: (text: string) => string;
}

const FIXES: readonly Fix[] = [
  { match: /S1764/, file: "src/ledger.js", apply: (text) => text.replace("order.status === order.status", "order.status === expected") },
  {
    match: /S2245/,
    file: "src/token.js",
    apply: (text) =>
      `import { randomBytes } from "node:crypto";\n${text.replace('Math.random().toString(36).slice(2)', 'randomBytes(16).toString("hex")')}`
  },
  { match: /S1481/, file: "src/format.js", apply: (text) => text.split("\n").filter((line) => !line.includes("const unusedPadding")).join("\n") },
  { match: /exactly 100/, file: "src/ledger.js", apply: (text) => text.replace("total > 100", "total >= 100") }
];

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function emit(event: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
}

const prompt = flag("--prompt") ?? "";
const cwd = flag("--cd") ?? process.cwd();
if (flag("--prompt-permission-mode") !== "fail-on-ask") {
  process.stderr.write("refusing: the crew must run Tirion with --prompt-permission-mode fail-on-ask\n");
  process.exit(2);
}
emit({ type: "session.started", stub: true, prompt: prompt.split("\n")[0] });
const thinkMs = Number(process.env["NIGHTSHIFT_FAKE_TIRION_MS"] ?? "0");
if (thinkMs > 0) await new Promise((done) => setTimeout(done, thinkMs));
const fix = FIXES.find((candidate) => candidate.match.test(prompt));
if (!fix) {
  emit({ type: "result", ok: false, text: "no scripted fix for this item" });
  process.exit(1);
}
const path = join(cwd, fix.file);
const before = readFileSync(path, "utf8");
const after = fix.apply(before);
writeFileSync(path, after);
emit({ type: "edit", file: fix.file, changed: before !== after });
emit({ type: "vortex.verify", stub: true, newIssues: 0 });
emit({ type: "result", ok: true, text: `fixed ${fix.file}` });
