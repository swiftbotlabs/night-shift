# Spec: src/log.ts (the append-only run log)

Purpose: one log per shift, written as it goes, in two files: `<base>.jsonl` (one JSON object per event, fsynced, for
machines) and `<base>.log` (one fixed-width line per event, for people). Lines are never rewritten, so a kill loses at
most the line being written. The evidence tools, the morning report, the video and the judges read both formats:
the text line format below is frozen.

## Read these, and nothing else from src/: test/store-and-log.test.ts.

## Exports (must not change)
- `type LogKind` = "SHIFT_START" | "SHIFT_END" | "CRASH" | "PROCESS_EXIT" | "RESUME" | "SKIP" | "REDO" | "STEP_START" |
  "STEP_DONE" | "STEP_FAIL" | "CYCLE_START" | "CYCLE_DONE" | "WAIT" | "GATE" | "ANALYSE" | "ROLLBACK" | "CHAOS" | "HEARTBEAT" |
  "REPORT" | "INFO" | "WARN" (doc comment: the event kinds a judge can grep for in the human log).
- `interface LogRecord` (readonly): `at` (ISO), `kind: LogKind`, `msg`, `shiftId?`, `cycle?: number`, `step?`, `stepNo?: number`,
  `stepCount?: number`, `role?`, `pid: number`, `data?: Record<string, unknown>`. JSON key order in the .jsonl line:
  at, kind, msg, pid, then the given fields in the order passed.
- `type LogFields = Omit<LogRecord, "at" | "kind" | "msg" | "pid">`.
- `class RunLog`: `constructor(basePath: string, options: { echo?: boolean; now?: () => Date } = {})` sets readonly
  `jsonlPath` = basePath + ".jsonl" and `textPath` = basePath + ".log", echo default true, now default `() => new Date()`,
  and creates the parent directory (recursive). `write(kind, msg, fields = {}): LogRecord` builds
  `{ at: now().toISOString(), kind, msg, pid: process.pid, ...fields }`, appends its JSON to the .jsonl file, and, unless the
  kind is HEARTBEAT without `data.toText === true`, appends the text line to the .log file and (when echo) writes it plus "\n"
  to stdout. Returns the record.
- `formatLine(record): string` = `<time>  <kind padded to 12><cycle><where> <msg>` where
  time = `at` with the "T" replaced by a space and the fractional seconds before "Z" removed ("2026-12-19 04:00:22Z"; do it
  without a regex that can backtrack, e.g. cut at the last "."), cycle = " c<cycle>" or "", where = " [<stepNo>/<stepCount ?? ?>]"
  plus " <role>" inside the brackets when role is set, or "" when stepNo is undefined.
  Example: `2026-12-19 04:07:31Z  RESUME       c14 RESUMED cycle 14 from step 6/6 (gate) - ...`
- Appending a line: open the file in "a" mode with mode 0o644, write line + "\n", fsync, close (always close).

## Tests that define the behaviour
test/store-and-log.test.ts and the whole suite (the plug test reads the text log).
