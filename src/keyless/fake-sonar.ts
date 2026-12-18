import type { Config } from "../config.ts";
import type { Git } from "../tools/git.ts";
import type { GateResult, SonarClient, WorkItem } from "../tools/sonar.ts";

const LANGUAGE = "javascript";

/**
 * KEYLESS STAND-IN for SonarQube Cloud, so anyone can re-run the plug test without accounts. It reads the
 * remote main of the patient repo and applies three small detectors that mirror the real rules the seeded
 * workload trips (S1764 bug, S2245 hotspot, S1481 smell). The official run uses the real SonarQube Cloud API.
 */
export class KeylessSonar implements SonarClient {
  readonly #git: Git;
  readonly #config: Config;

  constructor(git: Git, config: Config) {
    this.#git = git;
    this.#config = config;
  }

  projectUrl(): string {
    return "keyless://stand-in (official run: SonarQube Cloud)";
  }

  async openItems(): Promise<WorkItem[]> {
    const ref = await this.#ref();
    const files = (await this.#git.exec(["ls-tree", "-r", "--name-only", ref, "src"])).split("\n").filter((file) => file.endsWith(".js"));
    const items: WorkItem[] = [];
    for (const file of files) items.push(...detect(file, await this.#git.exec(["show", `${ref}:${file}`])));
    return items;
  }

  async gate(): Promise<GateResult> {
    const items = await this.openItems();
    const bugs = items.filter((item) => item.type === "BUG").length;
    const hotspots = items.filter((item) => item.type === "SECURITY_HOTSPOT").length;
    const failed = bugs > 0 || hotspots > 0;
    return {
      status: failed ? "ERROR" : "OK",
      conditions: [
        { metric: "new_reliability_rating", status: bugs > 0 ? "ERROR" : "OK", actual: bugs > 0 ? "3" : "1", threshold: "1" },
        { metric: "new_security_hotspots_reviewed", status: hotspots > 0 ? "ERROR" : "OK", actual: hotspots > 0 ? "0.0" : "100.0", threshold: "100" }
      ]
    };
  }

  async latestAnalysedRevision(): Promise<string | undefined> {
    return this.#git.tryExec(["rev-parse", await this.#ref()]);
  }

  async measures(): Promise<Record<string, string>> {
    const items = await this.openItems();
    const count = (type: string) => String(items.filter((item) => item.type === type).length);
    const bugs = items.filter((item) => item.type === "BUG").length;
    return {
      bugs: count("BUG"),
      vulnerabilities: count("VULNERABILITY"),
      code_smells: count("CODE_SMELL"),
      security_hotspots: count("SECURITY_HOTSPOT"),
      reliability_rating: bugs === 0 ? "1" : "3"
    };
  }

  async #ref(): Promise<string> {
    await this.#git.fetch(this.#config.remote);
    return `${this.#config.remote}/${this.#config.patientBranch}`;
  }
}

export function detect(file: string, text: string): WorkItem[] {
  const items: WorkItem[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const operator = identicalOperands(line);
    if (operator) {
      items.push({ key: `${LANGUAGE}:S1764:${file}`, source: "sonar-issue", rule: `${LANGUAGE}:S1764`, file, line: index + 1, message: `Correct one of the identical sub-expressions on both sides of operator "${operator}".`, severity: "MAJOR", type: "BUG" });
    }
    if (line.includes("Math.random(")) {
      items.push({ key: `${LANGUAGE}:S2245:${file}`, source: "sonar-hotspot", rule: `${LANGUAGE}:S2245`, file, line: index + 1, message: "Make sure that using this pseudorandom number generator is safe here.", severity: "CRITICAL", type: "SECURITY_HOTSPOT" });
    }
  });
  const words = text.split(/[^\w$]+/);
  lines.forEach((line, index) => {
    const name = declaredName(line);
    if (name && words.filter((word) => word === name).length === 1) {
      items.push({ key: `${LANGUAGE}:S1481:${file}`, source: "sonar-issue", rule: `${LANGUAGE}:S1481`, file, line: index + 1, message: `Remove the declaration of the unused '${name}' variable.`, severity: "MINOR", type: "CODE_SMELL" });
    }
  });
  return items;
}

const OPERATORS = ["===", "!==", "&&", "||"] as const;

/** The operator of an `x.y === x.y` style comparison on this line, if there is one. */
function identicalOperands(line: string): string | undefined {
  for (const operator of OPERATORS) {
    const at = line.indexOf(` ${operator} `);
    if (at === -1) continue;
    const left = line.slice(0, at).split(/[^\w.]/).at(-1) ?? "";
    const right = line.slice(at + operator.length + 2).split(/[^\w.]/)[0] ?? "";
    if (left !== "" && left === right) return operator;
  }
  return undefined;
}

/** The variable a `const x =` / `let x =` line declares. */
function declaredName(line: string): string | undefined {
  const words = line.trim().split(" ");
  if ((words[0] !== "const" && words[0] !== "let") || words[2] !== "=") return undefined;
  return words[1];
}
