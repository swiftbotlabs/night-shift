# Third night: night-20261222-0000 (the axios fork again). It ended red

**This night is not one we count as a success.** The crew survived its three kills, but it shipped a broken test file in
cycle 2, the quality gate went red at 02:53Z and it stayed red until the end. The cause was a hole in our own Verifier.
Tirion closed it the next morning (`cb06143`, `e0a5b8b`). The night our claims rest on is
[`runs/night-20261219-0400/`](../night-20261219-0400/).

The crew's own morning report said so in its first line:

> Worked 6 h 15 m unattended, 17 cycles, crashed 3x, resumed 3x from the saved step, 9 item(s) fixed, 1 fix(es) rolled back by the gate, gate OK -> ERROR

Same workload as the second night (axios `v1.x` at `d0b4227`, started afresh), the same SonarQube Cloud project
(`swiftbotlabs_axios-night-shift`, Sonar way, unchanged). New: the crew's core as Tirion rewrote it (crew commit
`da7dcb2`, code identical to `e04a700`), and Tirion on Z.ai's free `glm-4.5-flash` instead of Qwen.

## What happened

| What | Value | Where |
| --- | --- | --- |
| Shift | 00:00:21Z to 06:15:22Z on 22 Dec 2026, nobody touched it; 17 cycles | `SHIFT_START`, `SHIFT_END`, `CYCLE_DONE` lines |
| Kills | 3 `kill -9`, armed at 00:00:16Z: 00:38:29Z (cycle 2, Tirion mid-fix), 03:12:50Z (cycle 7, Tirion mid-fix), 04:59:42Z (cycle 13, the Gatekeeper waiting for SonarQube) | `chaos.json` |
| Resumed | 3 of 3 from the saved step, 20.8 s, 20.6 s and 20.7 s after the kill; 9 finished steps skipped; no `Night-Shift-Step` trailer twice | `RESUME`, `SKIP` lines, `patient-git-log.txt` |
| Quality gate | OK until cycle 5. Red at 02:53Z on `287ba5e` (new-code coverage), reverted at once, **still red on the revert and until the end** | `GATE`, `ROLLBACK` lines, `state/shift.json` |
| "Fixed" by the crew's count | 9. We do not claim them: the one of cycle 2 is wrong (below), and the 7 shipped after 02:53Z went in while the gate was already red, so the gate could not judge them | morning report |
| Coverage, whole repository | 90.8% to 0.0%: no coverage report could be written any more (below) | morning report, "Code health" |

## Why it ended red

1. **Cycle 2, `javascript:S2187` in `tests/unit/adapters/formBodyLength.test.js`.** SonarQube says the file has no
   tests; it calls a shared list of cases. Tirion's session ended "incomplete" and left a fragment in place of the file:
   wrong import paths, no test. The file no longer loads, and 50 of axios's 1,923 passing tests were gone (`7e5c837`).
   Tirion said so itself: "The check `npx vitest run --project unit tests/unit/adapters/formBodyLength.test.js` still
   fails" (`tirion/night-20261222-0000-c02_fix.attempt-6.jsonl.stderr.log`). The crew left that to its Verifier.
2. **The Verifier let it through.** vitest exited with 1 and printed
   `not ok 840 - tests/unit/adapters/formBodyLength.test.js`. The Verifier compared only the names of failing *tests*
   with those on main. It dropped names that are whole files, and it ignored the exit code. So it logged "tests ok".
3. **No coverage from then on.** vitest writes no coverage report when a test file fails. SonarQube Cloud's own history
   of the project has 90.8% at 00:01Z and 0.0% from the analysis of `7e5c837` (01:13Z) on. The gate stayed OK while only
   test files changed. The first change in `lib/` (cycle 5) had 0% coverage, and the gate turned red. The revert could not
   turn it green, because the broken test file was still there. The crew had the signal and did not use it: from cycle 3
   on, every `state/cycles/*/scan.json` has `"testsPassed": false` with no failing test named.
4. **Cycle 5 showed the same hole again.** Tirion's change made the whole suite hang, and Tirion reported again that its
   check still failed. The 300 s limit ended the test run, and the Verifier logged "tests ok" after 300.1 s.
5. **After that the crew kept shipping onto a red branch.** The Gatekeeper reverts a push that turns a green gate red. It
   does not judge a push onto a gate that is already red. By the end two later changes had also added new findings
   (reliability on new code: C).

## What changed after it

`cb06143`, made by Tirion ([session](../../evidence/tirion-crew/20261223T0303Z-verifier-closed-1223.jsonl)): the Verifier
now fails closed. It blocks a fix when the test run times out, when a test file fails as a whole, when fewer tests pass
than on main, and when the test command fails without naming a test. The revert also starts from a clean work tree
(on both axios nights it had committed the scanner's `.scannerwork/` folder along with the revert).

`e0a5b8b`, made by Tirion too ([session](../../evidence/tirion-crew/20261223T0327Z-tapnames2-1223.jsonl)): 74 of axios's
tests are named after a source file (`... > adapters/xhr.js`), and the crew took each for a whole file. We saw it in the
first re-check, which counted 1,849 passing tests where vitest counts 1,923.

[`verifier-recheck.txt`](verifier-recheck.txt) runs the old and the new rule on the real commits, with
[`bin/verifier-recheck.ts`](../../bin/verifier-recheck.ts): the old rule passes the commits of cycles 2 and 5, the new one
blocks both, and the second night's fix of the same finding still passes.

Did the second night have the same problem? No. Its saved state has `"testsPassed": true` (exit code 0) on `v1.x` in every
cycle but 8 and 13, where one named flaky test failed, and its last commit `111011d`, tested again on 23 Dec, exits 0 with
1,926 passed and 1 skipped.

Not changed yet: the crew still works on when the gate is already red (point 5), and a flaky test in the coverage run
still costs that analysis its coverage. The SonarQube Cloud project still shows this night's red gate; the second night's
green one is in [`runs/sonarcloud-2026-12-19/`](../sonarcloud-2026-12-19/).

## Files added after packing

Copied unedited from the same run directory: `state/` (saved state of every step, `shift.json`), `chaos-runner.log`,
`start.log`, `guard.log` (the one-shot start guard: its dry runs of 21 Dec, then the start) and `tmux-captures.jsonl` (the
screen recording). `verifier-recheck.txt` was made on 23 Dec. `sha256sum -c SHA256SUMS.txt` checks every file here except
`README.md` and `SHA256SUMS.txt`.

## Packer output (`nightshift evidence`, unchanged)

Copied unedited from the run directory after the shift ended by `nightshift evidence`. Crew code that ran: commit `da7dcb2`.

- Started: 2026-12-22T00:00:21.659Z
- Finished: 2026-12-22T06:15:22.118Z

## Files

| File | What |
| --- | --- |
| chaos.json | the chaos plan the pull-the-plug test armed, if any |
| morning-night-20261222-0000.json | the morning report as JSON |
| morning-night-20261222-0000.md | the morning report for a person to read |
| night-20261222-0000.jsonl | the crew's machine-readable run log, one JSON record per line |
| night-20261222-0000.log | the crew's human-readable run log |
| patient-git-log.txt | the patient's git log with the crew's step and item trailers |
| tirion/night-20261222-0000-c01_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c01_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-2.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-2.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-3.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-3.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-4.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-4.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-5.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-5.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-6.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.attempt-6.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c02_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c03_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c03_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c04_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c04_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c05_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c05_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c06_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c06_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c07_fix.attempt-2.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c07_fix.attempt-2.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c07_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c07_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c08_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c08_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c09_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c09_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c10_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c10_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c11_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c11_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c12_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c12_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c13_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c13_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c14_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c14_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c15_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c15_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c16_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c16_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261222-0000-c17_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261222-0000-c17_fix.jsonl.stderr.log | a Tirion session file from this shift |

## SHA-256 of each file

```text
4af43a25f1a0c31ea97536cb00ff93fda6e083d70bba690def5f002b7f415b2a  ./chaos.json
43b06c181d072dfae3f7e06d45ddebac1260be492688580581f240ca20184001  ./morning-night-20261222-0000.json
4548eaedaf312bc7f8fff34ddf7908010dfe65c040e84980a9a06eafac30b7e7  ./morning-night-20261222-0000.md
e9b8a7a909090bf8a1b63a6b353ee34db66a171312d938b4c9ffd68a0403f1de  ./night-20261222-0000.jsonl
836b99805efa9512618329c10d9dde3736295ebd0c6911ef5a0a40319ef72f8e  ./night-20261222-0000.log
fb4b358603cc26add7665b67316ba9c706cbe3f72784a118389884c734de1dcc  ./patient-git-log.txt
921f3724c41b17fbc9cb8201dbe705d3f5dbbb1981c49408f1e9a5837f2cf243  ./tirion/night-20261222-0000-c01_fix.jsonl
3214e229f0f51dfc22412df2c2b947d245465fd6be31888324e5ca6a37a2219e  ./tirion/night-20261222-0000-c01_fix.jsonl.stderr.log
bb286d3b038a37e4c90b28e7d4058b5a713c0e28b27fd5f72b2ac94a513c3b9d  ./tirion/night-20261222-0000-c02_fix.attempt-2.jsonl
42f977e85ed69071e03b0cf03a11366a650fe77ad9ee787a8aa59d911a04537b  ./tirion/night-20261222-0000-c02_fix.attempt-2.jsonl.stderr.log
f3602f58f0cb0c32559ae356f8cc217b59e8b7d22ce2df74aa1ac173744c5e2b  ./tirion/night-20261222-0000-c02_fix.attempt-3.jsonl
6c6c2dca699975bc365a59d9928550a7141d794114a45976c54a86431bfb53f1  ./tirion/night-20261222-0000-c02_fix.attempt-3.jsonl.stderr.log
c7aacd71a7ef2d20d1e0ff03c3ba3d01057f5e8d6e7a4691a2c9575510993e3d  ./tirion/night-20261222-0000-c02_fix.attempt-4.jsonl
196c39b890574c48874c1442e7ba5f5b048c22ec261a26b23af7931382bd6d23  ./tirion/night-20261222-0000-c02_fix.attempt-4.jsonl.stderr.log
aad6261148d5a2d8ae62c98e2ffc097c42037b12c2ae2873033820b46b7925be  ./tirion/night-20261222-0000-c02_fix.attempt-5.jsonl
91f9ac407b8a95da739cefc62779b02e81fa4ea4639d49de93cccd57f0f52b1e  ./tirion/night-20261222-0000-c02_fix.attempt-5.jsonl.stderr.log
da57210945781bf2aa6064391808ffc5a5bc21f0de6675a8f5fdf29a33228fb6  ./tirion/night-20261222-0000-c02_fix.attempt-6.jsonl
f7e709bca47b5a786d8b1c731b10dce431c002f2d029791d986f7704064a317b  ./tirion/night-20261222-0000-c02_fix.attempt-6.jsonl.stderr.log
0178e6e7032572d0e79574ed7b609a5403d7016cb8e847a13e9ab9287899fcc9  ./tirion/night-20261222-0000-c02_fix.jsonl
67025f17baac7a4d168ff700b723e43b7cd92743a063df547011de42f085c15d  ./tirion/night-20261222-0000-c02_fix.jsonl.stderr.log
2a6ec7ce82102bad7f8fa1ffdbabc767086a779cf917467732ac489edf347cd8  ./tirion/night-20261222-0000-c03_fix.jsonl
87db71804a4bfd20132485ddb402fa8429b95fbd5f67933fa8a0b6c7b2df6dbf  ./tirion/night-20261222-0000-c03_fix.jsonl.stderr.log
f7c8a5e6b3bf6138979c5a4671a628b2a5da564812238489dc1464d65ca798ee  ./tirion/night-20261222-0000-c04_fix.jsonl
e63fb5aa9f379d488ab49116f8fa11598900aaabb4710a13a98f84cf7390b148  ./tirion/night-20261222-0000-c04_fix.jsonl.stderr.log
10b6043a77215f5743814fdae8dce89d0d82bcdc56ae2791f61a7672bd0b7746  ./tirion/night-20261222-0000-c05_fix.jsonl
6749e4ec990cd2894117c0b4d32246fd3bee19c2eb5585bdf1cb5ef5b26e9274  ./tirion/night-20261222-0000-c05_fix.jsonl.stderr.log
b5fcd2fdf080ec3b86fdb2f65d87b8c148b2991da2ed5727d7a25229890a7c49  ./tirion/night-20261222-0000-c06_fix.jsonl
2c6dd875abb37bdbafa836e98187d27d671f6746f103acd6528ba78c1e8eee7d  ./tirion/night-20261222-0000-c06_fix.jsonl.stderr.log
be48dff290910a8642371b463e25f21413e6aa8ec2a3e54d8846143c86a2e149  ./tirion/night-20261222-0000-c07_fix.attempt-2.jsonl
5f40efffd11b38e1c94901148754b7f071d9e6447e083ed2e1850ef0db8e3657  ./tirion/night-20261222-0000-c07_fix.attempt-2.jsonl.stderr.log
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  ./tirion/night-20261222-0000-c07_fix.jsonl
9c960dffe8571ae975276bb1bd2af3d12403708d95e478e9cd63e09941e47ac0  ./tirion/night-20261222-0000-c07_fix.jsonl.stderr.log
d58e0bf91f721f9a4af5e6946c5c4bfe883b6ed5dd820f58c2affce2b7cfd635  ./tirion/night-20261222-0000-c08_fix.jsonl
d5c6b0a29fc642c6c4a67e6969f333ea7aab849ac3c9439da79c257b46e19675  ./tirion/night-20261222-0000-c08_fix.jsonl.stderr.log
a3fc77bd616d54ea40a4d103aa50bda22c8b3e68df001a7211490e4e0331272f  ./tirion/night-20261222-0000-c09_fix.jsonl
d165f38b5910020c92ab0e47ddf2967a6466a7e757a02eadbc54dbebc10d2996  ./tirion/night-20261222-0000-c09_fix.jsonl.stderr.log
beaf9b1ef6d0347292ea40aae37c7de9ff8398726fdde63adfec48db5c451e27  ./tirion/night-20261222-0000-c10_fix.jsonl
816f5e305f1ddb3a5eb4d209c249203b87ec1a84e880b4eecc6ed4293f2eb3c1  ./tirion/night-20261222-0000-c10_fix.jsonl.stderr.log
adc82a5bed1cc764fdb6492202d724c31c0ad1fdc60f114c611df208aec20363  ./tirion/night-20261222-0000-c11_fix.jsonl
e45a7242d89dd56d43040647382cbcb1d8dc030eac6dd99783fdee89c88282a1  ./tirion/night-20261222-0000-c11_fix.jsonl.stderr.log
3062334eeb0439e67b4e0c5aa1775bbda2779a2769407468ca58e0b32cdcc461  ./tirion/night-20261222-0000-c12_fix.jsonl
784d6e085aaefc06bc563bac4fb05b1e0d6905e822c8b92d8d51f5221672b4ff  ./tirion/night-20261222-0000-c12_fix.jsonl.stderr.log
6e5958c7cfd69416460d8277288d56d2d5e7f8f9385d03e68cf121d36f869155  ./tirion/night-20261222-0000-c13_fix.jsonl
94364eb2284c258a0ac3c7db612e67f993ca87180d607a3441559acb84293f85  ./tirion/night-20261222-0000-c13_fix.jsonl.stderr.log
dac7c14928119648370f7260ce44c836fd4423799b0e9f9dda2ba6319dcc7e6b  ./tirion/night-20261222-0000-c14_fix.jsonl
42f7f04245fa562d3fc96715175b82ebd5b241f7a08ecf4d0e036d958caa63f7  ./tirion/night-20261222-0000-c14_fix.jsonl.stderr.log
dd9bcec486a2b515d035a3af7d8724d1136ad3c1d6127260264c76c79a324cf5  ./tirion/night-20261222-0000-c15_fix.jsonl
b70de2677120d6da247a4c09307eaff6dc54ec916bd49337f181b4f75bbd5b68  ./tirion/night-20261222-0000-c15_fix.jsonl.stderr.log
c49d524132a4e9da031dd2cf43c7a61278b3d1b2563da48a783de22c0471088f  ./tirion/night-20261222-0000-c16_fix.jsonl
4df54022da7137ebc1b6bfd4e44a5c81550e73cca5b1dcddaf389b2931aed8aa  ./tirion/night-20261222-0000-c16_fix.jsonl.stderr.log
f1010464d631f51a58534050956057ecdf4f34d865e219191b9d4d20c07336b7  ./tirion/night-20261222-0000-c17_fix.jsonl
02dd94b89baf775684d7de6f91e1ebd44a7fe7307cedd0b439f18c132d9855d5  ./tirion/night-20261222-0000-c17_fix.jsonl.stderr.log
```
