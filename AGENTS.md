# Working on this repository (for Tirion and any other coding agent)

- Node >= 22.18 runs the TypeScript directly (type stripping). Use erasable syntax only: no enums, no
  namespaces, no parameter properties. Import local files with the `.ts` extension.
- `npm run typecheck` and `npm test` must pass before a commit. `npm run plug-test` must print PLUG TEST PASSED.
- Never rename a step id in `src/engine/types.ts` (STEP_IDS): saved checkpoints name them.
- Every side effect of a step must check before it acts (see the `Night-Shift-Step` trailer in `src/tools/git.ts`).
- Run programs by absolute path with an argument list (`src/tools/exec.ts`); never through a shell.
- Use `node:crypto` for randomness, never `Math.random`.
- Logs are append-only. Never edit files under `logs/` or `reports/` by hand.
- Keep SonarQube Cloud clean: no new issues, every hotspot reviewed.
