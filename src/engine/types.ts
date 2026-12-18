/** The steps of one cycle, in order. Their ids are frozen: a saved checkpoint names them, so renaming one breaks resume. */
export const STEP_IDS = ["scan", "plan", "fix", "verify", "ship", "gate"] as const;
export type StepId = (typeof STEP_IDS)[number];

export type JsonObject = { readonly [key: string]: unknown };

export interface CycleInput {
  readonly cycleId: string;
  readonly cycle: number;
}

/** A checkpoint as the engine saved it. Opaque to the supervisor except through `describe`. */
export type SavedCheckpoint = JsonObject;

export interface EngineHooks {
  /** Runs one step (with logging, markers and idempotency checks) and returns its output. */
  readonly runStep: (stepId: StepId, input: CycleInput) => Promise<JsonObject>;
  /** Persists a checkpoint durably before the next step starts. */
  readonly saveCheckpoint: (checkpoint: SavedCheckpoint) => void;
}

export interface CycleEngine {
  readonly name: string;
  /** Run a cycle from the start, or continue it from `saved` without re-running finished steps. */
  run(input: CycleInput, saved: SavedCheckpoint | undefined): Promise<void>;
  /** Which steps a saved checkpoint says are finished, and which run next. */
  describe(saved: SavedCheckpoint): { readonly completed: readonly StepId[]; readonly next: readonly StepId[] };
}

export type EngineFactory = (hooks: EngineHooks) => CycleEngine | Promise<CycleEngine>;

export function isStepId(value: string): value is StepId {
  return (STEP_IDS as readonly string[]).includes(value);
}
