# Night Shift

**A crew of Omega agents that works a real repository's SonarQube backlog overnight with Tirion, reverts its own push when the gate turns red, survives being unplugged, and leaves a morning report.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=swiftbotlabs_night-shift&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=swiftbotlabs_night-shift)

Quality gate (Sonar way, unchanged) on `main` of this repository: [swiftbotlabs_night-shift](https://sonarcloud.io/summary/new_code?id=swiftbotlabs_night-shift&branch=main). The axios fork's project is [swiftbotlabs_axios-night-shift](https://sonarcloud.io/summary/new_code?id=swiftbotlabs_axios-night-shift): green at the end of the axios night of 19 Dec ([saved answers and screenshot](runs/sonarcloud-2026-12-19/)), and **red now**, since the third night of 22 Dec, which [ended red](#4-the-third-night-ended-red).

Built for the WeMakeDevs **Night Shift** hackathon (Dec 2026, prizes from Sonar and Future AGI).

**Demo video:** https://youtu.be/UQb1mPObZs0 (2:40). It replays the screen recording of the axios night below (`runs/night-20261219-0400/`), where every kill is one of that night's three pre-armed kills; then one of Tirion's own sessions rewriting a module of this crew, replayed from its stream with the session id on screen, and `git blame` before and after; then the plug test. Shot list and sources: [docs/DEMO-SCRIPT.md](docs/DEMO-SCRIPT.md).

## 1. A night on a real repository: axios

> **Worked 6 h 20 m unattended, 19 cycles, crashed 3x, resumed 3x from the saved step, 8 item(s) fixed, 1 fix(es) rolled back by the gate, gate NONE -> OK at 04:28Z**
> (the morning report's own headline, 19 Dec 2026)

The crew spent the night on a fork of [axios](https://github.com/axios/axios) (MIT), branch `v1.x` at upstream commit
`d0b4227`, with nothing added by us: axios's own code (6,987 lines by SonarQube's count), its own unit tests, and the
SonarQube backlog axios really has.

| | |
|---|---|
| Unattended | 04:00:22Z -> 10:20:22Z on 19 Dec 2026, no human input. 19 cycles, and every one worked on a real SonarQube finding or a failing test |
| Pulled the plug | 3 `kill -9`s, armed at 04:00:17Z for random times. Each one waits until the crew is mid-work: 05:28:17Z (cycle 5, Tirion mid-fix), 07:39:41Z (cycle 12, Tirion mid-fix), 09:07:17Z (cycle 14, the Gatekeeper waiting on SonarQube) |
| Resumed | 3 of 3, from the saved step, back at work 25.7 s, 23.1 s and 11.4 s after the kill. 9 finished steps were skipped, none redone, and no `Night-Shift-Step` trailer appears twice on `v1.x` |
| Fixed | 8 findings, each one a Tirion commit that passed the test suite and kept the gate green: a test file with no tests, a test with no assertion, an async call in a constructor, two regular expressions with super-linear backtracking, and three `parseInt`/`isFinite` globals |
| Rolled back | 1. Tirion's first fix for the regex in `lib/utils.js` turned the gate red (coverage on new code). The Gatekeeper read the red gate and reverted the fix at 09:10:02Z, then had the revert analysed (green again at 09:12:32Z). In the next cycle Tirion was told why, and fixed it with a one-line change |
| Flagged for a person | 7 findings (6 bugs, 1 vulnerability) that Tirion argued are false positives, each with its reason, are listed under "Needs you" in the morning report. The crew does not change working code to silence a finding |
| Left open | 2 tests that failed once and passed on the next run of the same commit (flaky) |
| Quality gate | Sonar way, unchanged. NONE (a fresh project) -> **OK at 04:28:25Z**. Red once: the analysis of the fix `9c47ea8` failed it (read just before the revert at 09:10:02Z); OK again on the revert `4e717a9` at 09:12:32Z, and OK at the end on `111011d`. Public API answers and a screenshot from 19 Dec: [`runs/sonarcloud-2026-12-19/`](runs/sonarcloud-2026-12-19/) |
| Code health, whole repository | bugs 7 -> 6, code smells 20 -> 13, coverage 90.8% (unchanged) |
| Raw evidence | [`runs/night-20261219-0400/`](runs/night-20261219-0400/): run log (`.log` and `.jsonl`), morning report, chaos plan, the saved state of every step, every Tirion session, the fork's git log and the screen recording, with a SHA-256 for every file |
| Crew code that ran | commit `c412417` |
| Cost | $0: a free hosted model ([docs/TIRION-SETUP.md](docs/TIRION-SETUP.md)) |

The three kills and what came after, from [the run log](runs/night-20261219-0400/night-20261219-0400.log):

```text
2026-12-19 05:28:42Z  RESUME       c5 RESUMED cycle 5 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan
2026-12-19 07:40:04Z  RESUME       c12 RESUMED cycle 12 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan
2026-12-19 09:07:28Z  RESUME       c14 RESUMED cycle 14 from step 6/6 (gate) - steps 1-5 skipped, already done: scan, plan, fix (9c47ea8), verify, ship (9c47ea8)
2026-12-19 09:10:02Z  ROLLBACK     c14 reverted 9c47ea8: it turned the SonarQube gate red
2026-12-19 09:12:32Z  GATE         c14 gate OK -> ERROR on 9c47ea8 (failed: new_coverage); rolled back; gate OK again on 4e717a9
```

The third kill hit while the Gatekeeper waited for SonarQube. The crew came back at step 6/6 and did not redo the
fix, the tests or the push. It finished waiting, saw the gate turn red, and rolled its own push back at 09:10:02Z. The
`GATE` line comes later, at 09:12:32Z, because the Gatekeeper writes it once, when its step ends: after the revert
was analysed and the gate read green again. The run folder's [README](runs/night-20261219-0400/README.md) lists every
number with the file it comes from, answers three questions about the log (this order, the missing `CHAOS` line of
the first kill in the readable log, and why the shift ended 5 minutes after its configured end), and lists the known
gaps. [`TIMELINE.md`](runs/night-20261219-0400/TIMELINE.md), generated from the two logs by `bin/timeline.py`, gives
every kill, resume, rollback and gate event with its line in both.

SonarQube Cloud project of the night: [`swiftbotlabs_axios-night-shift`](https://sonarcloud.io/summary/new_code?id=swiftbotlabs_axios-night-shift).
The third night reported into the same project, so the live page shows that night's red gate today. The project's quality gate and measures as the public API gave them on 19 Dec (gate OK, the same end values as the morning
report), with a screenshot of the summary page: [`runs/sonarcloud-2026-12-19/`](runs/sonarcloud-2026-12-19/).

## 2. Pull the plug yourself (about 2 minutes, no accounts, no keys)

```bash
npm ci
npm run plug-test
```

This runs a short shift on the bundled workload, **SIGKILLs the crew twice mid-step** (once while the Verifier is running, once while Tirion is working), leaves a stale `.git/index.lock` after the first kill (what git leaves when it is killed mid-write), restarts the crew the way systemd would, and checks the result:

```text
CRASH        previous supervisor pid 1120 stopped without finishing during step 4/6 verify of cycle 2
RESUME    c2 RESUMED cycle 2 from step 4/6 (verify) - steps 1-3 skipped, already done: scan, plan, fix (935ec18)
REDO      c2 [4/6 Verifier] verify was in flight at the crash; running it again - it checks its own effects first
...
PASS  resumed from the saved step (RESUMED ... from step k/6)
PASS  no finished work redone: every Night-Shift-Step trailer appears once on main
PASS  commits made before each kill kept their hashes
PASS  quality gate ended green (ERROR -> OK)
PASS  a Tirion session cut by the kill kept its partial stream
PASS  a stale git lock left by the kill was cleared on resume
PLUG TEST PASSED
```

The full output of a run from a clean clone of `e04a700`, the crew code after Tirion's rewrite of the core and the
commit all counts in section 9 are taken at (`npm ci && npm run plug-test`, 21 Dec 2026, all 8 checks passed), is in
[`runs/plugtest-20261221-e04a700.txt`](runs/plugtest-20261221-e04a700.txt). The same from a clean clone of `e0a5b8b`,
the crew code of 23 Dec (8 of 8): [`runs/plugtest-20261223-e0a5b8b.txt`](runs/plugtest-20261223-e0a5b8b.txt). Older runs, on the crew code of the
axios night (`c412417`) and after its fixes (`e3a2d0b`), are in `runs/` too.

Keyless mode swaps Tirion and SonarQube Cloud for small scripted stand-ins (`src/keyless/`), so anyone can re-run it. Everything else (Omega workflow, checkpoints, supervisor, git effects, log) is the same code the overnight runs use.

## 3. The first night: a seeded app

> **Worked 6 h 15 m unattended, 25 cycles, crashed 3x, resumed 3x from the saved step, 12 item(s) fixed, gate ERROR -> OK at 06:52Z.**
> (morning report, 18 Dec 2026, crew code `743e477`)

The first official night ran on [`night-shift-patient`](https://github.com/swiftbotlabs/night-shift-patient), a small
bar-tab app whose "end of day" commit we **seeded on purpose** with real problems: 4 failing tests, 3 bugs, 2
vulnerabilities and 55.8% coverage on new code, so its gate started red. Tirion fixed all 12 items, each on the first
attempt, and the gate turned green at 06:52:21Z (reliability C -> A, security D -> A, new-code coverage 83.7%). Raw
evidence: [`runs/night-20261218-0405/`](runs/night-20261218-0405/).

That night also showed what to change. After the gate went green the crew had nothing left to do for its last 3.5
hours, and two of the three kills landed in idle scan steps. So the chaos runner now waits until the crew is mid-work
on a real item (`172751f`), and the second night ran on a real repository with a backlog nobody planted.

## 4. The third night ended red

> **Worked 6 h 15 m unattended, 17 cycles, crashed 3x, resumed 3x from the saved step, 9 item(s) fixed, 1 fix(es) rolled back by the gate, gate OK -> ERROR**
> (morning report, 22 Dec 2026, crew code `e04a700`)

After Tirion rewrote the crew's core we gave it a full night on a fresh axios fork, with Tirion on another free model.
Resume held: three kills, back each time about 21 s later, nothing redone. The work did not hold, and we do not count
this night's fixes:

- In cycle 2 Tirion left a fragment in place of a real test file and reported that its check still failed. The file did
  not load any more and 50 tests were gone.
- Our **Verifier passed it**. It compared the names of failing tests and ignored a file that fails as a whole, the exit
  code and the timeout.
- With a broken test file the suite writes no coverage. The next change in `lib/` had 0% coverage and turned the gate red
  at 02:53Z. The Gatekeeper reverted that change, but the broken file stayed, and so did the red gate.

The morning report said it in its first line. Tirion closed the hole the next morning (`cb06143`, `e0a5b8b`): the Verifier
now fails closed. We ran the old and the new rule on the real commits: the old one passes both bad commits of that night, the new
one blocks both and still passes the axios night's fix of the same finding. The same hole had let one bad fix through in
the [rehearsal of 21 Dec](runs/rehearsal-20261221-0754/). The axios night is not affected: its last commit, tested again
on 23 Dec, passes all 1,926 tests with 1 skipped. Cause, numbers, raw logs and the re-check:
[`runs/night-20261222-0000/`](runs/night-20261222-0000/).

## 5. How resume works

- **One Omega workflow per cycle, one step per crew role.** Omega takes a checkpoint after every superstep; the crew writes it to disk (temp file, fsync, rename, fsync dir) **before the next step starts** (`src/engine/omega.ts`).
- **On restart** the supervisor reads the saved checkpoint and calls `AgentWorkflowRunner.resume`: finished steps are not run again, and the log says so in one line: `RESUMED cycle 14 from step 6/6 (gate) - steps 1-5 skipped`.
- **The step in flight at the kill runs again, and is idempotent.** Every effect checks before it acts: every crew commit carries a `Night-Shift-Step: <cycle>/fix` trailer; the Fixer looks for it before calling Tirion, the Shipper checks the branch and its remote before merging or pushing. So a kill between "commit" and "checkpoint" costs a few seconds, not a duplicate commit.
- **Between cycles** the shift state (`state/shift.json`) records cycles done and the next start time, so a kill while idle repeats nothing.
- **systemd** (`deploy/nightshift.service`): `Restart=on-failure`, `RestartSec=5`, `KillMode=control-group` (Tirion's processes die with the crew), `ExecStopPost` records how the process ended, which is where `PROCESS_EXIT ... exited/137` comes from. With `loginctl enable-linger` the crew comes back after a **VM reboot**; `deploy/reboot-recover.sh` is a cron fallback.
- **A lock** (`state/lock.json`) stops two supervisors running one shift, and is how a restart knows the last one died. It carries a per-process run id, not just a pid: in a fresh pid namespace (a sandbox or a container) every restart gets the same low pid again.
- **Stale git locks**: after a crash the crew removes the lock files a killed git run left in the patient repo
  (`index.lock`, `refs/**/*.lock`), so the resumed cycle's git commands work. Added after the axios night, by Tirion
  (`4a3ef7e`), when a plug test run hit it.
- **A cycle that keeps failing** (SonarQube down, provider out of quota) is retried from its checkpoint 3 times, two minutes apart, then set aside; the shift goes on.

## 6. Quality you can trust

- Tirion works on a branch; the **Verifier** runs the tests on it. Nothing ships with a new failing test, and since
  `cb06143` nothing ships when the run times out, a test file does not load or fewer tests pass than on main (section 4
  says why).
- The **Gatekeeper** waits for SonarQube Cloud to analyse the exact pushed commit and reads the quality gate. **If the push turned a green gate red it reverts the push**, has the revert analysed, keeps the red moment in the gate history, and tells the next attempt why its fix was rolled back. The axios night shows all of it (cycles 14 and 15). It does not judge a push onto a gate that is already red; on the third night that let more changes through.
- Tirion may answer that a finding is a **false positive**, with its reason. The crew then stops working that finding and lists it under "Needs you" for a person, instead of bending working code to please the analyser. Since `2cb78bb` each item there has the SonarQube finding, the flagged line, a link to it (`NIGHTSHIFT_CODE_URL`) and Tirion's whole reason; the axios night's report, regenerated that way from its saved state with the raw original unchanged: [`morning-report-regenerated.md`](runs/night-20261219-0400/morning-report-regenerated.md).
- Tirion streams each session straight into its own file (`<cycle>_fix.jsonl`, then `.attempt-2.jsonl`, and so on;
  created exclusively, never overwritten), so a session cut by a kill or a stalled stream keeps what it wrote. This was
  added after the axios night, by Tirion (`4180955`); `test/tirion-stream.test.ts` and the plug test check it.
- The night projects and this repository use SonarQube Cloud's default **Sonar way** gate, unchanged. This repository passes it on `main` (badge above). The gate status and measures of all three projects, as the public API returned them on 19 Dec 2026, with SHA-256 sums: [`runs/sonarcloud-2026-12-19/`](runs/sonarcloud-2026-12-19/).

## 7. The crew

| Step | Role | Does |
|---|---|---|
| 1/6 | Dispatcher | reads SonarQube Cloud issues, hotspots and the gate, and runs the tests |
| 2/6 | Planner | picks the most severe open item that has attempts left |
| 3/6 | Fixer | has **Tirion** fix the item on a branch (headless, it never waits for a person) and commits it with the step id |
| 4/6 | Verifier | runs the tests on the fix branch; blocks a new failure, a test file that does not load, a timeout or a drop in passing tests |
| 5/6 | Shipper | fast-forwards the branch and pushes, only if the Verifier passed |
| 6/6 | Gatekeeper | waits for the analysis of the push, reads the gate, rolls back a regression |

At the end of the shift the crew writes `reports/morning-<shift>.md` from its own log: the headline, "Needs you", a
code health table (SonarQube measures of the whole repository at the start and the end), what happened overnight, every
work item and the gate history. `nightshift evidence <outDir> <crewCommit>` then packs the run log, the morning report,
the chaos plan, the Tirion sessions and the patient's git log into one folder with a SHA-256 for every file.

The Planner works the most severe item first: failing tests, then bugs, vulnerabilities and hotspots, then code smells,
then coverage gaps (for those Tirion writes tests; when a new test exposes a real bug, it keeps the test and fixes the
bug).

## 8. Run it live

```bash
npm ci
cp deploy/nightshift.env.example /srv/nightshift/nightshift.env   # set the SonarQube project, scanner, TIRION_BIN
deploy/install.sh /srv/nightshift/nightshift.env
deploy/start-night.sh /srv/nightshift/nightshift.env 2              # doctor, arm 2 chaos kills, start
node src/cli.ts status                                               # what it is doing now
```

Needs Node >= 22.18, git, the Tirion CLI with a model set up ([docs/TIRION-SETUP.md](docs/TIRION-SETUP.md)), the
SonarQube scanner CLI, and a SonarQube Cloud project with an analysis token (`SONAR_TOKEN` in the environment). For a
real repository, set its test and coverage commands (`NIGHTSHIFT_TEST_ARGV`, `NIGHTSHIFT_COVERAGE_ARGV`, TAP output),
its source dirs (`NIGHTSHIFT_SOURCE_DIRS`) and the scanner arguments (`NIGHTSHIFT_SCANNER`); the axios night's values
are in [docs/TIRION-SETUP.md](docs/TIRION-SETUP.md).

## 9. Built with

- **Tirion** (Sonar) is the main tool, on both sides of the crew.
  - **It does the fixing.** On the axios night it ran 19 times, headless, one session per cycle, and made every change to
    the fork (session logs in `runs/night-20261219-0400/tirion/`).
  - **It built most of the crew.** By `git blame` at `e04a700` (the end of the core rewrite), Tirion's commits
    last wrote **2,056 of the 3,366 lines in `src/` (61.1%)**, and 30 of the 38 commits that change code are Tirion's,
    the last 30 in a row. The two code commits since, the Verifier fix `cb06143` and `e0a5b8b`, are Tirion's too. Claude Code wrote the first version; on 21 Dec Tirion rewrote the core headless from written
    specs ([`docs/specs/`](docs/specs/)), one module per session, with the 60 tests it had then and the plug test as the bar
    (before: 29.7% at `b26546c`). Every rewrite session, including the 7 of 16 that did not finish, is in
    [`evidence/tirion-crew/`](evidence/tirion-crew/) with its prompt and stream. Split per module:
    [docs/WHO-WROTE-WHAT.md](docs/WHO-WROTE-WHAT.md).
- **Omega** (Future AGI), `@future-agi/omega-core` 1.4.2, runs the crew. Each cycle is one `AgentWorkflowRunner`
  workflow with six steps. Omega checkpoints after every step, and `AgentWorkflowRunner.resume` continues from the saved
  checkpoint after a kill. The checkpoints of the axios night are in `runs/night-20261219-0400/state/cycles/`.
- **SonarQube Cloud** with the scanner CLI keeps score. The Dispatcher reads issues, hotspots and the gate through the
  Web API. The crew uploads an analysis of every commit it ships, with lcov coverage, and the Gatekeeper waits for the
  analysis of that exact commit. The gate is the default Sonar way, unchanged, on the night projects and on this
  repository.
- **Models** (all free tiers, no card): the first two nights and the core rewrite ran Tirion on Qwen
  `qwen/qwen4-35b-a3b` on NVIDIA's hosted endpoint. From 21 Dec that endpoint answered only "rate limited", so the
  rehearsal and the third night ran Tirion on Z.ai's free `glm-4.5-flash` ([docs/TIRION-SETUP.md](docs/TIRION-SETUP.md)).
  Every session stream records the model it ran.
- Node.js and systemd.
- Other AI tools used (listed as the rules require):
  - **Claude Code** (Anthropic) wrote the first version of this harness (`cd51480` and the 7 code commits before
    `10e5e55`), the module specs in `docs/specs/`, the docs, the evidence tools in `bin/` and the demo video. It took
    no part in the nights, where every code change was made by Tirion.
  - The models Tirion ran on: **Qwen `qwen/qwen4-35b-a3b` on NVIDIA NIM** (NVIDIA's free hosted endpoint; nights 1
    and 2 and the core rewrite) and **Z.ai GLM `glm-4.5-flash`** (free tier; the rehearsal and night 3).
  - **Kokoro** (`af_heart`, Apache-2.0), a local text-to-speech voice, for the demo video's narration.

MIT licence.
