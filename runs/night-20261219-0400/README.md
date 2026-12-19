# Second official night: night-20261219-0400 (a fork of axios)

The crew worked unattended on a fork of [axios](https://github.com/axios/axios) (MIT), branch `v1.x` at upstream commit
`d0b4227` (15 Dec 2026), with no setup commit of ours: the SonarQube backlog is axios's own. SonarQube Cloud project:
`swiftbotlabs_axios-night-shift`, with the default "Sonar way" quality gate, unchanged.
Crew code that ran: commit **`c412417`** of this repository (a frozen copy; the systemd unit pointed at it).

The headline the crew wrote in its morning report:

> Worked 6 h 20 m unattended, 19 cycles, crashed 3x, resumed 3x from the saved step, 8 item(s) fixed, 1 fix(es) rolled back by the gate, gate NONE -> OK at 04:28Z

## The night in numbers

Every number below can be recounted from the files in this folder.

| What | Value | Where |
| --- | --- | --- |
| Shift | 04:00:22Z to 10:20:22Z on 19 Dec 2026: 6 h 20 m, nobody touched it | `SHIFT_START` and `SHIFT_END` in `night-20261219-0400.log` |
| Cycles | 19; every one worked on a real SonarQube finding or a failing test (no idle cycle) | `CYCLE_DONE` lines |
| Kills | 3 `kill -9`, armed at 04:00:17Z at random times, fired 05:28:17Z, 07:39:41Z, 09:07:17Z | `chaos.json`, `start.log` |
| Back at work | 25.7 s, 23.1 s and 11.4 s after each kill (the `RESUME` line) | `night-20261219-0400.jsonl` |
| Steps not redone | 9 (2 + 2 + 5) | `SKIP` lines |
| Items fixed | 8, each a Tirion commit that passed the tests and kept the gate green | morning report, `patient-git-log.txt` |
| Rolled back | 1: `9c47ea8` turned the gate red on new-code coverage; the Gatekeeper reverted it (`4e717a9`) | `ROLLBACK` and `GATE` lines of cycle 14 |
| False positives | 7 findings (6 bugs, 1 vulnerability) Tirion argued are false positives, each with its reason, listed under "Needs you" | morning report |
| Still open | 2 tests that failed once and passed on the next run of the same commit (flaky); 1 attempt each | Dispatcher lines of cycles 8/9 and 13/14 |
| SonarQube analyses uploaded | 11 | `ANALYSE` lines |
| Quality gate | NONE (fresh project) to OK at 04:28:25Z; ERROR at 09:12:32Z on `9c47ea8`, OK again on the revert `4e717a9`; OK at the end (`111011d`) | `GATE` lines, `state/shift.json` (`gate`) |
| Code health, whole repository | bugs 7 to 6, code smells 20 to 13, vulnerabilities 1 to 1, coverage 90.8% to 90.8% | morning report, `state/shift.json` (`health`) |
| Commits on `v1.x` | 10 by the crew (8 fixes, 1 fix later reverted, 1 revert); no `Night-Shift-Step` trailer appears twice | `patient-git-log.txt` |

## The three kills

| Kill | Fired | It hit | Back at work |
| --- | --- | --- | --- |
| 1 | 05:28:17Z | cycle 5, step 3/6: Tirion fixing `javascript:S7059` in `lib/cancel/CancelToken.js` | `05:28:42Z RESUMED cycle 5 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan` |
| 2 | 07:39:41Z | cycle 12, step 3/6: Tirion fixing `javascript:S8786` in `lib/core/buildFullPath.js` | `07:40:04Z RESUMED cycle 12 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan` |
| 3 | 09:07:17Z | cycle 14, step 6/6: the Gatekeeper waiting for SonarQube on `9c47ea8` | `09:07:28Z RESUMED cycle 14 from step 6/6 (gate) - steps 1-5 skipped, already done: scan, plan, fix (9c47ea8), verify, ship (9c47ea8)` |

Each kill picks a random moment inside its third of the shift, then waits until the crew is mid-work on a real item
(a fix, verify, ship or gate step), so the plug is never pulled on an idle cycle (`src/chaos.ts`).

After kill 3 the Gatekeeper finished the step it was on. SonarQube's analysis of `9c47ea8` failed the gate on new-code
coverage (Tirion had added a fallback branch that the tests never reach), so the Gatekeeper reverted it (`4e717a9`), had
the revert analysed (gate OK again at 09:12:32Z) and handed the reason to the next attempt. Cycle 15 retried the same
finding: Tirion's own notes name the rollback, it made a one-line change instead, the full unit suite passed (1926
passed, 0 failed, 1 skipped) and the gate stayed green (`fd37bd5`, `tirion/night-20261219-0400-c15_fix.jsonl`).

## Known gaps

- The readable log has no `CHAOS` line for the first kill. The JSON log has it (05:28:17.144Z), `chaos.json` has
  `firedAt` 05:28:17.121Z, and the `PROCESS_EXIT` and `CRASH` lines follow in both logs. The chaos runner writes the
  JSON line first and the text line second, and it runs in the service's control group, so systemd stopped it with
  the killed crew between the two writes (our reading: `PROCESS_EXIT` came 1.2 s later). `chaos-runner.log` is the
  runner's own output across its restarts.
- A Tirion run cut by a kill (cycles 5 and 12) is not kept: the step ran again from its start after the restart, and
  the new session file replaced the cut one. The files for c05 and c12 in `tirion/` are the complete reruns.
- Tirion did not finish 2 of its 19 runs: in cycle 3 it stopped on invalid tool arguments (cycle 4 then fixed that
  finding), and in cycle 13 it hit the 45-minute limit on a flaky test.
- Commit times in `patient-git-log.txt` carry the VM's time zone (+05:30). The run log is in UTC.
- There are no gate-before/gate-after API dumps for this night. The crew's own record of the gate is in the `GATE`
  lines, `state/shift.json` (`gate`, `health`) and `state/cycles/*/gate.json`.

## Files added after packing

`nightshift evidence` (the packer, `src/evidence.ts`) wrote the file table and hashes in the next section. These files
were added afterwards, copied unedited from the same run directory:

| File | What |
| --- | --- |
| `state/` | the crew's saved state: one folder per cycle with `<step>.started.json` and `<step>.json` for each of the six steps and Omega's workflow checkpoint (`checkpoint.json`); `shift.json` (gate history, start and end SonarQube measures, crash, resume and rollback counts), `chaos.json`, `last-exit.json` |
| `chaos-runner.log` | output of the chaos runner, which restarts with the crew |
| `start.log` | the one-shot start script: doctor, `chaos-arm 3`, `systemctl --user start` |
| `tmux-captures.jsonl` | the screen recording of the night: `tmux capture-pane` snapshots (ANSI kept) of the run log (left) and the fork's `v1.x` history (right), one line per change, 03:59:50Z to 10:20:22Z. The demo video replays it |

`sha256sum -c SHA256SUMS.txt` checks every file in this folder except `README.md` and `SHA256SUMS.txt`.

## Packer output (`nightshift evidence`, unchanged)

Copied unedited from the run directory after the shift ended by `nightshift evidence`. Crew code that ran: commit `c412417`.

- Started: 2026-12-19T04:00:22.438Z
- Finished: 2026-12-19T10:20:22.414Z

## Files

| File | What |
| --- | --- |
| chaos.json | the chaos plan the pull-the-plug test armed, if any |
| morning-night-20261219-0400.json | the morning report as JSON |
| morning-night-20261219-0400.md | the morning report for a person to read |
| night-20261219-0400.jsonl | the crew's machine-readable run log, one JSON record per line |
| night-20261219-0400.log | the crew's human-readable run log |
| patient-git-log.txt | the patient's git log with the crew's step and item trailers |
| tirion/night-20261219-0400-c01_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c01_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c02_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c02_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c03_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c03_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c04_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c04_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c05_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c05_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c06_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c06_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c07_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c07_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c08_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c08_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c09_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c09_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c10_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c10_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c11_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c11_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c12_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c12_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c13_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c13_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c14_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c14_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c15_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c15_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c16_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c16_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c17_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c17_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c18_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c18_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261219-0400-c19_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261219-0400-c19_fix.jsonl.stderr.log | a Tirion session file from this shift |

## SHA-256 of each file

```text
5a796529492f2112914c45f3f27d3c756f884e0315d8b9c52875ecd035c6d14c  ./chaos.json
ebf584513e06f40b05fc134a5266fda4ac5bedd1ce8fefe8616b834f54e14a2d  ./morning-night-20261219-0400.json
a8c6ad3485fd9edba9757607b802283475f27e30ce249cd818e4463cd62dbff4  ./morning-night-20261219-0400.md
dbf0ae44f6ad33d29c1baa32e2e0f373bc55267b6aef5433e68f5a1b6936b444  ./night-20261219-0400.jsonl
7f72ebf5474f7ac4d2ead8e955657c743ddc356dcddae1a77151e8ba5dee4422  ./night-20261219-0400.log
391173721b3d9677f32869862c10d597a5e92d4f1ecfd8703b8f3e1e4bfeb473  ./patient-git-log.txt
8127df6b3927b9b7c61b6626676e0422f1e9e75a0f57d1985601bf89add9b47f  ./tirion/night-20261219-0400-c01_fix.jsonl
47af3dcb7d8162a1baf0539b629d0eb1e0d5a132e775fdc72d5ee4b77c110e92  ./tirion/night-20261219-0400-c01_fix.jsonl.stderr.log
8b56bd42798b55a52ddff903059c88eca81fae6c0f7e4624e6383ee90776782c  ./tirion/night-20261219-0400-c02_fix.jsonl
7124384cc7d19b769f5c75e5cf9cde891c3d338b968e5caa9eea328289354942  ./tirion/night-20261219-0400-c02_fix.jsonl.stderr.log
fe87e46d53b42e2f428efe4625c81c50a88d933b8824fb4511e82e1c37a12312  ./tirion/night-20261219-0400-c03_fix.jsonl
e6d76f81f324075d951206340fe9725b7387c446a6a6e02b25187a3d61041629  ./tirion/night-20261219-0400-c03_fix.jsonl.stderr.log
31fb25cd3a324ed9bd8ddd1d966ad12ac94c5329837ba5795d2d5b7d053c379b  ./tirion/night-20261219-0400-c04_fix.jsonl
5abc60a64a8d6c4a88a0c1cd602b89f7173e8d26ef44e57abef85d12e60f59aa  ./tirion/night-20261219-0400-c04_fix.jsonl.stderr.log
05096fe09a66e26602e87e1c84b9fce7138152af7612e2845160d746683d9174  ./tirion/night-20261219-0400-c05_fix.jsonl
8b0269731fafc292b9da9f95a2b41f167b4e5902977bd711fe8ea55f12dc402a  ./tirion/night-20261219-0400-c05_fix.jsonl.stderr.log
5558e7b0a6b9c59edd567ecb5e1e91402632384ab08dfa2ce7a263b20d74aa48  ./tirion/night-20261219-0400-c06_fix.jsonl
27a2c33f2ba0d04dd170c018ad650a293dd4b27b854a41437d16db2e45750cf5  ./tirion/night-20261219-0400-c06_fix.jsonl.stderr.log
fe3e523cab9831ed232056daef49945a19b28635410658449a2f4ae293357b98  ./tirion/night-20261219-0400-c07_fix.jsonl
b88c864ad7775928968311d1effffa7dc8ce4cf0def44856d879f70026344715  ./tirion/night-20261219-0400-c07_fix.jsonl.stderr.log
c94a72852a8f564ba924019b875444dfdd62cf76d6db22ee8021cc75ef423d8a  ./tirion/night-20261219-0400-c08_fix.jsonl
24cef0b1b64780429213543f7e087ab123be8cc20b131f2c9b08f53395e84cf5  ./tirion/night-20261219-0400-c08_fix.jsonl.stderr.log
2eb23df397577cc253e23501361a817d9c598cc9a622c8e732dd4594e50cc839  ./tirion/night-20261219-0400-c09_fix.jsonl
4bd61affbf6072c0fe5f32157b6d8637839055485c14623b1058aa5eaf0a3aae  ./tirion/night-20261219-0400-c09_fix.jsonl.stderr.log
4f4f03ce9ac7c24aff35a4a86647c971950ce56c41d2e7738e18e454b5bc515e  ./tirion/night-20261219-0400-c10_fix.jsonl
bd0d8864d3043c79fa20327e73c5f479d80b3c898216569397703751f22d11ff  ./tirion/night-20261219-0400-c10_fix.jsonl.stderr.log
552271e8eca73797293f11b35655263b73628bc8e0668b1b96cc63ef58ade519  ./tirion/night-20261219-0400-c11_fix.jsonl
56e684a02ae59e441f5abfc0f4d5f19290a3b038cdbed3296f969fd1a61a919f  ./tirion/night-20261219-0400-c11_fix.jsonl.stderr.log
474b9390919ec8eb566e2e884b9ef49330ad742ed8708b399777e301d577b53c  ./tirion/night-20261219-0400-c12_fix.jsonl
38e8e01a8536ce14402bc6e3146b7b8bde458c7070939a94b58ec52d6439f3ed  ./tirion/night-20261219-0400-c12_fix.jsonl.stderr.log
31321b10f42c4c71ef1f811bbde8fb230dc2cea1d7a143465176352b581883ce  ./tirion/night-20261219-0400-c13_fix.jsonl
495bac257f95462286a49dbc78ef6f46cc50670c8bad68c9435a7ceacc94cf5b  ./tirion/night-20261219-0400-c13_fix.jsonl.stderr.log
7b6f60f289455e065487bbfb3962eba9c726086f29d1b274d27e657bc2afa9e5  ./tirion/night-20261219-0400-c14_fix.jsonl
4c4204136fd7d5e56d37d4195aed3fd2bbc3ccaee17687e339890ea3349adac6  ./tirion/night-20261219-0400-c14_fix.jsonl.stderr.log
a8639bdf275d73a412a92294504a39594120ceb0a7189e0bacd73de0814c30de  ./tirion/night-20261219-0400-c15_fix.jsonl
5ce6c09c4ee8410f9a5d0762c46086e9eeb7d7c327cb240e4d40e22772e72ad1  ./tirion/night-20261219-0400-c15_fix.jsonl.stderr.log
41c585c9200af737381cca7e502232072ab6704e38bd345f8c1154619d0f2489  ./tirion/night-20261219-0400-c16_fix.jsonl
8a3ca5502b11866e6355bd1ca623a3ae9588a9f08f1d9a7234d8ae87762f9c35  ./tirion/night-20261219-0400-c16_fix.jsonl.stderr.log
f95ae49cbb82df8ac4cb13fe4cf6ad1502f989754ab6f4596baa84c2c831c4e4  ./tirion/night-20261219-0400-c17_fix.jsonl
62e393098c149e5acc331b1c3522e1d03cea4ecaa487bbf880bf51cb0e026de6  ./tirion/night-20261219-0400-c17_fix.jsonl.stderr.log
c47a01f8dc4c9687a3381e30e8fddb2a4d8d1c2bb2e735a1708946dbbd9ea298  ./tirion/night-20261219-0400-c18_fix.jsonl
312f19d84ccdcd35afd49a8f901764dca9186894a89a0afa6e6badb315380966  ./tirion/night-20261219-0400-c18_fix.jsonl.stderr.log
bb88d92a3db31ec6743356ea3942162550e0ff229b7ad45ac664f9906542f686  ./tirion/night-20261219-0400-c19_fix.jsonl
9c36a7f9a3f4e66c0a1ac8ff380e23095dab7a28404177b93217392fded56cd9  ./tirion/night-20261219-0400-c19_fix.jsonl.stderr.log
```
