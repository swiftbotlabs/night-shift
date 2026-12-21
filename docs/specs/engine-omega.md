# Spec: src/engine/omega.ts (the production cycle engine)

Purpose: run one crew cycle as an Omega workflow (`@future-agi/omega-core` 1.4.2) and continue a killed cycle from
its last Omega checkpoint, so finished steps are not run again.

## Public API (must not change: src/shift.ts and the tests import it)
- `export function createEngine(hooks: EngineHooks): CycleEngine` (types in src/engine/types.ts; do not edit that file).
- The returned engine has `name: "omega"`, `run(input, saved)` and `describe(saved)` as documented in types.ts.

## Frozen contracts (saved checkpoints and the evidence depend on them; changing any breaks resume)
- Workflow id `"night-shift-cycle"`, name `"Night Shift cycle"`.
- Nodes, in order: an input step, then one tool step per id in `STEP_IDS` (node id = the step id itself:
  scan, plan, fix, verify, ship, gate), then an output step with id `"final"` that takes its input from
  `"nodes.gate.content"`.
- Each tool step calls the tool named `nightshift_<stepId>`, with label `ROLES[stepId].role` (src/roles.ts),
  arguments `{ cycleId: "{{input.cycleId}}", cycle: "{{input.cycle}}" }` and retry `{ maxAttempts: 2, backoffMs: 5000 }`.
- Each tool is registered with name `nightshift_<stepId>`, description `"<role>: <does>"` from ROLES, input schema
  `{ cycleId: "string", cycle: "number" }`; it calls `hooks.runStep(stepId, { cycleId, cycle })` and returns the result
  as plain JSON (a JSON round trip of the step output).
- Saved checkpoint shape, passed to `hooks.saveCheckpoint` on every `workflow.checkpointed` stream event that carries
  a checkpoint: `{ engine: "omega", workflowRunId: <event.workflowRunId>, checkpoint: <event.checkpoint> }`.
  Other events are ignored.

## Behaviour
- Build one ToolRegistry with the six tools, an OmegaRuntime with those tools and an empty ProviderRegistry, the
  workflow above, and an AgentWorkflowRunner with the runtime and the event handler. Build them once per createEngine.
- `run(input, saved)`: with no `saved`, `runner.run(workflow, { input: { ...input } })`; with `saved`,
  `runner.resume(workflow, { input: { ...input } }, { checkpoint: saved.checkpoint })`. If the output status is not
  `"succeeded"`, throw `new Error("cycle workflow ended <status>")`.
- `describe(saved)`: from `saved.checkpoint`, `completed` = its `completedNodeIds` that are step ids (`isStepId`),
  `next` = its `nextNodeIds` that are step ids.

## Tests that define the behaviour
test/chaos.test.ts, test/rollback.test.ts, test/plug.test.ts and `npm run plug-test` (kill, resume from the saved
Omega checkpoint, no step run twice). The Omega API is in node_modules/@future-agi/omega-core (read its .d.ts files).

## The omega-core 1.4.2 API this module needs (all exported from "@future-agi/omega-core"; no need to read the library)
- `new ToolRegistry()`, `registry.register(tool({ name, description, inputSchema, execute }))`; `execute` receives the
  parsed arguments object and returns a JSON value.
- `new ProviderRegistry()`; `new OmegaRuntime({ tools, providers })`.
- `defineWorkflow({ id, name, steps })` returns an object whose `.workflow` is the `AgentWorkflow`.
- Steps: `inputStep()`; `toolStep(nodeId, toolName, { label, arguments, retry: { maxAttempts, backoffMs } })`;
  `outputStep(nodeId, { inputFrom })`.
- `new AgentWorkflowRunner({ runtime, onEvent })`; `onEvent(event: AgentWorkflowStreamEvent)`: the event has `kind`;
  a `"workflow.checkpointed"` event has `workflowRunId` and `checkpoint` (an `AgentWorkflowCheckpoint` with
  `completedNodeIds: string[]` and `nextNodeIds: string[]`).
- `await runner.run(workflow, { input })` and `await runner.resume(workflow, { input }, { checkpoint })` return an
  output with `status` (`"succeeded"` when the workflow finished).
- Types to import with `import type`: `AgentWorkflow`, `AgentWorkflowCheckpoint`, `AgentWorkflowStreamEvent`.
