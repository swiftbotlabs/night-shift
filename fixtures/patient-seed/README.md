# night-shift-patient

**Seeded workload** for [Night Shift](https://github.com/swiftbotlabs/night-shift). This small bar-tab ledger was
written on purpose with real problems (a SonarQube bug, a security hotspot, a code smell and a failing test),
so its SonarQube Cloud quality gate starts the night **red**. The Night Shift crew works it overnight with Tirion and
pushes only verified fixes to `main`. Every crew commit carries a `Night-Shift-Step:` trailer.

```bash
npm test
```

MIT licence.
