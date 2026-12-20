# Daytime demo run: night-20261218-1034 (the live kill in the first night's older video, 18 Dec)

This run was filmed for the first night's video (18 Dec), an older video. The current demo video, https://youtu.be/fvSTd7sCbnM, does not use
this run: its demo run is `runs/demo-20261220-2303/`, and it replays the axios night, `runs/night-20261219-0400/`.

A separate 40-minute shift, run on 18 Dec 2026 from 10:34:30Z to 11:14:30Z on a rehearsal SonarQube Cloud project
(`swiftbotlabs_night-shift-rehearsal`, recreated just before so its gate started red). It is NOT the official night
(that is `runs/night-20261218-0405/`). It exists so the pull-the-plug test could be filmed live: at 10:39:17Z, while
the Gatekeeper was waiting on SonarQube Cloud, the whole service was killed by hand with
`systemctl --user kill -s SIGKILL nightshift.service`. systemd restarted it, and at 10:39:28Z the crew logged
`RESUMED cycle 1 from step 6/6 (gate) - steps 1-5 skipped, already done: scan, plan, fix (0257ec4), verify, ship (0257ec4)`.
Crew code: this repository's working tree at commit `9e7791e`.

| File | What |
|---|---|
| `run-night-20261218-1034.log` / `.jsonl` | the crew's own run log |
| `morning-night-20261218-1034.md` / `.json` | the morning report the crew wrote at 11:14:30Z |
| `tmux-captures.jsonl` | the terminal shown in the older video (18 Dec): `tmux capture-pane` of both panes (top: `tail -F` of the log, bottom: the shell), one JSON line per change with its Unix time |
| `patient-git-log.txt` | the rehearsal patient's `main` with each crew commit's `Night-Shift-Step` trailer (each step id once) |
| `tirion/` | the Tirion sessions of this shift (cycle 2 ended without a change; the item was retried later) |

SHA-256 of each file:

```text
fcffb6698b636d41610ef4f9efdaa67b86ad09b05b90157e894240b4c908b926  ./morning-night-20261218-1034.json
62470220a351e96e84992ddba1f875b97fb9ffec2f851404b3f59ddfd89fd8fc  ./morning-night-20261218-1034.md
78f27c0a22bdb58976543f76c1dc8bdb81132c1ebe5bc393fbd5bf33ee6ed5b0  ./patient-git-log.txt
bbd018c818eb42723c728dfc7fe76efbc33a45047ee402b47b6ba843b99fad8d  ./run-night-20261218-1034.jsonl
e308576a897134aa67d7512944606350677f29e07dd2637389a83a2fbbc85f02  ./run-night-20261218-1034.log
4a08be8681bc094f9cf31156def1364a615cdde893a472547e9144a93448337c  ./tirion/night-20261218-1034-c01_fix.jsonl
c73da47871a580ccab85ace64e3be77434e4014b8061184347a5f03c1b2fa2ad  ./tirion/night-20261218-1034-c01_fix.jsonl.stderr.log
dbf09449a4ea205306ccadc3b2a67f9f387ec6887d70ecec365490e9618f53ae  ./tirion/night-20261218-1034-c02_fix.jsonl
e6b5db2cc1a243b99a653a299416f81c3db172ed5ce0f97ecd64693d3717f042  ./tirion/night-20261218-1034-c02_fix.jsonl.stderr.log
dc46992cba3210f93efe216440dc1174a7bb326cab4c6ee469e431ab4e243755  ./tirion/night-20261218-1034-c03_fix.jsonl
ea2a0c8c3913525da095cb63c1c878ced2b81ce01f8498873587c4fabf4bab52  ./tirion/night-20261218-1034-c03_fix.jsonl.stderr.log
f7514695dcce4d6972548ad617b134a90db20c11b788e55b9fd1503fc9e26186  ./tirion/night-20261218-1034-c04_fix.jsonl
f05633197df1396b42ebd428e01d40ad04e2fe9f6b2e653f92931f56e1d5b89f  ./tirion/night-20261218-1034-c04_fix.jsonl.stderr.log
a43605f21d05c7f135d4cc769baf769be7ced9c774de4990c04f0023e3f53a73  ./tirion/night-20261218-1034-c05_fix.jsonl
523037f1adeda2038fb2641e09faa02f780683aef5549bea0bf9be4549072f8a  ./tirion/night-20261218-1034-c05_fix.jsonl.stderr.log
c542ff2e064407ec7c48f09fde89998cc52ffb61481d6e67ff1149d5e3f9fd73  ./tirion/night-20261218-1034-c06_fix.jsonl
e408b96935e7561f3ae97d3890df016de90336eb430e4fcc1f0edb57541fba9a  ./tirion/night-20261218-1034-c06_fix.jsonl.stderr.log
48a3295a896d92ebfb1f37c65da829629c04ec9973b709478fd7fdca5ad202ee  ./tmux-captures.jsonl
```
