#!/usr/bin/env python3
"""Tests for the evidence tools in bin/ (not crew code). Run: python3 -u bin/test_evidence_tools.py
Uses the real axios night (runs/night-20261219-0400) read-only, and planted copies in a temp dir for positive controls."""
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
NIGHT = REPO / "runs" / "night-20261219-0400"


def load(name):
    spec = importlib.util.spec_from_file_location(name, REPO / "bin" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


timeline = load("timeline")


def planted_copy(tmp, edit_log=None, edit_jsonl=None):
    """A copy of the night's two logs in tmp/<shift>/, optionally edited (the originals are never touched)."""
    folder = Path(tmp) / NIGHT.name
    folder.mkdir()
    for suffix, edit in ((".log", edit_log), (".jsonl", edit_jsonl)):
        src = NIGHT / f"{NIGHT.name}{suffix}"
        lines = src.read_text(encoding="utf-8").split("\n")
        if edit:
            lines = edit(lines)
        (folder / src.name).write_text("\n".join(lines), encoding="utf-8")
    return folder


class TimelineTest(unittest.TestCase):
    def test_real_night(self):
        text, stats = timeline.build(NIGHT)
        self.assertEqual(stats["events"], 84)
        self.assertEqual([no for no, _ in stats["missing"]], [163], "only kill 1's CHAOS record lacks a readable line")
        self.assertEqual(stats["missing"][0][1]["kind"], "CHAOS")
        self.assertEqual(stats["orphans"], [])
        self.assertEqual(stats["torn"], [])
        self.assertIn("(generated, not raw output)", text)
        self.assertIn("300.0 s after the configured end", text)
        self.assertIn("ROLLBACK `2026-12-19T09:10:02.612Z` (jsonl line 557)", text)
        self.assertIn("GATE `2026-12-19T09:12:32.358Z` (jsonl line 562), 149.7 s after the ROLLBACK", text)

    def test_positive_control_deleted_readable_line_is_caught(self):
        # Delete kill 2's CHAOS line (readable log line 214) from a copy: the check must now report it too.
        with tempfile.TemporaryDirectory() as tmp:
            folder = planted_copy(tmp, edit_log=lambda lines: [l for i, l in enumerate(lines, 1) if i != 214])
            _, stats = timeline.build(folder)
            self.assertEqual([no for no, _ in stats["missing"]], [163, 411])

    def test_positive_control_planted_readable_line_is_caught(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = planted_copy(tmp, edit_log=lambda lines: lines[:100] + ["2026-12-19 06:00:00Z  CHAOS        planted"] + lines[100:])
            _, stats = timeline.build(folder)
            self.assertEqual(stats["orphans"], [101])

    def test_zero_events_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = planted_copy(tmp, edit_log=lambda lines: [], edit_jsonl=lambda lines: [])
            run = subprocess.run([sys.executable, "-I", str(REPO / "bin" / "timeline.py"), str(folder)], capture_output=True, text=True)
            self.assertEqual(run.returncode, 2)
            self.assertIn("0 events", run.stderr)

    def test_committed_timeline_is_current(self):
        committed = NIGHT / "TIMELINE.md"
        if committed.exists():
            self.assertEqual(committed.read_text(encoding="utf-8"), timeline.build(NIGHT)[0])


def who(*args):
    return subprocess.run([sys.executable, "-I", str(REPO / "bin" / "who-wrote-what.py"), *args], capture_output=True, text=True)


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, check=True).stdout


class WhoWroteWhatTest(unittest.TestCase):
    def test_counts_at_the_night_commit(self):
        run = who("c412417")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn("| Commits that change code | 14 | 8 | 22 |", run.stdout)
        self.assertIn("| Lines of TypeScript in `src/`, `test/`, `scripts/` | 1449 (38.1%) | 2352 (61.9%) | 3801 |", run.stdout)
        self.assertIn("The last 14 commits that change code are all Tirion's.", run.stdout)
        self.assertIn("not edited by Tirion's own tools in its sessions: 0.", run.stdout)

    def test_positive_control_change_outside_a_session_is_caught(self):
        # A planted clone: a "made by Tirion" commit changes src/paths.ts, but its session stream has no edit of it.
        with tempfile.TemporaryDirectory() as tmp:
            clone = Path(tmp) / "clone"
            subprocess.run(["git", "clone", "-q", str(REPO), str(clone)], check=True)
            git(clone, "checkout", "-q", "--detach", "c412417")  # pinned, so later commits do not move the counts
            (clone / "src" / "paths.ts").write_text((clone / "src" / "paths.ts").read_text() + "// planted\n")
            stream = clone / "evidence" / "tirion-crew" / "planted.jsonl"
            stream.write_text('{"type":"stream_header","data":{"model":"m"}}\n{"type":"run_outcome","data":{"outcome":{"status":"completed"}}}\n')
            git(clone, "add", "-A")
            git(clone, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                "commit", "-q", "-m", "planted change (made by Tirion)")
            run = who("HEAD", "--repo", str(clone))
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertIn("| `src/paths.ts` |", run.stdout.split("## Every Tirion commit")[1].split("\n")[6])
            self.assertIn("not edited by Tirion's own tools in its sessions: 1.", run.stdout)
            self.assertIn("| Commits that change code | 15 |", run.stdout)

    def test_committed_doc_matches_a_rerun(self):
        for name, flags in (("WHO-WROTE-WHAT.md", ["--short"]), ("WHO-WROTE-WHAT-full.md", [])):
            text = (REPO / "docs" / name).read_text(encoding="utf-8")
            rev = text.split("python3 -u bin/who-wrote-what.py ", 1)[1].split(" ", 1)[0]
            self.assertEqual(who(rev, *flags).stdout, text, name)


# The regenerated morning report (bin/regenerate-morning-report.sh). REGEN_FILE points the checks at another output,
# e.g. one made with an older generator, for the positive control; AXIOS_GIT is a local axios clone for the link check.
REGEN = Path(os.environ.get("REGEN_FILE", NIGHT / "morning-report-regenerated.md"))
RAW_REPORT = NIGHT / "morning-night-20261219-0400.md"
UPSTREAM_REV = "d0b4227ce75fd93ff069aecda4b45361db4371cb"


def report_parts(text):
    """(text outside "Needs you" with the Shift line's times masked, the Shift line's (start, end), the Needs you text)."""
    head, sep, rest = text.partition("## Needs you\n")
    assert sep, "no Needs you section"
    cut = rest.find("\n## ")
    shift = re.search(r"^- Shift: (\S+) -> (\S+)$", head, re.M)
    assert shift, "no Shift line"
    return head.replace(shift.group(0), "- Shift: <times>") + rest[cut:], (shift.group(1), shift.group(2)), rest[:cut]


class RegeneratedReportTest(unittest.TestCase):
    def setUp(self):
        self.text = REGEN.read_text(encoding="utf-8")  # a missing file is a failure, not a skip
        self.body = self.text[self.text.index("# Morning report - "):]
        self.state = json.loads((NIGHT / "state" / "shift.json").read_text())
        self.review = [item for item in self.state["items"].values() if item["status"] == "needs-review"]
        self.needs = report_parts(self.body)[2]
        self.blocks = re.split(r"\n(?=### \d+\. )", self.needs.strip())

    def test_labelled_and_the_raw_report_is_untouched(self):
        self.assertTrue(self.text.startswith("> **Regenerated, not the raw morning report.**"))
        commit = re.search(r"report generator of crew commit `([0-9a-f]{7,40})`", self.text).group(1)
        self.assertEqual(subprocess.run(["git", "-C", str(REPO), "cat-file", "-e", f"{commit}^{{commit}}"]).returncode, 0)
        sums = (NIGHT / "SHA256SUMS.txt").read_text()
        digest = hashlib.sha256(RAW_REPORT.read_bytes()).hexdigest()
        self.assertTrue(re.search(rf"^{digest}  (\./)?{re.escape(RAW_REPORT.name)}$", sums, re.M), "raw report sum not listed")
        self.assertFalse("morning-report-regenerated" in sums, "the regenerated report is listed among the raw sums")

    def test_only_needs_you_and_the_shift_end_differ(self):
        raw_rest, raw_shift, raw_needs = report_parts(RAW_REPORT.read_text(encoding="utf-8"))
        gen_rest, gen_shift, gen_needs = report_parts(self.body)
        self.assertEqual(gen_rest, raw_rest)
        self.assertEqual(gen_shift[0], raw_shift[0])
        self.assertEqual(gen_shift[1], self.state["finishedAt"])
        self.assertNotEqual(gen_needs, raw_needs)

    def test_every_item_is_listed_on_clean_lines(self):
        left = [item for item in self.state["items"].values() if item["status"] in ("needs-review", "open", "gave-up")]
        self.assertEqual(len(self.blocks), len(left))
        self.assertEqual(len(self.review), 7)
        for line in self.needs.split("\n"):
            if line.strip():
                self.assertRegex(line, r"^(### |- )", line[:80])
        tests = [b for b in self.blocks if "`failing-test`" in b]
        self.assertEqual(len(tests), 2)
        for block in tests:  # failing tests come from the crew's own test run, not from SonarQube
            self.assertNotIn("SonarQube", block)
            self.assertRegex(block, r"- Failing test: \".+\" \(cycle \d+, tests run on `[0-9a-f]{7}`\)")

    def test_every_false_positive_has_finding_reason_link_and_session(self):
        for item in self.review:
            block = next(b for b in self.blocks if f"`{item['rule']}` in `{item['file']}:" in b)
            self.assertIn("Tirion says false positive", block)
            self.assertRegex(block, r"- SonarQube: [A-Z_]+, [A-Z]+, \".+\" \(cycle \d+, scanned on `[0-9a-f]{7}`\)")
            reason = re.search(r"^- Tirion's reason: (.+)$", block, re.M).group(1)
            saved = " ".join(item["reason"].split())
            self.assertTrue(reason.startswith(saved), item["key"])  # the state kept the first 300 characters
            self.assertRegex(block, r"- Code: \[[^\]]+ line \d+ at d0b4227\]\(https://github\.com/axios/axios/blob/" + UPSTREAM_REV + r"/[^)#]+#L\d+\)")
            self.assertRegex(block, r"- The flagged line: `.+`")
            session = re.search(r"Tirion's session: `tirion/([^`]+)`", block).group(1)
            self.assertTrue((NIGHT / "tirion" / session).is_file(), session)

    def test_links_land_on_the_flagged_line_upstream(self):
        axios = os.environ.get("AXIOS_GIT")
        if not axios:
            self.skipTest("set AXIOS_GIT to a local axios clone that has " + UPSTREAM_REV)
        checked = 0
        for block in self.blocks:
            link = re.search(r"\(https://github\.com/axios/axios/blob/([0-9a-f]{40})/([^)#]+)#L(\d+)\)", block)
            flagged = re.search(r"^- The flagged line: (`+) ?(.+?) ?\1$", block, re.M)
            if not link:
                continue
            text = subprocess.run(["git", "-C", axios, "show", f"{link.group(1)}:{link.group(2)}"], capture_output=True, text=True, check=True).stdout
            self.assertEqual(text.split("\n")[int(link.group(3)) - 1].strip(), flagged.group(2).strip(), block[:80])
            checked += 1
        self.assertEqual(checked, 7)


if __name__ == "__main__":
    unittest.main(verbosity=2)
