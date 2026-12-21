import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of the fake Tirion stand-in used in keyless mode. */
export const FAKE_TIRION: string = fileURLToPath(new URL("./keyless/fake-tirion.ts", import.meta.url));

/** How the crew talks to Tirion: real CLI or the keyless stand-in. */
export type Mode = "live" | "keyless";

/** How Tirion permission prompts are handled. */
export type PermissionMode = "fail-on-ask" | "auto-approve-ask";

/** Fully resolved crew configuration, built from the environment. */
export interface Config {
  /** "live" or "keyless" run mode. */
  readonly mode: Mode;
  /** Crew home directory; base for the state/logs/reports/evidence dirs. */
  readonly home: string;
  /** Directory for saved checkpoints and other state. */
  readonly stateDir: string;
  /** Directory for append-only logs. */
  readonly logsDir: string;
  /** Directory for generated reports. */
  readonly reportsDir: string;
  /** Directory for evidence artifacts. */
  readonly evidenceDir: string;
  /** Local checkout of the patient repository. */
  readonly patientDir: string;
  /** Branch of the patient repository to work on. */
  readonly patientBranch: string;
  /** Git remote name of the patient repository. */
  readonly remote: string;
  /** Length of one shift in minutes. */
  readonly shiftMinutes: number;
  /** Length of one cycle in minutes. */
  readonly cycleMinutes: number;
  /** Maximum attempts per item before giving up. */
  readonly maxAttemptsPerItem: number;
  /** Seconds between heartbeat writes. */
  readonly heartbeatSeconds: number;
  /** Engine identifier used by the crew. */
  readonly engine: string;
  /** SonarQube Cloud connection settings. */
  readonly sonar: {
    /** Base URL of the SonarQube server. */
    readonly baseUrl: string;
    /** SonarQube project key. */
    readonly projectKey: string;
    /** SonarQube analysis token, when provided. */
    readonly token?: string;
    /** Seconds to wait for an analysis to finish. */
    readonly analysisWaitSeconds: number;
    /** Seconds between analysis status polls. */
    readonly pollSeconds: number;
    /** SonarQube organization, when provided. */
    readonly organization?: string;
    /** Optional external scanner command, when provided. */
    readonly scanner?: readonly string[];
    /** Source directories to scan. */
    readonly sourceDirs: readonly string[];
  };
  /** Locations of the external binaries the crew runs. */
  readonly bins: {
    /** Path to the git executable. */
    readonly git: string;
    /** Path to the node executable. */
    readonly node: string;
    /** Tirion command as argv parts. */
    readonly tirion: readonly string[];
  };
  /** Tirion invocation settings. */
  readonly tirion: {
    /** Seconds before a Tirion run is killed. */
    readonly timeoutSeconds: number;
    /** Number of retries for a failed Tirion run. */
    readonly retries: number;
    /** Base seconds for exponential retry backoff. */
    readonly retryBaseSeconds: number;
    /** How permission prompts are handled. */
    readonly permissionMode: PermissionMode;
    /** Raw TIRION_PERMISSION_MODE value, when set. */
    readonly permissionModeRaw?: string;
  };
  /** Author identity used for commits. */
  readonly gitAuthor: {
    /** Author name. */
    readonly name: string;
    /** Author email. */
    readonly email: string;
  };
  /** Command used to run tests, when overridden. */
  readonly testCommand?: string;
  /** Directory containing the tests. */
  readonly testDir: string;
  /** Description of the test style in use. */
  readonly testStyle: string;
  /** Extra argv passed to the test runner. */
  readonly testArgs: readonly string[];
  /** Extra argv passed for coverage runs. */
  readonly coverageArgs: readonly string[];
  /** URL of the code under review, when provided. */
  readonly codeUrl?: string;
  /** Revision of the code under review, when provided. */
  readonly codeRev?: string;
}

/** Drop trailing "/" characters without a regex, so long runs cannot backtrack. */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

/** Split a value on single spaces, dropping empty parts. */
function splitSpaces(value: string): string[] {
  return value.split(" ").filter((part) => part.length > 0);
}

/** Read a positive number from the environment, falling back to the default. */
function positiveNumber(env: Readonly<Record<string, string | undefined>>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

/** Resolve p against cwd when it is not already absolute. */
function absolute(cwd: string, p: string): string {
  return isAbsolute(p) ? p : resolve(cwd, p);
}

/** Build the full crew configuration from the environment. */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): Config {
  const mode: Mode = env["NIGHTSHIFT_MODE"] === "keyless" ? "keyless" : "live";
  const home = absolute(cwd, env["NIGHTSHIFT_HOME"] ?? cwd);

  const tirionDefault =
    mode === "keyless"
      ? `${process.execPath} --disable-warning=ExperimentalWarning ${FAKE_TIRION}`
      : join(env["HOME"] ?? homedir(), ".local", "bin", "tirion");
  const tirionArgv = env["TIRION_BIN"] !== undefined ? splitSpaces(env["TIRION_BIN"]) : splitSpaces(tirionDefault);

  const scannerRaw = env["NIGHTSHIFT_SCANNER"];
  const scanner = scannerRaw !== undefined && scannerRaw !== "" ? splitSpaces(scannerRaw) : undefined;

  const sourceDirsRaw = env["NIGHTSHIFT_SOURCE_DIRS"];
  const sourceDirs =
    sourceDirsRaw === undefined
      ? ["src/"]
      : sourceDirsRaw.split(",").map((part) => part.trim()).filter((part) => part.length > 0);

  const node = env["NODE_BIN"] ?? process.execPath;
  const testArgsRaw = env["NIGHTSHIFT_TEST_ARGV"];
  const coverageArgsRaw = env["NIGHTSHIFT_COVERAGE_ARGV"];

  const permissionModeRaw = env["TIRION_PERMISSION_MODE"];
  const permissionMode: PermissionMode = permissionModeRaw === "auto-approve-ask" ? "auto-approve-ask" : "fail-on-ask";

  const sonarToken = env["SONAR_TOKEN"];
  const sonarOrganization = env["SONAR_ORGANIZATION"];
  const codeUrl = env["NIGHTSHIFT_CODE_URL"];
  const codeRev = env["NIGHTSHIFT_CODE_REV"];

  return {
    mode,
    home,
    stateDir: join(home, "state"),
    logsDir: join(home, "logs"),
    reportsDir: join(home, "reports"),
    evidenceDir: join(home, "evidence"),
    patientDir: absolute(cwd, env["NIGHTSHIFT_PATIENT_DIR"] ?? join(home, "patient")),
    patientBranch: env["NIGHTSHIFT_PATIENT_BRANCH"] ?? "main",
    remote: env["NIGHTSHIFT_REMOTE"] ?? "origin",
    shiftMinutes: positiveNumber(env, "NIGHTSHIFT_SHIFT_MINUTES", 375),
    cycleMinutes: positiveNumber(env, "NIGHTSHIFT_CYCLE_MINUTES", 15),
    maxAttemptsPerItem: positiveNumber(env, "NIGHTSHIFT_MAX_ATTEMPTS", 2),
    heartbeatSeconds: positiveNumber(env, "NIGHTSHIFT_HEARTBEAT_SECONDS", 60),
    engine: env["NIGHTSHIFT_ENGINE"] ?? "omega",
    sonar: {
      baseUrl: trimTrailingSlashes(env["SONAR_HOST_URL"] ?? "https://sonarcloud.io"),
      projectKey: env["SONAR_PROJECT_KEY"] ?? "",
      token: sonarToken !== undefined && sonarToken !== "" ? sonarToken : undefined,
      analysisWaitSeconds: positiveNumber(env, "NIGHTSHIFT_ANALYSIS_WAIT_SECONDS", 900),
      pollSeconds: positiveNumber(env, "NIGHTSHIFT_POLL_SECONDS", 30),
      organization: sonarOrganization !== undefined && sonarOrganization !== "" ? sonarOrganization : undefined,
      scanner,
      sourceDirs,
    },
    bins: {
      git: env["GIT_BIN"] ?? "/usr/bin/git",
      node,
      tirion: tirionArgv,
    },
    tirion: {
      timeoutSeconds: positiveNumber(env, "TIRION_TIMEOUT_SECONDS", 900),
      retries: positiveNumber(env, "TIRION_RETRIES", 3),
      retryBaseSeconds: positiveNumber(env, "TIRION_RETRY_BASE_SECONDS", 30),
      permissionMode,
      permissionModeRaw,
    },
    gitAuthor: {
      name: env["NIGHTSHIFT_GIT_NAME"] ?? "night-shift-crew",
      email: env["NIGHTSHIFT_GIT_EMAIL"] ?? "night-shift-crew@users.noreply.github.com",
    },
    testCommand: env["NIGHTSHIFT_TEST_COMMAND"] ?? "node --test",
    testDir: env["NIGHTSHIFT_TEST_DIR"] ?? "test/",
    testStyle: env["NIGHTSHIFT_TEST_STYLE"] ?? "node:test and node:assert",
    testArgs:
      testArgsRaw !== undefined && testArgsRaw !== "" ? splitSpaces(testArgsRaw) : [node, "--test", "--test-reporter=tap"],
    coverageArgs:
      coverageArgsRaw !== undefined && coverageArgsRaw !== ""
        ? splitSpaces(coverageArgsRaw)
        : [node, "--test", "--experimental-test-coverage", "--test-reporter=lcov", "--test-reporter-destination=coverage/lcov.info"],
    codeUrl: codeUrl !== undefined && codeUrl !== "" ? codeUrl : undefined,
    codeRev: codeRev !== undefined && codeRev !== "" ? codeRev : undefined,
  };
}

/** List configuration problems, in the order the spec defines them. */
export function configProblems(config: Config): string[] {
  const problems: string[] = [];
  const first = (parts: readonly string[]): string => parts[0] ?? "";

  if (config.mode === "live" && config.sonar.projectKey === "") {
    problems.push("SONAR_PROJECT_KEY is not set");
  }
  if (!isAbsolute(config.bins.git)) {
    problems.push("GIT_BIN must be an absolute path");
  }
  if (!isAbsolute(first(config.bins.tirion))) {
    problems.push("TIRION_BIN must start with an absolute path");
  }
  if (config.sonar.scanner !== undefined && !isAbsolute(first(config.sonar.scanner))) {
    problems.push("NIGHTSHIFT_SCANNER must start with an absolute path");
  }
  if (!isAbsolute(first(config.testArgs))) {
    problems.push("NIGHTSHIFT_TEST_ARGV must start with an absolute path");
  }
  if (!isAbsolute(first(config.coverageArgs))) {
    problems.push("NIGHTSHIFT_COVERAGE_ARGV must start with an absolute path");
  }
  if (config.sonar.scanner !== undefined && config.mode === "live" && config.sonar.token === undefined) {
    problems.push("NIGHTSHIFT_SCANNER needs SONAR_TOKEN");
  }
  if (config.cycleMinutes > config.shiftMinutes) {
    problems.push("NIGHTSHIFT_CYCLE_MINUTES is longer than the shift");
  }
  if (
    config.tirion.permissionModeRaw !== undefined &&
    config.tirion.permissionModeRaw !== "fail-on-ask" &&
    config.tirion.permissionModeRaw !== "auto-approve-ask"
  ) {
    problems.push("TIRION_PERMISSION_MODE must be fail-on-ask or auto-approve-ask");
  }
  return problems;
}