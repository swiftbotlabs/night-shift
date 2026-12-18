# Night Shift

**A crew of Omega agents that works a repository's SonarQube backlog overnight with Tirion, keeps `main` green, survives being unplugged, and leaves a morning report.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=swiftbotlabs_night-shift&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=swiftbotlabs_night-shift)

Built for the WeMakeDevs **Night Shift** hackathon (Dec 2026, prizes from Sonar and Future AGI).

## 1. Pull the plug yourself (about 2 minutes, no accounts, no keys)

```bash
npm ci
npm run plug-test
```

This runs a short shift on the bundled workload, **SIGKILLs the crew twice mid-step** (once while the Verifier is running, once while Tirion is working), restarts it the way systemd would, and checks the result:

```text
CRASH        previous supervisor pid 1120 stopped without finishing during step 4/6 verify of cycle 2
RESUME    c2 RESUMED cycle 2 from step 4/6 (verify) - steps 1-3 skipped, already done: scan, plan, fix (935ec18)
REDO      c2 [4/6 Verifier] verify was in flight at the crash; running it again - it checks its own effects first
...
PASS  resumed from the saved step (RESUMED ... from step k/6)
PASS  no finished work redone: every Night-Shift-Step trailer appears once on main
PASS  commits made before each kill kept their hashes
PASS  quality gate ended green (ERROR -> OK)
PLUG TEST PASSED
```

Keyless mode swaps Tirion and SonarQube Cloud for small scripted stand-ins (`src/keyless/`), so anyone can re-run it. Everything else (Omega workflow, checkpoints, supervisor, git effects, log) is the same code the overnight run uses.

## 2. The official overnight run

> **Worked 6 h 15 m unattended, 25 cycles, crashed 3x, resumed 3x from the saved step, 12 item(s) fixed, gate ERROR -> OK at 06:52Z.**
> (the morning report's own headline, 2026-12-18)

| | |
|---|---|
| Unattended | 04:05:40Z -> 10:20:40Z on 2026-12-18, no human input (Tirion runs with `--prompt-permission-mode fail-on-ask`) |
| Pulled the plug | 3 `kill -9`s pre-armed at random times before the start; they fired at 04:50:43Z (cycle 4, mid-fix), 08:20:42Z and 08:50:42Z |
| Resumed | 3 of 3, back at work 10-19 s after each kill, from the saved step (`RESUMED cycle 4 from step 3/6 (fix) - steps 1-2 skipped`); no `Night-Shift-Step` trailer appears twice on `main` |
| Work done | 12 items fixed, each by Tirion on the first attempt: 4 failing tests, 3 bugs, 2 vulnerabilities, 3 coverage gaps |
| Quality gate (patient repo) | ERROR -> **OK at 06:52:21Z**: reliability C -> A, security D -> A, new-code coverage 55.8% -> 83.7% |
| Raw log | [`runs/night-20261218-0405/`](runs/night-20261218-0405/): `run-night-20261218-0405.log` and `.jsonl`, copied unedited, with SHA-256 sums |
| Morning report | [`morning-night-20261218-0405.md`](runs/night-20261218-0405/morning-night-20261218-0405.md) |
| Tirion sessions | [`runs/night-20261218-0405/tirion/`](runs/night-20261218-0405/tirion/): every session's jsonl stream and stderr |
| Crew code that ran | commit `743e477` |
| Cost | $0: free hosted model ([docs/TIRION-SETUP.md](docs/TIRION-SETUP.md)) |

After the gate turned green the crew kept its cycle every 15 minutes, found nothing new, and watched `main` until the
end of the shift; two of the three kills landed in that quiet stretch.

**How the night was set up.** The patient starts from a clean first version, which SonarQube Cloud analyses as the
baseline. Then one "end of day" commit lands on `main`: a day of feature work (menu board, happy hour, tips, receipt
tokens and fingerprints, splitting the tab, tab lookup) with real problems in it. That commit is the night's new code:
SonarQube found 3 bugs and 2 vulnerabilities in it, 4 tests fail, and new-code coverage is 55.8%, so the gate starts
red (reliability C, security D). Nothing was added to the patient after that except by the crew.

During the night the patient's `origin` was a bare git repository on the same machine, and the crew uploaded an
analysis of every commit it shipped with the SonarQube scanner CLI (with lcov coverage from `node --test`). After the
night the full history was pushed unchanged to GitHub, so every commit hash in the log can be checked there.

The crew and its chaos runner ran as one systemd user service inside a bubblewrap sandbox (internet only, no access
to the host's other services). The chaos runner sends `kill -9` to the crew only while it is inside a working step
(fix, verify, ship or gate), so each kill lands mid-work; systemd then restarts the service.

## 3. How resume works

- **One Omega workflow per cycle, one step per crew role.** Omega takes a checkpoint after every superstep; the crew writes it to disk (temp file, fsync, rename, fsync dir) **before the next step starts** (`src/engine/omega.ts`).
- **On restart** the supervisor reads the saved checkpoint and calls `AgentWorkflowRunner.resume`: finished steps are not run again, and the log says so in one line: `RESUMED cycle 7 from step 4/6`.
- **The step in flight at the kill runs again, and is idempotent.** Every effect checks before it acts: every crew commit carries a `Night-Shift-Step: <cycle>/fix` trailer; the Fixer looks for it before calling Tirion, the Shipper checks `main` and `origin/main` before merging or pushing. So a kill between "commit" and "checkpoint" costs a few seconds, not a duplicate commit.
- **Between cycles** the shift state (`state/shift.json`) records cycles done and the next start time, so a kill while idle repeats nothing.
- **systemd** (`deploy/nightshift.service`): `Restart=on-failure`, `RestartSec=5`, `KillMode=control-group` (Tirion children die with the crew), `ExecStopPost` records how the process ended, which is where `CRASH ... exit killed/KILL` comes from. With `loginctl enable-linger` the crew comes back after a **VM reboot**; `deploy/reboot-recover.sh` is a cron fallback.
- **A lock** (`state/lock.json`) stops two supervisors running one shift, and is how a restart knows the last one died. It carries a per-process run id, not just a pid: in a fresh pid namespace (a sandbox or a container) every restart gets the same low pid again.
- **A cycle that keeps failing** (SonarQube down, provider out of quota) is retried from its checkpoint 3 times, two minutes apart, then set aside; the shift goes on.

## 4. Quality you can trust

- Tirion works on a branch; the **Verifier** runs the tests on it, and nothing ships with a new failing test.
- The **Gatekeeper** waits for SonarQube Cloud to analyse the exact pushed commit, reads the quality gate, and **reverts its own push if the push turned the gate red**.
- This repository itself is analysed by SonarQube Cloud with the default **Sonar way** gate, passing on `main` (badge above).

## 5. The crew

| Step | Role | Does |
|---|---|---|
| 1/6 | Dispatcher | reads SonarQube Cloud issues, hotspots and the gate, and runs the tests |
| 2/6 | Planner | picks the most severe open item that has attempts left |
| 3/6 | Fixer | has **Tirion** fix the item on a branch (headless, no questions allowed) and commits it with the step id |
| 4/6 | Verifier | runs the tests on the fix branch; no new failures allowed |
| 5/6 | Shipper | fast-forwards `main` and pushes, only if the Verifier passed |
| 6/6 | Gatekeeper | waits for the analysis of the push, reads the gate, rolls back a regression |

At the end of the shift the crew writes `reports/morning-<shift>.md` from its own log.

The Planner works the most severe item first: failing tests, then bugs, vulnerabilities and hotspots, then code smells, then coverage gaps (for those Tirion writes tests; when a new test exposes a real bug, it keeps the test and fixes the bug).

The workload is [`night-shift-patient`](https://github.com/swiftbotlabs/night-shift-patient), a small bar-tab ledger **seeded on purpose** with real problems so its gate starts the night red. A copy of both commits is in `fixtures/patient-night/` (`base/` = the clean first version, `day/` = the end-of-day commit). The keyless plug test uses its own smaller seed, `fixtures/patient-seed/`.

## 6. Run it live

```bash
npm ci
cp deploy/nightshift.env.example /srv/nightshift/nightshift.env   # set the SonarQube project, scanner, TIRION_BIN
deploy/install.sh /srv/nightshift/nightshift.env
deploy/start-night.sh /srv/nightshift/nightshift.env 2              # doctor, arm 2 chaos kills, start
node src/cli.ts status                                               # what it is doing now
```

Needs Node >= 22.18, git, the Tirion CLI with a model set up ([docs/TIRION-SETUP.md](docs/TIRION-SETUP.md)), the SonarQube scanner CLI, and a SonarQube Cloud project with an analysis token (`SONAR_TOKEN` in the environment).

## 7. Tools

- **Tirion** (Sonar): the crew's hands: every fix in the overnight run is made by Tirion headless, on a free hosted Qwen model.
- **Omega** (Future AGI), `@future-agi/omega-core` 1.4.2: the crew's workflow, checkpoints and resume.
- **SonarQube Cloud** + the scanner CLI: issues, hotspots, coverage and the quality gate, for the patient and for this repository.
- Other AI tools used (listed as the rules require): Claude Code (Anthropic) helped write the harness (this repository). It took no part in the overnight run: there, every code change was made by Tirion.

MIT licence.
