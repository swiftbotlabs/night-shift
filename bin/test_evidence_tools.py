#!/usr/bin/env python3
"""Tests for the evidence tools in bin/ (not crew code). Run: python3 -u bin/test_evidence_tools.py
Uses the real axios night (runs/night-20261219-0400) read-only, and planted copies in a temp dir for positive controls."""
import importlib.util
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
        doc = REPO / "docs" / "WHO-WROTE-WHAT.md"
        if not doc.exists():
            self.skipTest("docs/WHO-WROTE-WHAT.md not written yet")
        text = doc.read_text(encoding="utf-8")
        rev = text.split("python3 -u bin/who-wrote-what.py ", 1)[1].split(" ", 1)[0]
        self.assertEqual(who(rev).stdout, text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
