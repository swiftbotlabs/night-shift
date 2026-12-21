import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join, sep } from "node:path";

import { run } from "./exec.ts";

/** Trailer that ties a crew commit to the step that made it. */
export const STEP_TRAILER = "Night-Shift-Step";
/** Trailer that ties a crew commit to the work item it belongs to. */
export const ITEM_TRAILER = "Night-Shift-Item";

const TIMEOUT_MS = 120_000;

export interface GitOptions {
  readonly bin: string;
  readonly cwd: string;
  readonly author: { readonly name: string; readonly email: string };
}

export class Git {
  private readonly options: GitOptions;

  constructor(options: GitOptions) {
    this.options = options;
  }

  async exec(args: readonly string[]): Promise<string> {
    const { bin, cwd, author } = this.options;
    const result = await run(bin, [...args], {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: author.name,
        GIT_COMMITTER_EMAIL: author.email,
      },
      timeoutMs: TIMEOUT_MS,
    });
    if (result.code !== 0) {
      throw new Error(`git ${args.join(" ")} failed (${result.code}): ${result.stderr.trim()}`);
    }
    return result.stdout.trim();
  }

  async tryExec(args: readonly string[]): Promise<string | undefined> {
    try {
      return await this.exec(args);
    } catch {
      return undefined;
    }
  }

  async head(ref = "HEAD"): Promise<string> {
    return this.exec(["rev-parse", ref]);
  }

  async branchExists(branch: string): Promise<boolean> {
    return (await this.tryExec(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) !== undefined;
  }

  async findStepCommit(ref: string, stepKey: string, trailer = STEP_TRAILER): Promise<string | undefined> {
    const found = await this.tryExec([
      "log",
      ref,
      "--format=%H",
      "--fixed-strings",
      `--grep=${trailer}: ${stepKey}`,
      "-n",
      "1",
    ]);
    return found === undefined || found === "" ? undefined : found;
  }

  async cleanWorkTree(): Promise<void> {
    await this.exec(["reset", "--hard", "--quiet"]);
    await this.exec(["clean", "-fd", "--quiet"]);
  }

  async isDirty(): Promise<boolean> {
    return (await this.exec(["status", "--porcelain"])) !== "";
  }

  async commitAll(subject: string, trailers: Readonly<Record<string, string>>): Promise<string> {
    await this.exec(["add", "--all"]);
    const trailerText = Object.entries(trailers)
      .map(([key, value]) => `${key}: ${value}`)
      .join("\n");
    await this.exec(["commit", "--quiet", "-m", subject, "-m", trailerText]);
    return this.head();
  }

  async checkout(branch: string): Promise<void> {
    await this.exec(["checkout", "--quiet", branch]);
  }

  async createBranch(branch: string, from: string): Promise<void> {
    await this.exec(["checkout", "--quiet", "-B", branch, from]);
  }

  async isAncestor(commit: string, ref: string): Promise<boolean> {
    return (await this.tryExec(["merge-base", "--is-ancestor", commit, ref])) !== undefined;
  }

  async fetch(remote: string): Promise<void> {
    await this.exec(["fetch", "--quiet", remote]);
  }

  async push(remote: string, branch: string): Promise<void> {
    await this.exec(["push", "--quiet", remote, `${branch}:${branch}`]);
  }

  async changedFiles(commit: string): Promise<string[]> {
    const output = await this.exec(["show", "--name-only", "--format=", commit]);
    return output.split("\n").filter((line) => line !== "");
  }

  async clearStaleLocks(): Promise<string[]> {
    const gitDir = (await this.exec(["rev-parse", "--absolute-git-dir"])).trim();
    const removed: string[] = [];

    const lockNames = [
      "index.lock",
      "HEAD.lock",
      "ORIG_HEAD.lock",
      "FETCH_HEAD.lock",
      "config.lock",
      "packed-refs.lock",
    ];
    for (const name of lockNames) {
      const candidate = join(gitDir, name);
      if (isRegularFile(candidate)) {
        rmSync(candidate);
        removed.push(name);
      }
    }

    const refsDir = join(gitDir, "refs");
    let refsIsDirectory = false;
    try {
      refsIsDirectory = lstatSync(refsDir).isDirectory();
    } catch {
      refsIsDirectory = false;
    }
    if (refsIsDirectory) {
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          const stats = lstatSync(full);
          if (stats.isDirectory()) {
            walk(full);
          } else if (stats.isFile() && entry.name.endsWith(".lock")) {
            rmSync(full);
            removed.push(full.slice(gitDir.length + 1).split(sep).join("/"));
          }
        }
      };
      walk(refsDir);
    }

    return removed.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}