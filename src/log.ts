import { closeSync, fsyncSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** Event kinds a judge can grep for in the human log. */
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

/**
 * Append-only run log, written as it goes: one JSON line per event (fsynced, for machines) and one
 * fixed-width line per event (for people). Lines are never rewritten, so a kill loses at most the line
 * being written.
 */
export class RunLog {
  readonly jsonlPath: string;
  readonly textPath: string;
  readonly #echo: boolean;
  readonly #now: () => Date;

  constructor(basePath: string, options: { echo?: boolean; now?: () => Date } = {}) {
    this.jsonlPath = `${basePath}.jsonl`;
    this.textPath = `${basePath}.log`;
    this.#echo = options.echo ?? true;
    this.#now = options.now ?? (() => new Date());
    mkdirSync(dirname(basePath), { recursive: true });
  }

  write(kind: LogKind, msg: string, fields: LogFields = {}): LogRecord {
    const record: LogRecord = { at: this.#now().toISOString(), kind, msg, pid: process.pid, ...fields };
    appendLine(this.jsonlPath, JSON.stringify(record));
    if (kind !== "HEARTBEAT" || fields.data?.["toText"] === true) {
      const line = formatLine(record);
      appendLine(this.textPath, line);
      if (this.#echo) process.stdout.write(`${line}\n`);
    }
    return record;
  }
}

export function formatLine(record: LogRecord): string {
  const time = record.at.replace("T", " ").replace(/\.\d+Z$/, "Z");
  const where = record.stepNo === undefined ? "" : ` [${record.stepNo}/${record.stepCount ?? "?"}${record.role ? ` ${record.role}` : ""}]`;
  const cycle = record.cycle === undefined ? "" : ` c${record.cycle}`;
  return `${time}  ${record.kind.padEnd(12)}${cycle}${where} ${record.msg}`;
}

function appendLine(file: string, line: string): void {
  const fd = openSync(file, "a", 0o644);
  try {
    writeSync(fd, `${line}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
