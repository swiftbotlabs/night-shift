# Spec: src/cli.ts (the `nightshift` command)

Purpose: the entry point systemd and people run: `node src/cli.ts <command>`. Commands: start, status, report,
record-exit, chaos-arm [count], chaos-run, evidence <outDir> <crewCommit>, doctor.

## Read these, and nothing else from src/ (signatures only): src/config.ts lines 1-78 and its exports `loadConfig`,
`configProblems`; src/shift.ts exports (`Supervisor`, `ShiftState`; see docs/specs/shift.md); src/chaos.ts exports
`armChaos(config, count, now)` (returns `{ kills: [{ at }] }`) and `runChaos(config)` (returns the number fired);
src/evidence.ts export `packEvidence(config, outDir, crewCommit)` (returns `{ files: string[] }`); src/keyless/fake-sonar.ts
`new KeylessSonar(git, config)`; src/tools/sonar.ts `SonarCloudClient`; src/tools/git.ts `new Git({ bin, cwd, author })`;
src/tools/exec.ts `run(bin, args, { cwd, timeoutMs? })` (returns `{ code, stdout, stderr }`); src/paths.ts; src/store.ts;
src/report.ts `writeMorningReport`; src/log.ts `RunLog`; src/engine/types.ts `EngineFactory`.

## Exports (scripts/ and the tests import them; must not change)
- `loadEngine(config): Promise<EngineFactory>`: specifier = `new URL("./engine/omega.ts", import.meta.url).href` when
  config.engine is "omega", else `pathToFileURL(resolve(config.engine)).href`; dynamic import; return its `createEngine`.
- `buildDeps(config): { git: Git; sonar: SonarClient }`: git = `new Git({ bin: config.bins.git, cwd: config.patientDir, author: config.gitAuthor })`;
  sonar = `new KeylessSonar(git, config)` in keyless mode, else `new SonarCloudClient(config.sonar)`.
- `main(argv: readonly string[]): Promise<void>` (below). When the file is run directly (`import.meta.url` equals
  `pathToFileURL(process.argv[1] ?? "").href`): `main(process.argv.slice(2))`, on an error print "nightshift: <message>" to stderr and exit 1.
  Keep the first line `#!/usr/bin/env node`.

## Commands (text in quotes is exact: the systemd journal, the video and the evidence show it)
The shift log of a config = a RunLog on `paths.logBase(shift.shiftId)` with echo false, when a shift file exists.
- start: configProblems non-empty -> throw "config: <p1; p2>". On SIGTERM and SIGINT (once each): write PROCESS_EXIT
  "<signal> received; exiting now - every finished step is saved, the next start resumes from there" to the shift log and exit 0.
  On "beforeExit": when the shift status is "running", write WARN "event loop drained mid-shift; exiting 70 so the supervisor is
  restarted and resumes" and exit 70 (so systemd restarts it). Then `new Supervisor({ config, git, sonar, engineFactory: await loadEngine(config) }).start()`.
- record-exit (systemd ExecStopPost): exit = `{ at: now ISO, result: env SERVICE_RESULT, code: env EXIT_CODE, status: env EXIT_STATUS }`;
  write it atomically to paths.lastExit; when the shift is running, write PROCESS_EXIT
  "crew process ended: <code ?? ?>/<status ?? ?> (<result ?? unknown>); <tail>" with `{ data: exit }`, tail =
  "stopped on request, the next start resumes" when result is "success", else "systemd restarts it".
- status: no shift -> print "no shift yet". Else print "<shiftId>: <status>, <cyclesDone> cycle(s), crashes <n>, resumes <n>, deadline <deadline>",
  then "now: <JSON of the current file>; heartbeat <heartbeat at or none>", then the last 15 lines of the text log.
- report: no shift -> throw "no shift to report on"; else print the markdownPath of
  `writeMorningReport(config, shift, "<logBase>.jsonl", new Date(), buildDeps(config).sonar.projectUrl())`.
- chaos-arm [count = 2]: plan = armChaos(config, Number(count), new Date()); print "armed <n> kill(s): <at1, at2>".
- chaos-run: print "chaos fired <n> kill(s)".
- evidence <outDir> <crewCommit>: either missing -> throw "usage: nightshift evidence <outDir> <crewCommit>"; print each packed file,
  then join(outDir, "README.md").
- doctor: print "FAIL config: <problem>" for each config problem; then checks, each printed "ok   <name>: <result>" or
  "FAIL <name>: <message>": node (process.version); git (`git --version` in config.home, trimmed stdout); tirion
  (config.bins.tirion + "--version", 30 s timeout: code 0 -> trimmed stdout or "ok", else "exit <code>: <trimmed stderr>");
  patient (`git remote get-url <remote>` in the patient repo); sonar gate (`buildDeps(config).sonar.gate()` status).
- anything else: print "usage: nightshift start | status | report | record-exit | chaos-arm [count] | chaos-run | evidence <outDir> <crewCommit> | doctor";
  exitCode 0 when no command was given, else 2.

## Tests that define the behaviour
test/plug.test.ts, test/chaos.test.ts, the whole suite and `npm run plug-test` (it runs `node src/cli.ts start` and kills it).
