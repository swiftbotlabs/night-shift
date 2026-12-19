import { spawn } from "node:child_process";
import { closeSync } from "node:fs";

export interface ExecResult {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export interface ExecOptions {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly input?: string;
  /**
   * Open file descriptors for the child's stdout and stderr: the child writes straight into them as it runs,
   * so nothing waits in this process's memory and a kill of the child still leaves what it streamed. The
   * descriptors are closed when the child ends; the result's stdout/stderr are then empty.
   */
  readonly stdoutFd?: number;
  readonly stderrFd?: number;
}

/** Run a program by absolute path with an argument list (never through a shell). */
export function run(command: string, args: readonly string[], options: ExecOptions): Promise<ExecResult> {
  return new Promise((resolveRun, rejectRun) => {
    const stdin = options.input === undefined ? "ignore" : "pipe";
    const stdout: number | "pipe" = options.stdoutFd ?? "pipe";
    const stderr: number | "pipe" = options.stderrFd ?? "pipe";
    const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: [stdin, stdout, stderr] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, options.timeoutMs)
      : undefined;
    if (options.stdoutFd === undefined) child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    if (options.stderrFd === undefined) child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
    child.once("error", (error) => {
      if (timer) clearTimeout(timer);
      rejectRun(error);
    });
    child.once("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      // The child is gone: the descriptors it wrote into are ours to close now.
      if (options.stdoutFd !== undefined) closeFd(options.stdoutFd);
      if (options.stderrFd !== undefined) closeFd(options.stderrFd);
      resolveRun({ code, signal, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut });
    });
    if (child.stdin) {
      // A child that exits before reading its input closes the pipe; that is not our failure (EPIPE).
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.input);
    }
  });
}

/** Close a file descriptor once; a descriptor already closed is not an error. */
function closeFd(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // already closed
  }
}

/** Last `lines` lines of a text, for logs. */
export function tail(text: string, lines = 20): string {
  return text.trimEnd().split("\n").slice(-lines).join("\n");
}
