# Spec: src/chaos.ts (the pre-armed pull-the-plug test)

Imports: randomInt (node:crypto); type Config (./config.ts); RunLog (./log.ts); paths (./paths.ts); isAlive and type
ShiftState (./shift.ts); readJson, writeJsonAtomic (./store.ts). paths(config) gives .shift, .chaos, .lock, .current,
.logBase(shiftId), .stepOutput(cycleId, stepId).

## Exports
- `interface ChaosPlan { readonly armedAt: string; kills: Array<{ at: string; done: boolean; firedAt?: string; pid?: number; step?: string; skipped?: string }> }`
- `armChaos(config, count: number, now: Date): ChaosPlan`
- `async runChaos(config, sleep = (ms) => new Promise(r => setTimeout(r, ms))): Promise<number>` (returns kills fired)
- `isWorkingMoment(current: { stepId?: string; cycleId?: string } | undefined, planned: { item?: unknown } | undefined): boolean`

## armChaos
Pick `count` random moments inside the shift, away from its first and last stretch, at which the chaos unit will
SIGKILL the crew (armed before the shift starts so nobody touches the run).
- shift = readJson(paths.shift). start = shift ? startedAt : now; end = shift ? deadline : now + shiftMinutes min.
- margin = min(30 min, (end - start) / 6). from = max(start + margin, now); to = end - margin.
- to <= from -> throw Error("the shift is too short to arm chaos kills").
- slice = (to - from) / count; kill i at = from + i*slice + randomInt(0, max(1, floor(slice))), as ISO, done false.
- plan = { armedAt: now ISO, kills }; writeJsonAtomic(paths.chaos, plan); return plan.

## runChaos (loop)
1. plan = readJson(paths.chaos); next = first kill with !done. No plan or no next -> return fired.
2. wait = next.at - Date.now(). wait > 0 -> await sleep(min(wait, 60 000)); continue.
3. shift = readJson(paths.shift); shift?.status === "finished" -> return fired.
4. target = await waitForWork (below). Undefined -> next.done = true, next.skipped = "no working cycle before the shift
   ended", write the plan, and when shift exists write to new RunLog(paths.logBase(shift.shiftId), { echo: true }) a CHAOS
   record "kill not fired: <skipped> (pre-armed at <plan.armedAt>)" with { shiftId, data: { skipped } }; continue.
5. lock = readJson<{pid}>(paths.lock); no lock or !isAlive(lock.pid) -> await sleep(5 000); continue.
6. process.kill(lock.pid, "SIGKILL"); fired += 1; next.done = true, firedAt = now ISO, pid = lock.pid, step = target;
   write the plan; when shift exists log CHAOS "pulled the plug: kill -9 pid <pid> during <target> (pre-armed at <armedAt>)"
   with { shiftId, data: { pid, step: target } }. Loop.

## Working moment
WORK_STEPS = fix, verify, ship, gate (Tirion editing, tests, a push, an analysis upload). isWorkingMoment is true only
when current.stepId is one of them AND planned.item is a non-null object (a cycle whose Planner found nothing is idle).
waitForWork (private, takes config AND the same injected `sleep` that runChaos got; it must wait only through that
sleep, never a timer of its own, because the tests pass a fake sleep): up to 21 600 tries, each followed by await sleep(1 000) (six hours): shift finished -> undefined; current = readJson(paths.current)
{ stepId?, cycle?, cycleId? }; when cycleId, planned = readJson(paths.stepOutput(cycleId, "plan")); when working, return
"cycle <cycle> step <stepId> on <item.key, or ? when the key is not a string>". After all tries -> undefined.
