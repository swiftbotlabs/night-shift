import { run } from "./exec.ts";

/** Trailer that ties every commit the crew makes to the step that made it; this is what makes effects idempotent. */
export const STEP_TRAILER = "Night-Shift-Step";
export const ITEM_TRAILER = "Night-Shift-Item";

export interface GitOptions {
  readonly bin: string;
  readonly cwd: string;
  readonly author: { readonly name: string; readonly email: string };
}

export class Git {
  readonly #options: GitOptions;

  constructor(options: GitOptions) {
    this.#options = options;
  }

  async exec(args: readonly string[]): Promise<string> {
    const { name, email } = this.#options.author;
    const env = { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
    const result = await run(this.#options.bin, args, { cwd: this.#options.cwd, env, timeoutMs: 120_000 });
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed (${result.code}): ${result.stderr.trim()}`);
    return result.stdout.trim();
  }

  async tryExec(args: readonly string[]): Promise<string | undefined> {
    try {
      return await this.exec(args);
    } catch {
      return undefined;
    }
  }

  head(ref = "HEAD"): Promise<string> {
    return this.exec(["rev-parse", ref]);
  }

  async branchExists(branch: string): Promise<boolean> {
    return (await this.tryExec(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) !== undefined;
  }

  /** The newest commit reachable from `ref` whose message carries `Night-Shift-Step: <stepKey>`. */
  async findStepCommit(ref: string, stepKey: string, trailer = STEP_TRAILER): Promise<string | undefined> {
    const out = await this.tryExec(["log", ref, "--format=%H", "--fixed-strings", `--grep=${trailer}: ${stepKey}`, "-n", "1"]);
    return out === undefined || out === "" ? undefined : out;
  }

  /** Throw away uncommitted changes left by a process that died mid-step. */
  async cleanWorkTree(): Promise<void> {
    await this.exec(["reset", "--hard", "--quiet"]);
    await this.exec(["clean", "-fd", "--quiet"]);
  }

  async isDirty(): Promise<boolean> {
    return (await this.exec(["status", "--porcelain"])) !== "";
  }

  async commitAll(subject: string, trailers: Readonly<Record<string, string>>): Promise<string> {
    await this.exec(["add", "--all"]);
    const body = Object.entries(trailers).map(([key, value]) => `${key}: ${value}`).join("\n");
    await this.exec(["commit", "--quiet", "-m", subject, "-m", body]);
    return this.head();
  }

  checkout(branch: string): Promise<string> {
    return this.exec(["checkout", "--quiet", branch]);
  }

  createBranch(branch: string, from: string): Promise<string> {
    return this.exec(["checkout", "--quiet", "-B", branch, from]);
  }

  async isAncestor(commit: string, ref: string): Promise<boolean> {
    return (await this.tryExec(["merge-base", "--is-ancestor", commit, ref])) !== undefined;
  }

  fetch(remote: string): Promise<string> {
    return this.exec(["fetch", "--quiet", remote]);
  }

  push(remote: string, branch: string): Promise<string> {
    return this.exec(["push", "--quiet", remote, `${branch}:${branch}`]);
  }

  /** Paths changed by one commit. */
  async changedFiles(commit: string): Promise<string[]> {
    const out = await this.exec(["show", "--name-only", "--format=", commit]);
    return out.split("\n").filter((line) => line !== "");
  }
}
