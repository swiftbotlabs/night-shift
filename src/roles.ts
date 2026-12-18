import type { StepId } from "./engine/types.ts";

/** The crew. Each step of a cycle is one role; the names show up in the run log and the Omega trace. */
export const ROLES: Record<StepId, { readonly role: string; readonly does: string }> = {
  scan: { role: "Dispatcher", does: "reads SonarQube Cloud issues, hotspots and the gate, and runs the tests" },
  plan: { role: "Planner", does: "picks the most severe open item that has attempts left" },
  fix: { role: "Fixer", does: "has Tirion fix the item on a branch and commits it with the step id" },
  verify: { role: "Verifier", does: "runs the tests on the fix branch; no new failures allowed" },
  ship: { role: "Shipper", does: "fast-forwards main and pushes, only if the Verifier passed" },
  gate: { role: "Gatekeeper", does: "waits for SonarQube Cloud to analyse the push, reads the gate, rolls back a regression" }
};
