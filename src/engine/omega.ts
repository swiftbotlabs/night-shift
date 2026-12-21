import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  type AgentWorkflow,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowStreamEvent,
  type JsonObject,
  type ToolDefinition
} from "@future-agi/omega-core";

import { ROLES } from "../roles.ts";
import {
  STEP_IDS,
  isStepId,
  type CycleEngine,
  type CycleInput,
  type EngineHooks,
  type SavedCheckpoint,
  type StepId
} from "./types.ts";

/** The tool a step calls, named after the step it runs. */
const toolNameOf = (stepId: StepId): string => `nightshift_${stepId}`;

/** One tool per step: it runs the step through the hooks and hands back the step output as plain JSON. */
const stepTool = (stepId: StepId, hooks: EngineHooks): ToolDefinition => {
  const { role, does } = ROLES[stepId];
  return {
    name: toolNameOf(stepId),
    description: `${role}: ${does}`,
    inputSchema: { cycleId: "string", cycle: "number" },
    execute: async (input: JsonObject) => {
      const output = await hooks.runStep(stepId, {
        cycleId: input.cycleId as string,
        cycle: input.cycle as number
      });
      return JSON.parse(JSON.stringify(output)) as JsonObject;
    }
  };
};

/** The cycle graph: an input step, one tool step per step id, then an output step fed by the gate's content. */
const cycleWorkflow = (): AgentWorkflow =>
  defineWorkflow({
    id: "night-shift-cycle",
    name: "Night Shift cycle",
    steps: [
      inputStep(),
      ...STEP_IDS.map((stepId) =>
        toolStep(stepId, toolNameOf(stepId), {
          label: ROLES[stepId].role,
          arguments: { cycleId: "{{input.cycleId}}", cycle: "{{input.cycle}}" },
          retry: { maxAttempts: 2, backoffMs: 5000 }
        })
      ),
      outputStep("final", { inputFrom: "nodes.gate.content" })
    ]
  }).workflow;

/** The checkpoint a saved run carries, as the runner expects it. */
const checkpointOf = (saved: SavedCheckpoint): AgentWorkflowCheckpoint =>
  saved.checkpoint as AgentWorkflowCheckpoint;

/**
 * Build the production cycle engine: one Omega workflow that runs a crew cycle and resumes a killed cycle from its
 * last Omega checkpoint, so finished steps are not run again.
 */
export function createEngine(hooks: EngineHooks): CycleEngine {
  const registry = new ToolRegistry();
  for (const stepId of STEP_IDS) {
    registry.register(stepTool(stepId, hooks));
  }

  const runtime = new OmegaRuntime({ tools: registry, providers: new ProviderRegistry() });
  const workflow = cycleWorkflow();

  const runner = new AgentWorkflowRunner({
    runtime,
    onEvent: (event: AgentWorkflowStreamEvent) => {
      if (event.kind === "workflow.checkpointed" && event.checkpoint !== undefined) {
        hooks.saveCheckpoint({
          engine: "omega",
          workflowRunId: event.workflowRunId,
          checkpoint: event.checkpoint
        });
      }
    }
  });

  return {
    name: "omega",
    async run(input: CycleInput, saved: SavedCheckpoint | undefined): Promise<void> {
      const runInput = { input: { ...input } };
      const output =
        saved === undefined
          ? await runner.run(workflow, runInput)
          : await runner.resume(workflow, runInput, { checkpoint: checkpointOf(saved) });
      if (output.status !== "succeeded") {
        throw new Error(`cycle workflow ended ${output.status}`);
      }
    },
    describe(saved: SavedCheckpoint): { readonly completed: readonly StepId[]; readonly next: readonly StepId[] } {
      const checkpoint = checkpointOf(saved);
      return {
        completed: checkpoint.completedNodeIds.filter(isStepId),
        next: checkpoint.nextNodeIds.filter(isStepId)
      };
    }
  };
}