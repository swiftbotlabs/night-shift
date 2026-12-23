# Demo run: night-20261220-2303 (a live kill, filmed for an older cut of the video, 20 Dec 2026)

**This is a demo run, not an official night.** It was filmed for an older cut of the demo video (https://youtu.be/fvSTd7sCbnM, 0:44-1:16), which
labels it "DEMO RUN" on screen the whole time. The official nights are `runs/night-20261219-0400/` (axios) and
`runs/night-20261218-0405/` (the seeded app).

A short shift started by hand on 20 Dec 2026 at 23:03:59Z, on a throwaway branch `demo-20261220` cut from the same axios
fork (`v1.x` at upstream `d0b4227`, nothing added), scanned into the rehearsal SonarQube Cloud project
(`swiftbotlabs_axios-night-rehearsal`, default Sonar way gate). Crew code: a frozen clone of this repository at
`a95ebd9`. Cycles every 8 minutes instead of 15, so the film is shorter; nothing else differs from a night.

What happened, from the run log (`run-night-20261220-2303.log`):

| Time (UTC) | Event |
|---|---|
| 23:03:59Z | shift starts (`systemctl --user start nightshift.service`, typed in the recorded shell) |
| 23:23:22Z | cycle 1 done: Tirion judged `javascript:S2189` in `lib/utils.js` a false positive (needs-review) |
| 23:24:55Z | cycle 2: the Planner picks `javascript:S2187` in `tests/unit/adapters/formBodyLength.test.js`; Tirion starts the fix |
| 23:25:53Z | while Tirion is mid-fix, the whole unit is killed by hand: `systemctl --user kill -s SIGKILL nightshift.service` (systemd: `Main process exited, code=killed, status=9/KILL`) |
| 23:25:54Z | `PROCESS_EXIT crew process ended: killed/KILL (signal); systemd restarts it` |
| 23:25:59Z | systemd: `Scheduled restart job, restart counter is at 1`, `Started nightshift.service` |
| 23:26:05Z | `RESUMED cycle 2 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan` (11.2 s after the crew went down) |
| 23:37:45Z | Tirion fixed it (new session, `tirion/...c02_fix.attempt-2.jsonl`): commit `6458fef` |
| 23:39:16Z | tests ok, pushed |
| 23:41:37Z | gate OK on the analysis of `6458fef`; cycle 2 done -> fixed |
| 23:41:44Z | in the shell: `git log` with the `Night-Shift-Step` trailers, and the count of step ids that appear twice: `0` |
| 23:42:05Z | stopped by hand (`systemctl --user stop`), clean exit; every finished step saved |

The Tirion session that was cut by the kill kept its partial stream (`tirion/night-20261220-2303-c02_fix.jsonl`, the
fix made after the axios night); the resumed attempt wrote its own file.

| File | What |
|---|---|
| `run-night-20261220-2303.log` / `.jsonl` | the crew's own run log |
| `systemd-journal.txt` | what systemd logged about the unit (`journalctl --user -u nightshift.service -t systemd`, host name removed) |
| `tmux-captures.jsonl` | the terminal shown in the video: `tmux capture-pane` snapshots (ANSI kept) of the three panes (left: `tail -F` of the run log; right top: the systemd journal; right bottom: the shell), one JSON line per change with its Unix time |
| `typed-commands.log` | every command typed into that shell, with its time (they were typed by a small driver script, key by key, so the kill lands while Tirion is mid-fix) |
| `patient-git-log.txt` | the branch `demo-20261220` after the shift, with each crew commit's trailers (each step id once) |
| `state/` | the Omega checkpoints of the shift (`state/cycles/<cycle>/<step>.json`) |
| `tirion/` | the Tirion sessions of this shift |

No morning report: the shift was stopped by hand before its end. The branch existed only in a local bare repository
on the machine that ran the crew and was deleted after filming.

SHA-256 of each file: `SHA256SUMS.txt` (check with `sha256sum -c SHA256SUMS.txt` in this folder).
