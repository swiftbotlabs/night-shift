# SonarQube Cloud on 19 Dec 2026: the three projects, read from the public API

Fetched on 19 Dec 2026 at 11:43Z (UTC), after the axios night, without a token: all three projects are public. The
files are the API answers as received, plus two screenshots of the public summary pages taken a minute later
(11:44Z). `fetch-note.txt` is the note written at fetch time. `sha256sum -c SHA256SUMS.txt` checks every file here
except this README and `SHA256SUMS.txt`.

Anyone can repeat the calls (the values change as new analyses arrive):

```text
https://sonarcloud.io/api/qualitygates/project_status?projectKey=<key>
https://sonarcloud.io/api/measures/component?component=<key>&metricKeys=alert_status,bugs,code_smells,coverage,new_coverage,ncloc,vulnerabilities
```

| Project (key) | What it is | Gate | Files |
|---|---|---|---|
| `swiftbotlabs_axios-night-shift` | the axios fork of the second night ([`runs/night-20261219-0400/`](../night-20261219-0400/)) | **OK**, all 6 conditions OK; coverage on new code 94.1% (threshold 80) | `swiftbotlabs_axios-night-shift.qualitygate.json`, `.measures.json`, `sonarcloud-axios-night-shift.png` |
| `swiftbotlabs_night-shift-patient` | the seeded app of the first night ([`runs/night-20261218-0405/`](../night-20261218-0405/)) | **OK**, all 6 conditions OK; coverage on new code 83.7% | `swiftbotlabs_night-shift-patient.qualitygate.json`, `.measures.json` |
| `swiftbotlabs_night-shift` | this repository (the crew) | **OK**, all 5 conditions OK (automatic analysis, no coverage) | `swiftbotlabs_night-shift.qualitygate.json`, `.measures.json`, `sonarcloud-night-shift-main.png` |

What the files show, and how it matches the runs:

- **axios fork**: bugs 6, vulnerabilities 1, code smells 13, coverage 90.8%, 6,986 lines of code. These are the
  same values as the "End" column of the night's morning report (Code health table,
  [`morning-night-20261219-0400.md`](../night-20261219-0400/morning-night-20261219-0400.md)). The screenshot shows
  branch `v1.x`, quality gate **Passed**, last analysis `111011df`, which is the last commit the crew shipped
  that night (cycle 19).
- **night-shift-patient**: bugs 0, vulnerabilities 0, code smells 0, coverage 87.3%, new-code coverage 83.7%, the
  value given for the first night in the main README.
- **night-shift** (this repository): bugs 0, vulnerabilities 0, code smells 2, 2,265 lines of code. The screenshot
  shows branch `main`, quality gate **Passed**, last analysis `b39f09ef`, the head of `main` when it was taken. Later
  commits are analysed again by SonarQube Cloud; the badge at the top of the main README shows the live state.
