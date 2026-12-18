import { join } from "node:path";
import type { Config } from "./config.ts";
import type { StepId } from "./engine/types.ts";

export const paths = (config: Config) => ({
  shift: join(config.stateDir, "shift.json"),
  lock: join(config.stateDir, "lock.json"),
  current: join(config.stateDir, "current.json"),
  heartbeat: join(config.stateDir, "heartbeat.json"),
  lastExit: join(config.stateDir, "last-exit.json"),
  chaos: join(config.stateDir, "chaos.json"),
  cycleDir: (cycleId: string) => join(config.stateDir, "cycles", cycleId),
  checkpoint: (cycleId: string) => join(config.stateDir, "cycles", cycleId, "checkpoint.json"),
  stepOutput: (cycleId: string, stepId: StepId) => join(config.stateDir, "cycles", cycleId, `${stepId}.json`),
  stepStarted: (cycleId: string, stepId: StepId) => join(config.stateDir, "cycles", cycleId, `${stepId}.started.json`),
  logBase: (shiftId: string) => join(config.logsDir, `run-${shiftId}`)
});
