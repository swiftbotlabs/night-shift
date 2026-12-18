import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep
} from "@future-agi/omega-core";
import type { AgentWorkflow, AgentWorkflowCheckpoint, AgentWorkflowStreamEvent } from "@future-agi/omega-core";
import { ROLES } from "../roles.ts";
import { STEP_IDS, isStepId } from "./types.ts";
import type { CycleEngine, CycleInput, EngineHooks, SavedCheckpoint, StepId } from "./types.ts";

/**
 * The production engine: one Omega workflow per cycle, one tool step per crew role. Omega records a checkpoint
 * after every superstep; we save it to disk (atomic rename) before the next step starts, and on restart
 * `AgentWorkflowRunner.resume` continues from it, so finished steps are not run again.
 */
export function createEngine(hooks: EngineHooks): CycleEngine {
  const tools = new ToolRegistry();
  for (const stepId of STEP_IDS) {
    tools.register(
      tool({
        name: toolName(stepId),
        description: `${ROLES[stepId].role}: ${ROLES[stepId].does}`,
        inputSchema: { cycleId: "string", cycle: "number" },
        execute: async ({ cycleId, cycle }: { cycleId: string; cycle: number }) => JSON.parse(JSON.stringify(await hooks.runStep(stepId, { cycleId, cycle })))
      })
    );
  }
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const workflow = cycleWorkflow();

  const onEvent = (event: AgentWorkflowStreamEvent): void => {
    if (event.kind !== "workflow.checkpointed" || !("checkpoint" in event)) return;
    hooks.saveCheckpoint({ engine: "omega", workflowRunId: event.workflowRunId, checkpoint: event.checkpoint } as unknown as SavedCheckpoint);
  };
  const runner = new AgentWorkflowRunner({ runtime, onEvent });

  return {
    name: "omega",
    async run(input: CycleInput, saved: SavedCheckpoint | undefined): Promise<void> {
      const output = saved
        ? await runner.resume(workflow, { input: { ...input } }, { checkpoint: checkpointOf(saved) })
        : await runner.run(workflow, { input: { ...input } });
      if (output.status !== "succeeded") throw new Error(`cycle workflow ended ${output.status}`);
    },
    describe(saved: SavedCheckpoint) {
      const checkpoint = checkpointOf(saved);
      return {
        completed: checkpoint.completedNodeIds.filter(isStepId),
        next: checkpoint.nextNodeIds.filter(isStepId)
      };
    }
  };
}

function cycleWorkflow(): AgentWorkflow {
  return defineWorkflow({
    id: "night-shift-cycle",
    name: "Night Shift cycle",
    steps: [
      inputStep(),
      ...STEP_IDS.map((stepId) =>
        toolStep(stepId, toolName(stepId), {
          label: ROLES[stepId].role,
          arguments: { cycleId: "{{input.cycleId}}", cycle: "{{input.cycle}}" },
          retry: { maxAttempts: 2, backoffMs: 5_000 }
        })
      ),
      outputStep("final", { inputFrom: "nodes.gate.content" })
    ]
  }).workflow;
}

function toolName(stepId: StepId): string {
  return `nightshift_${stepId}`;
}

function checkpointOf(saved: SavedCheckpoint): AgentWorkflowCheckpoint {
  return (saved as unknown as { checkpoint: AgentWorkflowCheckpoint }).checkpoint;
}
