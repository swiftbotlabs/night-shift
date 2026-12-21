# Spec: src/keyless/fake-sonar.ts and src/keyless/fake-tirion.ts (stand-ins for the keyless plug test)

Both exist so anyone can re-run the plug test without accounts or a model key; the official run uses the real services.

## fake-sonar.ts
Imports: types Config (../config.ts), Git (../tools/git.ts), GateResult, SonarClient, WorkItem (../tools/sonar.ts).
- `class KeylessSonar implements SonarClient`, constructor(git: Git, config: Config) (keep both private).
  - projectUrl(): "keyless://stand-in (official run: SonarQube Cloud)"
  - ref (private, async): await git.fetch(config.remote); return `${remote}/${patientBranch}`.
  - openItems(): files = git.exec(["ls-tree", "-r", "--name-only", ref, "src"]) lines ending ".js"; for each file,
    detect(file, await git.exec(["show", `${ref}:${file}`])); concatenate in order.
  - gate(): from openItems: bugs = type BUG count, hotspots = type SECURITY_HOTSPOT count. status "ERROR" when either > 0,
    else "OK". conditions: [{ metric "new_reliability_rating", status bugs>0 ? ERROR : OK, actual bugs>0 ? "3" : "1",
    threshold "1" }, { metric "new_security_hotspots_reviewed", status hotspots>0 ? ERROR : OK, actual hotspots>0 ? "0.0"
    : "100.0", threshold "100" }].
  - latestAnalysedRevision(): git.tryExec(["rev-parse", ref]).
  - measures(): { bugs, vulnerabilities, code_smells, security_hotspots } = counts of types BUG, VULNERABILITY, CODE_SMELL,
    SECURITY_HOTSPOT as strings, reliability_rating "1" when no bugs else "3".
- `export function detect(file: string, text: string): WorkItem[]`. Language prefix "javascript". Lines are split on "\n";
  line numbers are 1-based. First pass, per line in order:
  - identical operands (below) -> { key `javascript:S1764:<file>`, source "sonar-issue", rule "javascript:S1764", file,
    line, message `Correct one of the identical sub-expressions on both sides of operator "<op>".`, severity "MAJOR", type "BUG" }
  - line contains "Math.random(" -> { key `javascript:S2245:<file>`, source "sonar-hotspot", rule "javascript:S2245",
    file, line, message "Make sure that using this pseudorandom number generator is safe here.", severity "CRITICAL",
    type "SECURITY_HOTSPOT" }
  Second pass, per line: words = the whole text split on runs of characters that are not word characters or "$".
  When the line declares a name (below) and that name occurs exactly once among words -> { key `javascript:S1481:<file>`,
  source "sonar-issue", rule "javascript:S1481", file, line, message `Remove the declaration of the unused '<name>' variable.`,
  severity "MINOR", type "CODE_SMELL" }.
- identical operands: for each operator of "===", "!==", "&&", "||" in that order, find " <op> " (spaces around) in the
  line; left = the last piece of the text before it split on characters that are not word characters or "."; right =
  the first such piece of the text after it; when left is non-empty and equals right, the result is that operator.
  Use simple character-class splits only (no nested or backtracking regex).
- declared name: words = line.trim().split(" "); the name is words[1] when words[0] is "const" or "let" and words[2] is "=".

## fake-tirion.ts (an executable script, first line `#!/usr/bin/env node`, top-level await allowed)
Doc comment: keyless stand-in for the Tirion CLI; takes the flags the crew passes to the real tirion (--prompt, --cd,
--format jsonl, --prompt-permission-mode fail-on-ask), applies the scripted fix for the seeded workload's known items and
prints a JSONL session; NIGHTSHIFT_FAKE_TIRION_MS makes it think for that long first, which leaves a window to pull the
plug mid-step. Imports: readFileSync, writeFileSync (node:fs), join (node:path).
- flag(name): the argv value after `name`, or undefined.
- emit(event): stdout one line JSON.stringify({ at: now ISO, ...event }).
- Scripted fixes, the first whose pattern matches the prompt wins:
  1. /S1764/ -> src/ledger.js: replace "order.status === order.status" with "order.status === expected".
  2. /S2245/ -> src/token.js: prepend `import { randomBytes } from "node:crypto";\n` and replace
     'Math.random().toString(36).slice(2)' with 'randomBytes(16).toString("hex")'.
  3. /S1481/ -> src/format.js: drop every line containing "const unusedPadding".
  4. /exactly 100/ -> src/ledger.js: replace "total > 100" with "total >= 100".
- Flow: prompt = flag("--prompt") ?? ""; cwd = flag("--cd") ?? process.cwd(). If flag("--prompt-permission-mode") is not
  "fail-on-ask": stderr "refusing: the crew must run Tirion with --prompt-permission-mode fail-on-ask\n", exit 2.
  emit { type: "session.started", stub: true, prompt: first line of prompt }. thinkMs = Number(env NIGHTSHIFT_FAKE_TIRION_MS
  ?? "0"); > 0 -> wait that long. No matching fix -> emit { type: "result", ok: false, text: "no scripted fix for this item" },
  exit 1. Else read cwd/<file>, apply, write back; emit { type: "edit", file, changed: before !== after }; emit
  { type: "verify.stub", stub: true, newIssues: 0 }; emit { type: "result", ok: true, text: `fixed <file>` }.
