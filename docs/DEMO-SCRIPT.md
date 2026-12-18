# Demo video (<= 3:00): resilience first

Two money shots, both real (rule 9: no staged demos). Record at 1920x1080, terminal font 18+.
Voice: Kokoro af_heart (credit in the description). Every live kill below is a **separate demo run**, labelled
on screen as such; the official night's kills come from the pre-armed chaos unit and are shown from its log.

| Time | Screen | Voice-over (approx.) |
|---|---|---|
| 0:00-0:15 | `runs/<shift>/morning-<shift>.md`, headline line highlighted | "This is what Night Shift left us this morning: six hours unattended, unplugged twice, resumed twice from the saved step, quality gate red to green." |
| 0:15-0:25 | Architecture picture (docs/architecture.png): Dispatcher -> Planner -> Fixer (Tirion + Vortex) -> Verifier -> Shipper -> Gatekeeper, Omega checkpoint store, systemd | "Six Omega agents, one workflow per cycle, a checkpoint on disk after every step. Tirion is the hands." |
| 0:25-1:20 | **Pull the plug, live.** Split screen: left `tail -f run-*.log`, right a shell. Wait for `STEP_START [4/6 Verifier]`, run `systemctl --user kill -s SIGKILL nightshift.service`. Show `PROCESS_EXIT ... killed/KILL`, systemd restart, then the line `RESUMED cycle N from step 4/6 (verify) - steps 1-3 skipped, already done: scan, plan, fix (abc1234)`. Then `git log --format='%h %(trailers:key=Night-Shift-Step,valueonly)' origin/main` shows every step id once. | "Kill it mid-step. systemd brings it back in five seconds; Omega's checkpoint says steps one to three are done, so they are skipped, and the commit Tirion made before the crash is reused, not redone." |
| 1:20-2:00 | **Gate red -> green.** SonarQube Cloud page of night-shift-patient: FAILED at the start of the night (screenshot taken before start), Tirion's Vortex lines from `evidence/tirion/*.jsonl`, then the page PASSED. Overlay the two `api/qualitygates/project_status` JSON lines with timestamps from the log (`GATE ... ERROR -> OK`). | "The Dispatcher reads real SonarQube issues; Tirion fixes them with Vortex; the Verifier runs the tests; the Gatekeeper waits for the analysis of the exact commit and would revert it if the gate went red." |
| 2:00-2:35 | Scroll the official 6 h log fast, pause on the two `CHAOS pulled the plug` lines and the `RESUME` lines after them; show first and last timestamps. | "The official run: two kills pre-armed at random times before we went to bed. Nobody touched it." |
| 2:35-3:00 | README top: `npm run plug-test` running and ending `PLUG TEST PASSED`; the crew repo's own Sonar badge (Passed). | "Pull the plug yourself: one command, two minutes, no keys. And the crew's own code passes the Sonar way gate." |

Shot list to capture during the official night (local agent / VM thread):
1. Before start: screenshot SonarQube Cloud patient overview (gate FAILED) + `curl .../api/qualitygates/project_status?projectKey=swiftbotlabs_night-shift-patient` saved to `runs/<shift>/gate-before.json`.
2. After the shift: same two, as `gate-after.json` + screenshot.
3. Copy `logs/run-<shift>.{log,jsonl}`, `reports/morning-<shift>.*`, `evidence/tirion/` into `runs/<shift>/` unedited, commit, push.
4. Separate daytime demo run for the live kill (label it "demo run" on screen).
