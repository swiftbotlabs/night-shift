import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The scripted Tirion stand-in that keyless mode runs instead of the real CLI. */
export const FAKE_TIRION = fileURLToPath(new URL("./keyless/fake-tirion.ts", import.meta.url));

export type Mode = "live" | "keyless";

/** How Tirion reacts to a tool call that would need a human's approval. */
export type PermissionMode = "fail-on-ask" | "auto-approve-ask";

export interface Config {
  /** live = real Tirion + SonarQube Cloud; keyless = the bundled stand-ins, for anyone to re-run the plug test. */
  readonly mode: Mode;
  /** Where state, logs, reports and evidence go. */
  readonly home: string;
  readonly stateDir: string;
  readonly logsDir: string;
  readonly reportsDir: string;
  readonly evidenceDir: string;
  /** The repository the crew works on (a git checkout with an `origin` remote). */
  readonly patientDir: string;
  readonly patientBranch: string;
  readonly remote: string;
  /** Length of the shift and the pause between the starts of two cycles. */
  readonly shiftMinutes: number;
  readonly cycleMinutes: number;
  readonly maxAttemptsPerItem: number;
  readonly heartbeatSeconds: number;
  /** Engine module: "omega" (default) or a path to a module exporting `createEngine` (used by tests). */
  readonly engine: string;
  readonly sonar: {
    readonly baseUrl: string;
    readonly projectKey: string;
    readonly token?: string;
    readonly analysisWaitSeconds: number;
    readonly pollSeconds: number;
    /** SonarQube Cloud organization key, passed to the scanner. */
    readonly organization?: string;
    /** Scanner command (absolute path + fixed args). Set when the patient repo is analysed by the crew itself, not by
     *  SonarQube Cloud's automatic analysis of a hosted repo: the Gatekeeper then uploads each shipped commit. */
    readonly scanner?: readonly string[];
    /** Path prefixes of the patient's source files; coverage work items are only raised for files under them. */
    readonly sourceDirs: readonly string[];
  };
  readonly bins: {
    readonly git: string;
    readonly node: string;
    /** Command that runs Tirion: an absolute path, optionally followed by fixed leading arguments. */
    readonly tirion: readonly string[];
  };
  readonly tirion: {
    readonly timeoutSeconds: number;
    readonly retries: number;
    readonly retryBaseSeconds: number;
    /** fail-on-ask (default) cancels the session when Tirion needs approval; auto-approve-ask lets it through. */
    readonly permissionMode: PermissionMode;
    /** The raw TIRION_PERMISSION_MODE value, kept so configProblems can report an invalid one. */
    readonly permissionModeRaw?: string;
  };
  readonly gitAuthor: { readonly name: string; readonly email: string };
  /** Told to Tirion so it runs the patient's tests the same way the Verifier does. */
  readonly testCommand?: string;
  /** Where the patient's tests live; coverage work items ask Tirion to add tests there. */
  readonly testDir: string;
  /** How the patient's tests are written; coverage work items tell Tirion to test in that style. */
  readonly testStyle: string;
  /** Command that runs the patient's tests and prints TAP (node's tap reporter, or vitest's --reporter=tap-flat). */
  readonly testArgs: readonly string[];
  /** Command that writes coverage/lcov.info in the patient checkout (node's test runner coverage reporter). */
  readonly coverageArgs: readonly string[];
  /** Link template for the code browser, with {rev}, {file} and {line}, e.g. https://github.com/acme/app/blob/{rev}/{file}#L{line}. */
  readonly codeUrl?: string;
  /** Revision to link to instead of the scanned commit, for a patient whose own commits are not published. */
  readonly codeRev?: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Drops trailing slashes from a URL without a regex, so long runs of slashes cannot backtrack. */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

export function loadConfig(env: Env = process.env, cwd: string = process.cwd()): Config {
  const home = absolute(env["NIGHTSHIFT_HOME"] ?? cwd, cwd);
  const mode: Mode = env["NIGHTSHIFT_MODE"] === "keyless" ? "keyless" : "live";
  const defaultTirion = mode === "keyless" ? `${process.execPath} --disable-warning=ExperimentalWarning ${FAKE_TIRION}` : join(env["HOME"] ?? homedir(), ".local", "bin", "tirion");
  const tirionBin = splitCommand(env["TIRION_BIN"] ?? defaultTirion);
  const nodeBin = env["NODE_BIN"] ?? process.execPath;
  return {
    mode,
    home,
    stateDir: join(home, "state"),
    logsDir: join(home, "logs"),
    reportsDir: join(home, "reports"),
    evidenceDir: join(home, "evidence"),
    patientDir: absolute(env["NIGHTSHIFT_PATIENT_DIR"] ?? join(home, "patient"), cwd),
    patientBranch: env["NIGHTSHIFT_PATIENT_BRANCH"] ?? "main",
    remote: env["NIGHTSHIFT_REMOTE"] ?? "origin",
    shiftMinutes: positive(env["NIGHTSHIFT_SHIFT_MINUTES"], 375),
    cycleMinutes: positive(env["NIGHTSHIFT_CYCLE_MINUTES"], 15),
    maxAttemptsPerItem: positive(env["NIGHTSHIFT_MAX_ATTEMPTS"], 2),
    heartbeatSeconds: positive(env["NIGHTSHIFT_HEARTBEAT_SECONDS"], 60),
    engine: env["NIGHTSHIFT_ENGINE"] ?? "omega",
    sonar: {
      baseUrl: trimTrailingSlashes(env["SONAR_HOST_URL"] ?? "https://sonarcloud.io"),
      projectKey: env["SONAR_PROJECT_KEY"] ?? "",
      token: env["SONAR_TOKEN"] || undefined,
      analysisWaitSeconds: positive(env["NIGHTSHIFT_ANALYSIS_WAIT_SECONDS"], 900),
      pollSeconds: positive(env["NIGHTSHIFT_POLL_SECONDS"], 30),
      organization: env["SONAR_ORGANIZATION"] || undefined,
      scanner: env["NIGHTSHIFT_SCANNER"] ? splitCommand(env["NIGHTSHIFT_SCANNER"]) : undefined,
      sourceDirs: env["NIGHTSHIFT_SOURCE_DIRS"] === undefined ? ["src/"] : env["NIGHTSHIFT_SOURCE_DIRS"].split(",").map((dir) => dir.trim()).filter((dir) => dir !== "")
    },
    bins: {
      git: env["GIT_BIN"] ?? "/usr/bin/git",
      node: nodeBin,
      tirion: tirionBin
    },
    tirion: {
      timeoutSeconds: positive(env["TIRION_TIMEOUT_SECONDS"], 900),
      retries: positive(env["TIRION_RETRIES"], 3),
      retryBaseSeconds: positive(env["TIRION_RETRY_BASE_SECONDS"], 30),
      permissionMode: env["TIRION_PERMISSION_MODE"] === "auto-approve-ask" ? "auto-approve-ask" : "fail-on-ask",
      permissionModeRaw: env["TIRION_PERMISSION_MODE"]
    },
    gitAuthor: {
      name: env["NIGHTSHIFT_GIT_NAME"] ?? "night-shift-crew",
      email: env["NIGHTSHIFT_GIT_EMAIL"] ?? "night-shift-crew@users.noreply.github.com"
    },
    testCommand: env["NIGHTSHIFT_TEST_COMMAND"] ?? "node --test",
    testDir: env["NIGHTSHIFT_TEST_DIR"] ?? "test/",
    testStyle: env["NIGHTSHIFT_TEST_STYLE"] ?? "node:test and node:assert",
    testArgs: env["NIGHTSHIFT_TEST_ARGV"] ? splitCommand(env["NIGHTSHIFT_TEST_ARGV"]) : [nodeBin, "--test", "--test-reporter=tap"],
    coverageArgs: env["NIGHTSHIFT_COVERAGE_ARGV"] ? splitCommand(env["NIGHTSHIFT_COVERAGE_ARGV"]) : [nodeBin, "--test", "--experimental-test-coverage", "--test-reporter=lcov", "--test-reporter-destination=coverage/lcov.info"],
    codeUrl: env["NIGHTSHIFT_CODE_URL"] || undefined,
    codeRev: env["NIGHTSHIFT_CODE_REV"] || undefined
  };
}

/** Problems that would stop a live shift; checked before the shift starts so it never fails at 03:00. */
export function configProblems(config: Config): string[] {
  const problems: string[] = [];
  if (config.mode === "live" && config.sonar.projectKey === "") problems.push("SONAR_PROJECT_KEY is not set");
  if (!isAbsolute(config.bins.git)) problems.push("GIT_BIN must be an absolute path");
  if (!isAbsolute(config.bins.tirion[0] ?? "")) problems.push("TIRION_BIN must start with an absolute path");
  if (config.sonar.scanner && !isAbsolute(config.sonar.scanner[0] ?? "")) problems.push("NIGHTSHIFT_SCANNER must start with an absolute path");
  if (!isAbsolute(config.testArgs[0] ?? "")) problems.push("NIGHTSHIFT_TEST_ARGV must start with an absolute path");
  if (!isAbsolute(config.coverageArgs[0] ?? "")) problems.push("NIGHTSHIFT_COVERAGE_ARGV must start with an absolute path");
  if (config.sonar.scanner && config.mode === "live" && !config.sonar.token) problems.push("NIGHTSHIFT_SCANNER needs SONAR_TOKEN");
  if (config.cycleMinutes > config.shiftMinutes) problems.push("NIGHTSHIFT_CYCLE_MINUTES is longer than the shift");
  if (config.tirion.permissionModeRaw !== undefined && config.tirion.permissionModeRaw !== "fail-on-ask" && config.tirion.permissionModeRaw !== "auto-approve-ask")
    problems.push("TIRION_PERMISSION_MODE must be fail-on-ask or auto-approve-ask");
  return problems;
}

function splitCommand(value: string): string[] {
  return value.split(" ").filter((part) => part !== "");
}

function absolute(path: string, cwd: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path);
}

function positive(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
