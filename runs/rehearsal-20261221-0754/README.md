# Rehearsal of the rewritten crew: night-20261221-0754 (47 minutes, axios fork)

A short shift on 21 Dec to try the crew after Tirion's rewrite of its core (crew commit `da7dcb2`, code identical to
`e04a700`), in the rehearsal SonarQube Cloud project. It showed that resume still works: killed with `kill -9` at 08:30:45Z
while Tirion was mid-fix in cycle 3, back 15 s later at step 3/6, no step id twice.

**Correction, 23 Dec 2026: only one of its two "fixed" items is a fix.** The morning report says "2 item(s) fixed" and
the gate stayed OK, but the change of cycle 2 (`5237b38`, `javascript:S2187` in
`tests/unit/adapters/formBodyLength.test.js`) left a test file that does not load: the suite exits with 1 and 50 tests
are gone. The Verifier passed it. We did not notice that day, and the third night failed on the same hole:
[`runs/night-20261222-0000/`](../night-20261222-0000/) has the cause, the fix (`cb06143`, `e0a5b8b`) and the check on this commit too
(`verifier-recheck.txt`). The files below are unchanged.

## Packer output (`nightshift evidence`, unchanged)

Copied unedited from the run directory after the shift ended by `nightshift evidence`. Crew code that ran: commit `da7dcb2`.

- Started: 2026-12-21T07:54:52.990Z
- Finished: 2026-12-21T08:42:20.099Z

## Files

| File | What |
| --- | --- |
| chaos.json | the chaos plan the pull-the-plug test armed, if any |
| morning-night-20261221-0754.json | the morning report as JSON |
| morning-night-20261221-0754.md | the morning report for a person to read |
| night-20261221-0754.jsonl | the crew's machine-readable run log, one JSON record per line |
| night-20261221-0754.log | the crew's human-readable run log |
| patient-git-log.txt | the patient's git log with the crew's step and item trailers |
| tirion/night-20261221-0754-c01_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261221-0754-c01_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261221-0754-c02_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261221-0754-c02_fix.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261221-0754-c03_fix.attempt-2.jsonl | a Tirion session file from this shift |
| tirion/night-20261221-0754-c03_fix.attempt-2.jsonl.stderr.log | a Tirion session file from this shift |
| tirion/night-20261221-0754-c03_fix.jsonl | a Tirion session file from this shift |
| tirion/night-20261221-0754-c03_fix.jsonl.stderr.log | a Tirion session file from this shift |

## SHA-256 of each file

```text
10b76bd92a05a2e6854652bd5489c48f8e2b89a389588c682c1d1651518d314d  ./chaos.json
3901f25fff39a1228002c251a6c5c9041abfa64da763fbd09ea0eaa33588d92d  ./morning-night-20261221-0754.json
20c0633247782b6e3ad79ab3057c6759805276f39ce1e2b4577d9c41237905de  ./morning-night-20261221-0754.md
230af98948f471c7edd5673394cf05d2066124ace54122d33ce5b1b429903e24  ./night-20261221-0754.jsonl
a6361dd9aa89cd46b2d760ba27718a1ddd160bcc0acd5473ba70f74559cdaef0  ./night-20261221-0754.log
fc337fa97649543ce07919ba03e12b365c95a54914c2f2cc07b88306172ec063  ./patient-git-log.txt
d8168b737071ec66ba576b6654aabfbac2e1f61165d47f94f08ab1f3d57f22f0  ./tirion/night-20261221-0754-c01_fix.jsonl
f790c699c78100e44b32949fe12b39d32a547841c165a37d6fc296674a91f35f  ./tirion/night-20261221-0754-c01_fix.jsonl.stderr.log
a825635cb104561081ef6db7a09552c914e9eeccc30f5cd82fc91ed9e1653d54  ./tirion/night-20261221-0754-c02_fix.jsonl
95499c03fa91e3e5cc4dc0cb46809e7af881e7e0d02ac30e64272939685313c4  ./tirion/night-20261221-0754-c02_fix.jsonl.stderr.log
7a887e610db65de4fd0e908e04e20b984f2288e66f2cd5065afa421ade25fca6  ./tirion/night-20261221-0754-c03_fix.attempt-2.jsonl
dfea11fbdecfb38bf33fee22473554bbaa4f9bddaa45ee009738deb7b566af32  ./tirion/night-20261221-0754-c03_fix.attempt-2.jsonl.stderr.log
d86569c67b6109603911eed7a44358579a817994573405b9e6a260f2678fa2da  ./tirion/night-20261221-0754-c03_fix.jsonl
a23de9760363de346cd8a962b2932b1033f81577f1221c65f765adef9812f80b  ./tirion/night-20261221-0754-c03_fix.jsonl.stderr.log
```
