import { STEP_IDS } from "../../src/engine/types.ts";
import type { CycleEngine, CycleInput, EngineHooks, SavedCheckpoint, StepId } from "../../src/engine/types.ts";

/**
 * TEST-ONLY engine with the same checkpoint contract as the Omega engine (a checkpoint before the first step
 * and after every step, resume from `next`). It lets the supervisor, the idempotent steps and the kill/resume
 * path be tested on machines where Omega is not installed. The product always runs on the Omega engine.
 */
export function createEngine(hooks: EngineHooks): CycleEngine {
  return {
    name: "sequential-test",
    async run(input: CycleInput, saved: SavedCheckpoint | undefined): Promise<void> {
      const completed: StepId[] = saved ? [...(saved["completed"] as StepId[])] : [];
      const next: StepId[] = saved ? [...(saved["next"] as StepId[])] : [...STEP_IDS];
      if (!saved) hooks.saveCheckpoint({ engine: "sequential", completed, next });
      while (next.length > 0) {
        const stepId = next[0] as StepId;
        await hooks.runStep(stepId, input);
        completed.push(stepId);
        next.shift();
        hooks.saveCheckpoint({ engine: "sequential", completed: [...completed], next: [...next] });
      }
    },
    describe(saved: SavedCheckpoint) {
      return { completed: saved["completed"] as StepId[], next: saved["next"] as StepId[] };
    }
  };
}
