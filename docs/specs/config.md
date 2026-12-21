# Spec: src/config.ts (crew configuration from the environment)

Imports allowed: node:os (homedir), node:path (isAbsolute, join, resolve), node:url (fileURLToPath). No other module.

## Exports (names and shapes are used across the crew and tests; keep them exactly)
- `const FAKE_TIRION: string` = the absolute file path of `./keyless/fake-tirion.ts` next to this module
  (`fileURLToPath(new URL("./keyless/fake-tirion.ts", import.meta.url))`).
- `type Mode = "live" | "keyless"`; `type PermissionMode = "fail-on-ask" | "auto-approve-ask"`.
- `interface Config` (every field readonly; nested objects readonly too; arrays `readonly string[]`):
  mode: Mode; home, stateDir, logsDir, reportsDir, evidenceDir, patientDir, patientBranch, remote: string;
  shiftMinutes, cycleMinutes, maxAttemptsPerItem, heartbeatSeconds: number; engine: string;
  sonar: { baseUrl: string; projectKey: string; token?: string; analysisWaitSeconds: number; pollSeconds: number;
          organization?: string; scanner?: readonly string[]; sourceDirs: readonly string[] };
  bins: { git: string; node: string; tirion: readonly string[] };
  tirion: { timeoutSeconds: number; retries: number; retryBaseSeconds: number; permissionMode: PermissionMode;
           permissionModeRaw?: string };
  gitAuthor: { name: string; email: string };
  testCommand?: string; testDir: string; testStyle: string; testArgs: readonly string[]; coverageArgs: readonly string[];
  codeUrl?: string; codeRev?: string.
  Give each field a one-line doc comment saying what it is for (in your own words).
- `function trimTrailingSlashes(value: string): string`: drop trailing "/" characters WITHOUT a regex (walk back from the
  end), so a long run of slashes cannot backtrack. "a//" -> "a", "/" -> "".
- `function loadConfig(env = process.env, cwd = process.cwd()): Config` (env type: Readonly<Record<string, string|undefined>>).
- `function configProblems(config: Config): string[]`.

## loadConfig rules (env name -> field, default)
- home = absolute(NIGHTSHIFT_HOME ?? cwd); stateDir/logsDir/reportsDir/evidenceDir = home + "state" / "logs" / "reports" / "evidence".
- mode = "keyless" only when NIGHTSHIFT_MODE === "keyless", else "live".
- Tirion command: TIRION_BIN, split on single spaces with empty parts dropped. Default in keyless mode:
  `${process.execPath} --disable-warning=ExperimentalWarning ${FAKE_TIRION}`; in live mode join(HOME ?? homedir(), ".local", "bin", "tirion").
- bins.node = NODE_BIN ?? process.execPath; bins.git = GIT_BIN ?? "/usr/bin/git".
- patientDir = absolute(NIGHTSHIFT_PATIENT_DIR ?? home/patient); patientBranch = NIGHTSHIFT_PATIENT_BRANCH ?? "main";
  remote = NIGHTSHIFT_REMOTE ?? "origin".
- positive numbers (missing, empty, not finite or <= 0 -> default): NIGHTSHIFT_SHIFT_MINUTES 375, NIGHTSHIFT_CYCLE_MINUTES 15,
  NIGHTSHIFT_MAX_ATTEMPTS 2, NIGHTSHIFT_HEARTBEAT_SECONDS 60, NIGHTSHIFT_ANALYSIS_WAIT_SECONDS 900, NIGHTSHIFT_POLL_SECONDS 30,
  TIRION_TIMEOUT_SECONDS 900, TIRION_RETRIES 3, TIRION_RETRY_BASE_SECONDS 30.
- engine = NIGHTSHIFT_ENGINE ?? "omega".
- sonar.baseUrl = trimTrailingSlashes(SONAR_HOST_URL ?? "https://sonarcloud.io"); projectKey = SONAR_PROJECT_KEY ?? "";
  token = SONAR_TOKEN or undefined when empty; organization = SONAR_ORGANIZATION or undefined when empty;
  scanner = NIGHTSHIFT_SCANNER split like the Tirion command, undefined when unset/empty;
  sourceDirs = ["src/"] when NIGHTSHIFT_SOURCE_DIRS is undefined, else split on ",", trimmed, empty parts dropped.
- tirion.permissionMode = "auto-approve-ask" only when TIRION_PERMISSION_MODE is exactly that, else "fail-on-ask";
  permissionModeRaw = the raw TIRION_PERMISSION_MODE value.
- gitAuthor = { NIGHTSHIFT_GIT_NAME ?? "night-shift-crew", NIGHTSHIFT_GIT_EMAIL ?? "night-shift-crew@users.noreply.github.com" }.
- testCommand = NIGHTSHIFT_TEST_COMMAND ?? "node --test"; testDir = NIGHTSHIFT_TEST_DIR ?? "test/";
  testStyle = NIGHTSHIFT_TEST_STYLE ?? "node:test and node:assert".
- testArgs = split(NIGHTSHIFT_TEST_ARGV) when set and non-empty, else [node, "--test", "--test-reporter=tap"].
- coverageArgs = split(NIGHTSHIFT_COVERAGE_ARGV) when set and non-empty, else
  [node, "--test", "--experimental-test-coverage", "--test-reporter=lcov", "--test-reporter-destination=coverage/lcov.info"].
- codeUrl = NIGHTSHIFT_CODE_URL, codeRev = NIGHTSHIFT_CODE_REV (each undefined when empty).
- absolute(p) = p when isAbsolute(p), else resolve(cwd, p).

## configProblems (in this order, exact texts)
1. live mode and empty projectKey: "SONAR_PROJECT_KEY is not set"
2. bins.git not absolute: "GIT_BIN must be an absolute path"
3. bins.tirion[0] not absolute: "TIRION_BIN must start with an absolute path"
4. scanner set and scanner[0] not absolute: "NIGHTSHIFT_SCANNER must start with an absolute path"
5. testArgs[0] not absolute: "NIGHTSHIFT_TEST_ARGV must start with an absolute path"
6. coverageArgs[0] not absolute: "NIGHTSHIFT_COVERAGE_ARGV must start with an absolute path"
7. scanner set, live mode, no token: "NIGHTSHIFT_SCANNER needs SONAR_TOKEN"
8. cycleMinutes > shiftMinutes: "NIGHTSHIFT_CYCLE_MINUTES is longer than the shift"
9. permissionModeRaw defined and not one of the two modes: "TIRION_PERMISSION_MODE must be fail-on-ask or auto-approve-ask"
(missing array entries count as "" which is not absolute).
