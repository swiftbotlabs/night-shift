import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RunLog, formatLine } from "../src/log.ts";
import { readJson, writeJsonAtomic } from "../src/store.ts";

const scratch = join(import.meta.dirname, "..", ".test-scratch", "store");

test("atomic JSON write leaves no temp file and reads back", () => {
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  const file = join(scratch, "state.json");
  writeJsonAtomic(file, { step: 3 });
  writeJsonAtomic(file, { step: 4 });
  assert.deepEqual(readJson(file), { step: 4 });
  assert.deepEqual(readdirSync(scratch), ["state.json"]);
});

test("missing JSON file reads as undefined", () => {
  assert.equal(readJson(join(scratch, "nope.json")), undefined);
});

test("run log writes one JSON line and one readable line per event", () => {
  const base = join(scratch, "run-x");
  const log = new RunLog(base, { echo: false, now: () => new Date("2026-12-20T03:12:07.000Z") });
  log.write("RESUME", "RESUMED cycle 7 from step 4/6", { cycle: 7 });
  log.write("HEARTBEAT", "alive");
  const jsonl = readFileSync(`${base}.jsonl`, "utf8").trim().split("\n");
  const text = readFileSync(`${base}.log`, "utf8").trim().split("\n");
  assert.equal(jsonl.length, 2);
  assert.equal(text.length, 1, "heartbeats stay out of the human log unless asked");
  assert.equal(text[0], "2026-12-20 03:12:07Z  RESUME       c7 RESUMED cycle 7 from step 4/6");
});

test("formatLine shows step position and role", () => {
  const line = formatLine({ at: "2026-12-20T03:12:07.123Z", kind: "STEP_START", msg: "x", pid: 1, cycle: 2, stepNo: 4, stepCount: 6, role: "Verifier" });
  assert.equal(line, "2026-12-20 03:12:07Z  STEP_START   c2 [4/6 Verifier] x");
});
