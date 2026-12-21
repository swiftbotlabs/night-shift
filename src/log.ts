import { closeSync, fsyncSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** The event kinds a judge can grep for in the human log. */
export type LogKind =
  | "SHIFT_START"
  | "SHIFT_END"
  | "CRASH"
  | "PROCESS_EXIT"
  | "RESUME"
  | "SKIP"
  | "REDO"
  | "STEP_START"
  | "STEP_DONE"
  | "STEP_FAIL"
  | "CYCLE_START"
  | "CYCLE_DONE"
  | "WAIT"
  | "GATE"
  | "ANALYSE"
  | "ROLLBACK"
  | "CHAOS"
  | "HEARTBEAT"
  | "REPORT"
  | "INFO"
  | "WARN";

export interface LogRecord {
  readonly at: string;
  readonly kind: LogKind;
  readonly msg: string;
  readonly shiftId?: string;
  readonly cycle?: number;
  readonly step?: string;
  readonly stepNo?: number;
  readonly stepCount?: number;
  readonly role?: string;
  readonly pid: number;
  readonly data?: Record<string, unknown>;
}

export type LogFields = Omit<LogRecord, "at" | "kind" | "msg" | "pid">;

/** One fixed-width line for people: `<time>  <kind padded to 12><cycle><where> <msg>`. */
export function formatLine(record: LogRecord): string {
  let time = record.at.replace("T", " ");
  const dot = time.lastIndexOf(".");
  if (dot !== -1) {
    const z = time.indexOf("Z", dot);
    time = z === -1 ? time.slice(0, dot) : time.slice(0, dot) + time.slice(z);
  }
  const cycle = record.cycle === undefined ? "" : ` c${record.cycle}`;
  let where = "";
  if (record.stepNo !== undefined) {
    where = ` [${record.stepNo}/${record.stepCount ?? "?"}${record.role === undefined ? "" : ` ${record.role}`}]`;
  }
  return `${time}  ${record.kind.padEnd(12)}${cycle}${where} ${record.msg}`;
}

function appendLine(path: string, line: string): void {
  const fd = openSync(path, "a", 0o644);
  try {
    writeSync(fd, line + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export class RunLog {
  readonly jsonlPath: string;
  readonly textPath: string;
  private readonly echo: boolean;
  private readonly now: () => Date;

  constructor(basePath: string, options: { echo?: boolean; now?: () => Date } = {}) {
    this.jsonlPath = basePath + ".jsonl";
    this.textPath = basePath + ".log";
    this.echo = options.echo ?? true;
    this.now = options.now ?? (() => new Date());
    mkdirSync(dirname(basePath), { recursive: true });
  }

  write(kind: LogKind, msg: string, fields: LogFields = {}): LogRecord {
    const record: LogRecord = { at: this.now().toISOString(), kind, msg, pid: process.pid, ...fields };
    appendLine(this.jsonlPath, JSON.stringify(record));
    const toText = kind !== "HEARTBEAT" || record.data?.toText === true;
    if (toText) {
      const line = formatLine(record);
      appendLine(this.textPath, line);
      if (this.echo) process.stdout.write(line + "\n");
    }
    return record;
  }
}
