# Official night: night-20261218-0405

Copied unedited from the run directory after the shift ended. Crew code that ran: commit `743e477` of this
repository. Patient: `night-shift-patient` (`75c0610` clean first version = SonarQube baseline, `87a9b54` end-of-day
commit, then 12 crew commits).

| File | What |
|---|---|
| `run-night-20261218-0405.log` / `.jsonl` | the crew's own run log, readable and JSON lines |
| `morning-night-20261218-0405.md` / `.json` | the morning report the crew wrote at 10:20:40Z |
| `gate-before.json` / `gate-after.json` | SonarQube Cloud `api/qualitygates/project_status` for the patient, before the start and after the end |
| `chaos.json` | the 3 kills, pre-armed at 04:05:30Z, with the time each one fired and the step it hit |
| `patient-git-log.txt` | the patient's `main`: every crew commit with its `Night-Shift-Step` and `Night-Shift-Item` trailers |
| `tirion/` | every Tirion session of the night: its jsonl event stream and stderr |

SHA-256 of each file:

```text
f8b09e25ed37695866e3c4c5b11027f23a2f8c317fa42abbacb3845a136a84f2  ./chaos.json
ccfb759775cd70975721976f262a5e988a9059215582807efedd8655db6c94e2  ./gate-after.json
68c29199aded4e3db206b5944a1c9f758e4c857244f15b0200c4ed4bf30f06be  ./gate-before.json
b01752c8d255ce08ec63d205010c76bf5108a2c2b50c951ee8b730829ce749b0  ./morning-night-20261218-0405.json
58d07483d189fca216d2545c180b585588c737bfcadfb4a9f6cd34e869687247  ./morning-night-20261218-0405.md
1a2791d96214402becccf37b62b0d7242245db3514a2d47e116242825df85369  ./patient-git-log.txt
0b667de817cea668331f5f46afb7afa3c465bf538c00b0bbe639e47cf935facd  ./run-night-20261218-0405.jsonl
2f7e5087beac436c039c0a70431e1dbf6e1fc38079520275f33d4da852164400  ./run-night-20261218-0405.log
4265bbf04ebdf7561d9a77b2894c15b95b3ee09e1b8fd1bcc1c2822df651a1c6  ./tirion/night-20261218-0405-c01_fix.jsonl
fe4d124253a195354684c8d328e5958b719ffdc52d8e0987957c2eae0602a97a  ./tirion/night-20261218-0405-c01_fix.jsonl.stderr.log
bfdab385fb3428d752250fb6e373c649cfdf791f62be8942a486aa797b8d7117  ./tirion/night-20261218-0405-c02_fix.jsonl
d0c1b3f2eaf4e503b216c46ec6e335078b207aa3738d88fcf1a5ac89ecec609c  ./tirion/night-20261218-0405-c02_fix.jsonl.stderr.log
8461dd27eccade998d1a6b52907efc3ec90dda8b7bdae080507b2a5f0a6e1442  ./tirion/night-20261218-0405-c03_fix.jsonl
a33671fd414ff2c936537f5f91747eef0cd35d3793943c6dc2d1348f217fe16a  ./tirion/night-20261218-0405-c03_fix.jsonl.stderr.log
5b0dfe376d976794c96cea2b820eb139019e20ec60adee20a7f3d0b723de0d48  ./tirion/night-20261218-0405-c04_fix.jsonl
f9161522aec29abefff21896ba55c267fd0d631e062b3168ae7ab768bb0e6f4c  ./tirion/night-20261218-0405-c04_fix.jsonl.stderr.log
906ec31d416fcfa04d038a697248ee6ef5ae4f17079c49ebff63bced7361fec7  ./tirion/night-20261218-0405-c05_fix.jsonl
850721d239336bc530e1e9b843e08b81d38cbc4ab6650afaa93373c3594ff5b9  ./tirion/night-20261218-0405-c05_fix.jsonl.stderr.log
2b21f086f2bbb3dde04ae6ffbf0161d733591ee3f699eebab5f9f8775f57e657  ./tirion/night-20261218-0405-c06_fix.jsonl
c91db877b89aa5da478ce2f37c7c085d7db03904393dfde1be3e6e3c3a806b1e  ./tirion/night-20261218-0405-c06_fix.jsonl.stderr.log
e359aac105cf2afdb43b05ccbaaeede4d980740a1b29b16785a89887b888d0a3  ./tirion/night-20261218-0405-c07_fix.jsonl
ce07845e5d355c6e632d5ffec57296f2564c5e5cdb78f90e5db9baf1f2682ad1  ./tirion/night-20261218-0405-c07_fix.jsonl.stderr.log
ef29bbbf6e8c06335354373209cba197faaac01dd1bbabcbf4b5e3a201415447  ./tirion/night-20261218-0405-c08_fix.jsonl
fb29bc96e31e67335cafae312f98c85cee0ddea9fcbfb120dcbb2dd982502b27  ./tirion/night-20261218-0405-c08_fix.jsonl.stderr.log
7d627208750f4f6a03068af0390130a1aea62af68c23e5fb9db28ddb20793d71  ./tirion/night-20261218-0405-c09_fix.jsonl
d97f17c1f807156d8fe9ee767053fb61a5a6ca36e1a468387ba2883b91066945  ./tirion/night-20261218-0405-c09_fix.jsonl.stderr.log
b19e926add4041f7cfa6fa450e3ebe68dd267927606b2de8ded18f4283d23ca0  ./tirion/night-20261218-0405-c10_fix.jsonl
4d52b6e630a473d734dfd5fbc25133e4a2da7ff3f3b9ae1b732e7351d435837f  ./tirion/night-20261218-0405-c10_fix.jsonl.stderr.log
c1760d8af079b1a332b5dbbcfedd05c723d9b154ced2b5526d3c256a6f211ace  ./tirion/night-20261218-0405-c11_fix.jsonl
ca4fd60e3cb872e2ec61137a17fdb5bd5d14e5ce258fd924159f47e60f4fee43  ./tirion/night-20261218-0405-c11_fix.jsonl.stderr.log
4327dcf0861608f264b82129cd3314aaa4148135b984b5195388ee72a035a624  ./tirion/night-20261218-0405-c12_fix.jsonl
f06389c6bbf222dc12336af6a11404136b2a331018a063df3b3e1d0aef414ce9  ./tirion/night-20261218-0405-c12_fix.jsonl.stderr.log
```
