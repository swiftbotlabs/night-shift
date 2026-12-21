#!/usr/bin/env python3
"""Who wrote the crew's code: Tirion or Claude Code (the first harness). Read-only; prints Markdown.

  python3 -u bin/who-wrote-what.py [<rev>] [--repo <path>] > docs/WHO-WROTE-WHAT-full.md   (rev defaults to HEAD)
  python3 -u bin/who-wrote-what.py [<rev>] --short > docs/WHO-WROTE-WHAT.md   (summary + src/ table + a blame check)

From git history:
  - a Tirion commit is one whose subject says "made by Tirion"; every other commit is Claude Code's (the first
    harness, see the README's "Built with"; git itself cannot tell the tools apart, the subjects and the session
    streams can);
  - code = the TypeScript the crew runs and tests: *.ts under src/, test/ and scripts/ (bin/ holds evidence tools,
    not crew code);
  - `git blame` at <rev> gives, for each line, the commit that last wrote it.
From the Tirion session streams (evidence/tirion-crew/*.jsonl, added in the same commit as the change):
  - the files Tirion's own edit tools (apply_patch, write_file) changed with status Success, its tool calls, its
    model and how the session ended. Each Tirion commit's code files are checked against what its sessions edited.
Exit code 2 when there is no code or no Tirion commit to report ("0 checked" is a failure).
"""
import collections
import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
if "--repo" in sys.argv:  # tests point it at a planted clone
    i = sys.argv.index("--repo")
    REPO = Path(sys.argv[i + 1]).resolve()
    del sys.argv[i:i + 2]
SHORT = "--short" in sys.argv
if SHORT:
    sys.argv.remove("--short")
CODE_DIRS = ("src/", "test/", "scripts/")
EDIT_TOOLS = ("apply_patch", "write_file")
MAX_STREAM_BYTES = 20 * 1024 * 1024


def git(*args):
    return subprocess.run(["git", "-C", str(REPO), *args], capture_output=True, text=True, check=True).stdout


def fail(msg):
    print(f"who-wrote-what: {msg}", file=sys.stderr)
    sys.exit(2)


def is_code(path):
    return path.endswith(".ts") and path.startswith(CODE_DIRS)


def stream_facts(rev, path):
    """Facts from one Tirion session stream, read from git at <rev> (never from the work tree)."""
    raw = subprocess.run(["git", "-C", str(REPO), "show", f"{rev}:{path}"], capture_output=True, check=True).stdout
    if len(raw) > MAX_STREAM_BYTES:
        fail(f"stream too large: {path}")
    started, edited, calls, outcome, model = {}, set(), 0, "-", "-"
    for line in raw.decode("utf-8", "replace").split("\n"):
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event, dict):
            continue
        kind, data = event.get("type"), event.get("data") or {}
        if kind == "stream_header":
            model = str(data.get("model", "-"))
        elif kind == "tool_call_started":
            calls += 1
            started[data.get("call_id")] = data
        elif kind == "tool_call_completed" and data.get("status") == "Success":
            call = started.get(data.get("call_id")) or {}
            args = call.get("arguments") or {}
            if call.get("name") == "apply_patch":
                paths = [op.get("path") for op in args.get("operations") or [] if isinstance(op, dict)]
            elif call.get("name") == "write_file":
                paths = [args.get("path")]
            else:
                paths = []
            for p in paths:
                if isinstance(p, str):
                    edited.add(p.split("/crew-next/", 1)[-1])
        elif kind == "run_outcome":
            outcome = str((data.get("outcome") or {}).get("status", "-"))
    return {"calls": calls, "edited": edited, "outcome": outcome, "model": model}


def main():
    rev = sys.argv[1] if len(sys.argv) > 1 else "HEAD"
    sha = git("rev-parse", "--verify", f"{rev}^{{commit}}").strip()
    short = sha[:7]
    log = [line.split(" ", 1) for line in git("log", "--format=%H %s", sha).splitlines()]
    subject = {h: s for h, s in log}
    tirion = {h for h, s in log if "made by Tirion" in s}
    code_commits = git("log", "--format=%H", sha, "--", *CODE_DIRS).split()  # newest first
    if not tirion or not code_commits:
        fail("no Tirion commit or no code commit found")
    in_a_row = 0
    for h in code_commits:
        if h not in tirion:
            break
        in_a_row += 1
    files = sorted(f for f in git("ls-tree", "-r", "--name-only", sha, "--", *CODE_DIRS).split() if is_code(f))
    if not files:
        fail("0 code files")

    per_file = {}
    for f in files:
        by_commit = collections.Counter()
        for line in git("blame", "--line-porcelain", sha, "--", f).splitlines():
            head = line.split(" ", 1)[0]
            if len(head) == 40 and all(c in "0123456789abcdef" for c in head) and line.count(" ") >= 2:
                by_commit[head] += 1
        per_file[f] = by_commit

    def split(counter):
        t = sum(n for h, n in counter.items() if h in tirion)
        return t, sum(counter.values()) - t

    def pct(part, whole):
        return f"{100 * part / whole:.1f}%" if whole else "-"

    def ids(counter, want_tirion):
        chosen = sorted(((n, h) for h, n in counter.items() if (h in tirion) == want_tirion), reverse=True)
        return ", ".join(f"`{h[:7]}` ({n})" for n, h in chosen) or "-"

    out = []
    w = out.append
    w("# Who wrote what: Tirion and Claude Code")
    w("")
    w(f"Generated by [`bin/who-wrote-what.py`](../bin/who-wrote-what.py) from git history and Tirion's session streams at commit `{short}`; "
      "nothing here is typed by hand. Re-run it with:")
    w("")
    w("```text")
    w(f"python3 -u bin/who-wrote-what.py {short} --short > docs/WHO-WROTE-WHAT.md" if SHORT else
      f"python3 -u bin/who-wrote-what.py {short} > docs/WHO-WROTE-WHAT-full.md")
    w("```")
    w("")
    w("- **Tirion commit**: the subject says \"made by Tirion\", and the commit adds the session stream (and from `193aa05` on the "
      "prompt) under [`evidence/tirion-crew/`](../evidence/tirion-crew/). Tirion ran headless on this repository, inside a sandbox, "
      "with the prompt in that folder; the commit holds its change and its session files.")
    w("- **Claude Code commit**: every other commit. Claude Code (Anthropic) wrote the first version of the harness. Git cannot tell "
      "tools apart; the commit subjects and the session streams can.")
    w("- **Code**: the TypeScript the crew runs and tests, `*.ts` under `src/`, `test/` and `scripts/`. Docs, run evidence and the "
      "evidence tools in `bin/` (Python, written with Claude Code) are not counted.")
    w("- **Share of lines**: `git blame` at the commit above; each line counts for the commit that last wrote it.")
    w("")

    all_counter, src_counter = collections.Counter(), collections.Counter()
    for f, c in per_file.items():
        all_counter.update(c)
        if f.startswith("src/"):
            src_counter.update(c)
    t_all, o_all = split(all_counter)
    t_src, o_src = split(src_counter)
    tirion_code = [h for h in code_commits if h in tirion]
    w("## Summary")
    w("")
    w("| | Tirion | Claude Code | Total |")
    w("|---|---|---|---|")
    w(f"| Commits that change code | {len(tirion_code)} | {len(code_commits) - len(tirion_code)} | {len(code_commits)} |")
    w(f"| Lines of TypeScript in `src/`, `test/`, `scripts/` | {t_all} ({pct(t_all, t_all + o_all)}) | {o_all} ({pct(o_all, t_all + o_all)}) | {t_all + o_all} |")
    w(f"| Lines of TypeScript in `src/` only | {t_src} ({pct(t_src, t_src + o_src)}) | {o_src} ({pct(o_src, t_src + o_src)}) | {t_src + o_src} |")
    w("")
    w(f"The last {in_a_row} commits that change code are all Tirion's. All commits up to `{short}`: {len(log)}, of them {len(tirion)} by Tirion.")
    w("")

    w("## Each crew module (`src/`)")
    w("")
    w("| Module | Lines | Tirion | Claude Code |" if SHORT else
      "| Module | Lines | Tirion | Claude Code | Tirion commits (lines) | Claude Code commits (lines) |")
    w("|---|---|---|---|" if SHORT else "|---|---|---|---|---|---|")
    for f in files:
        if not f.startswith("src/"):
            continue
        c = per_file[f]
        t, o = split(c)
        if SHORT:
            w(f"| `{f}` | {t + o} | {t} ({pct(t, t + o)}) | {o} ({pct(o, t + o)}) |")
        else:
            w(f"| `{f}` | {t + o} | {t} ({pct(t, t + o)}) | {o} ({pct(o, t + o)}) | {ids(c, True)} | {ids(c, False)} |")
    w("")
    if SHORT:
        w("## Check it yourself")
        w("")
        w(f"The `src/` count above, with plain git at `{short}`:")
        w("")
        w("```sh")
        w(f"for f in $(git ls-tree -r --name-only {short} src | grep '\\.ts$'); do git blame --line-porcelain {short} -- \"$f\"; done \\")
        w("  | grep '^summary ' > blame.txt")
        w(f"wc -l < blame.txt                     # {t_src + o_src}: all lines of src/")
        w(f"grep -c 'made by Tirion' blame.txt    # {t_src}: last written by a Tirion commit")
        w("```")
        w("")
        w("Every Tirion commit with the sessions behind it (and the check that each code file it changes was edited by Tirion's own "
          "tools in that session), every Claude Code commit, and the tests and scripts: "
          "[WHO-WROTE-WHAT-full.md](WHO-WROTE-WHAT-full.md).")
        sys.stdout.write("\n".join(out) + "\n")
        return
    w("## Tests and scripts (`test/`, `scripts/`)")
    w("")
    w("| File | Lines | Tirion | Claude Code | Tirion commits (lines) | Claude Code commits (lines) |")
    w("|---|---|---|---|---|---|")
    for f in files:
        if f.startswith("src/"):
            continue
        c = per_file[f]
        t, o = split(c)
        w(f"| `{f}` | {t + o} | {t} ({pct(t, t + o)}) | {o} ({pct(o, t + o)}) | {ids(c, True)} | {ids(c, False)} |")
    w("")

    w("## Every Tirion commit and its sessions")
    w("")
    w("Files the commit changes under `src/`, `test/`, `scripts/`, checked against the files Tirion's own edit tools "
      "(`apply_patch`, `write_file`) changed with status Success in the sessions the commit adds. \"not in a session\" "
      "lists code files the commit changes that no session edit touched.")
    w("")
    w("| Commit | Subject | Session streams (tool calls, outcome) | Code files changed | Edited by Tirion's tools | Not in a session |")
    w("|---|---|---|---|---|---|")
    mismatches = 0
    models = set()
    for h, _ in log:
        if h not in tirion:
            continue
        added = git("show", "--diff-filter=A", "--name-only", "--format=", h).split()
        streams = sorted(p for p in added if p.startswith("evidence/tirion-crew/") and p.endswith(".jsonl"))
        changed = sorted(p for p in git("show", "--name-only", "--format=", h).split() if is_code(p))
        facts = [(p, stream_facts(sha, p)) for p in streams]
        edited = set().union(*(f["edited"] for _, f in facts)) if facts else set()
        models.update(f["model"] for _, f in facts)
        missing = [p for p in changed if p not in edited]
        mismatches += len(missing)
        sessions = "<br>".join(f"[`{Path(p).name}`](../{p}) ({f['calls']}, {f['outcome']})" for p, f in facts) or "none"
        subj = subject[h].split(" (made by Tirion")[0].replace("|", "\\|")
        if len(subj) > 90:
            subj = subj[:87] + "..."
        w(f"| `{h[:7]}` | {subj} | {sessions} | {len(changed)} | {sum(1 for p in changed if p in edited)} | {', '.join(f'`{p}`' for p in missing) or '-'} |")
    w("")
    w(f"Model in every session stream: {', '.join(sorted(models))}. Code files changed by a Tirion commit but not edited by "
      f"Tirion's own tools in its sessions: {mismatches}.")
    w("")

    w("## Every Claude Code commit that changes code")
    w("")
    w("| Commit | Subject |")
    w("|---|---|")
    for h in reversed(code_commits):
        if h in tirion:
            continue
        subj = subject[h].replace("|", "\\|")
        w(f"| `{h[:7]}` | {subj[:120] + ('...' if len(subj) > 120 else '')} |")
    w("")
    sys.stdout.write("\n".join(out) + "\n")
    print(f"who-wrote-what at {short}: {len(code_commits)} code commits, {len(tirion_code)} Tirion; "
          f"{t_all}/{t_all + o_all} lines ({pct(t_all, t_all + o_all)}) Tirion; {len(files)} files; "
          f"{mismatches} code file(s) not edited in a session", file=sys.stderr)


if __name__ == "__main__":
    main()
