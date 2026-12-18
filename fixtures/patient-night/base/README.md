# night-shift-patient

**Seeded workload** for [Night Shift](https://github.com/swiftbotlabs/night-shift): a small bar-tab ledger.

Its history is set up on purpose: a clean first version, then one "end of day" feature commit that lands with real
problems (a regression that breaks a test, a logic bug, a weak random token, a function nobody tested). SonarQube Cloud
analyses both, so the quality gate on new code starts the night **red** for real reasons. The Night Shift crew works the
backlog overnight with Tirion and pushes only verified fixes to `main`; every crew commit carries a `Night-Shift-Step:`
trailer.

```bash
node --test
```

MIT licence.
