> **Regenerated, not the raw morning report.** Regenerated on 2026-12-19 from this run's saved state
> (`state/`, `night-20261219-0400.jsonl`, `tirion/`) by the report generator of crew commit `2cb78bb`, with
> `bin/regenerate-morning-report.sh`. The raw original, written by the crew at the end of the night, is unchanged at
> [`morning-night-20261219-0400.md`](morning-night-20261219-0400.md) (SHA-256 in `SHA256SUMS.txt`). Two things differ: the
> "Needs you" section, and the end time on the Shift line (the crew wrote the raw report a few milliseconds before it
> saved `finishedAt` in `state/shift.json`, so the raw report has the clock time and this one has the saved time).
> The flagged lines were read from the patient's git history at the scanned commit; each link goes to the line
> with the same text at `d0b4227` (https://github.com/axios/axios).

# Morning report - night-20261219-0400

**Worked 6 h 20 m unattended, 19 cycles, crashed 3x, resumed 3x from the saved step, 8 item(s) fixed, 1 fix(es) rolled back by the gate, gate NONE -> OK at 04:28Z.**

- Shift: 2026-12-19T04:00:22.438Z -> 2026-12-19T10:20:22.414Z
- Steps skipped on resume (already done, not redone): 9; in-flight steps re-run idempotently: 0
- SonarQube Cloud: https://sonarcloud.io/project/overview?id=swiftbotlabs_axios-night-shift

## Needs you

### 1. `javascript:S2189` in `lib/utils.js:773`: Tirion says false positive
- SonarQube: BUG, BLOCKER, "'filter' is not modified in this loop." (cycle 1, scanned on `d0b4227`)
- Code: [lib/utils.js line 773 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/utils.js#L773)
- The flagged line: `} while (sourceObj && (!filter || filter(sourceObj, destObj)) && sourceObj !== Object.prototype);`
- Tirion's reason: The loop variable `sourceObj` is reassigned each iteration via `getPrototypeOf`, so the loop terminates; `filter` is a predicate parameter, not a loop counter, and S2189 does not apply.
- Tirion's session: `tirion/night-20261219-0400-c01_fix.jsonl`

### 2. `javascript:S3403` in `lib/adapters/adapters.js:83`: Tirion says false positive
- SonarQube: BUG, MAJOR, "Remove this "===" check; it will always be false. Did you mean to use "=="?" (cycle 6, scanned on `b6ca021`)
- Code: [lib/adapters/adapters.js line 83 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/adapters/adapters.js#L83)
- The flagged line: `if (adapter === undefined) {`
- Tirion's reason: The `=== undefined` check guards a dynamic `knownAdapters[...]` lookup that returns `undefined` for unknown adapter names (verified at runtime: `getAdapter('nonexistent')` throws `Unknown adapter`), so it is reachable and required; `==` would wrongly reroute documented `null`-entry adapters into the unknown-adapter error.
- Tirion's session: `tirion/night-20261219-0400-c06_fix.jsonl`

### 3. `javascript:S3403` in `lib/helpers/fromDataURI.js:28`: Tirion says false positive
- SonarQube: BUG, MAJOR, "Remove this "===" check; it will always be false. Did you mean to use "=="?" (cycle 7, scanned on `b6ca021`)
- Code: [lib/helpers/fromDataURI.js line 28 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/helpers/fromDataURI.js#L28)
- The flagged line: `if (asBlob === undefined && _Blob) {`
- Tirion's reason: The `asBlob === undefined` check is an intentional default (JSDoc `@param {?Boolean} asBlob`) that makes `asBlob` default to `true` when the optional argument is omitted, so the comparison is meaningful and not always false.
- Tirion's session: `tirion/night-20261219-0400-c07_fix.jsonl`

### 4. `failing-test`: open after 1 attempt(s)
- Failing test: "tests/unit/adapters/runtimeConsistency.test.js > runtime option consistency > services a timer after the leading byte at a rate of 0.5" (cycle 8, tests run on `b6ca021`)
- Last attempt: Tirion changed nothing; nothing to verify

### 5. `javascript:S3403` in `lib/helpers/validator.js:82`: Tirion says false positive
- SonarQube: BUG, MAJOR, "Remove this "===" check; it will always be false. Did you mean to use "=="?" (cycle 9, scanned on `b6ca021`)
- Code: [lib/helpers/validator.js line 82 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/helpers/validator.js#L82)
- The flagged line: `if (typeof options !== 'object' || options === null) {`
- Tirion's reason: `typeof null` is `'object'`, so the `options === null` comparison is a required null guard (exercised by the "should reject null options" test) and is not always false.
- Tirion's session: `tirion/night-20261219-0400-c09_fix.jsonl`

### 6. `javascript:S3403` in `lib/utils.js:499`: Tirion says false positive
- SonarQube: BUG, MAJOR, "Remove this "===" check; it will always be false. Did you mean to use "=="?" (cycle 10, scanned on `b6ca021`)
- Code: [lib/utils.js line 499 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/utils.js#L499)
- The flagged line: `if (obj === null || typeof obj === 'undefined') {`
- Tirion's reason: The `===` checks are a correct, necessary null/undefined guard on a dynamically-typed parameter that can genuinely be null or undefined at runtime (confirmed by the passing `forEach(undefined)` test), so SonarQube's "always false" claim is a static-analysis false positive.
- Tirion's session: `tirion/night-20261219-0400-c10_fix.jsonl`

### 7. `javascript:S7739` in `lib/cancel/CancelToken.js:27`: Tirion says false positive
- SonarQube: BUG, MAJOR, "Do not add `then` to an object." (cycle 11, scanned on `b6ca021`)
- Code: [lib/cancel/CancelToken.js line 39 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/cancel/CancelToken.js#L39)
- The flagged line: `this.promise.then = (onfulfilled) => {`
- Tirion's reason: The `then` assignment is on `this.promise` — a genuine Promise instance — and intentionally overrides it to implement the documented cancelable-promises pattern (returning a promise with a `.cancel()` that unsubscribes the cancellation listener); this is the deliberate, tested behavior of the deprecated CancelToken API, not an accidental `then` added to a non-thenable object.
- Tirion's session: `tirion/night-20261219-0400-c11_fix.jsonl`

### 8. `failing-test`: open after 1 attempt(s)
- Failing test: "tests/unit/core/Axios.test.js > core::Axios > request error stack decoration > preserves the caller when the reconstructed stack has two frames" (cycle 13, tests run on `1d2e38a`)
- Last attempt: Tirion did not finish: exit 143: warning: --timeout elapsed; cancelling the run and finalizing the session error: interrupted by termination signal (SIGTERM) next: continue it in the session with `tirion --resume sess_263938993abb3577`; nothing to verify

### 9. `javascript:S5332` in `lib/helpers/shouldBypassProxy.js:328`: Tirion says false positive
- SonarQube: VULNERABILITY, MINOR, "Using http protocol is insecure. Use https instead." (cycle 16, scanned on `fd37bd5`)
- Code: [lib/helpers/shouldBypassProxy.js line 328 at d0b4227](https://github.com/axios/axios/blob/d0b4227ce75fd93ff069aecda4b45361db4371cb/lib/helpers/shouldBypassProxy.js#L328)
- The flagged line: `trimmed = new URL('http://[' + trimmed + ']/').hostname.slice(1, -1);`
- Tirion's reason: The `http://` scheme at line 328 is only a syntactic wrapper for the WHATWG URL parser to normalize an IPv6 hostname string (bracket stripping and compression expansion) — no HTTP request is ever made, and the scheme has no effect on the parsed result (verified identical output for `http://` and `https://` across representative IPv6 inputs), so there is no insecure protocol usage to fix.
- Tirion's session: `tirion/night-20261219-0400-c16_fix.jsonl`


## Code health (SonarQube Cloud, whole repository)

| Measure | Start | End |
|---|---|---|
| Bugs | 7 | 6 |
| Vulnerabilities | 1 | 1 |
| Code smells | 20 | 13 |
| Security hotspots | 0 | 0 |
| Coverage | 90.8% | 90.8% |
| Reliability | E | E |
| Security | B | B |
| Maintainability | A | A |
| Lines of code | 6987 | 6986 |

## What happened overnight

- `04:06:58Z` **GATE** (cycle 1) gate NONE
- `04:24:27Z` **STEP_DONE** (cycle 2) Tirion fixed it in 1 attempt(s): commit 9316cfd (448.0 s)
- `04:28:25Z` **GATE** (cycle 2) gate NONE -> OK (analysis of 9316cfd)
- `04:50:58Z` **STEP_DONE** (cycle 4) Tirion fixed it in 1 attempt(s): commit 75af3fe (241.3 s)
- `05:28:17Z` **CHAOS** pulled the plug: kill -9 pid 2 during cycle 5 step fix on javascript:S7059:lib/cancel/CancelToken.js (pre-armed at 2026-12-19T04:00:17.037Z)
- `05:28:18Z` **PROCESS_EXIT** crew process ended: exited/137 (exit-code); systemd restarts it
- `05:28:42Z` **CRASH** previous supervisor pid 2 stopped without finishing during step 3/6 fix of cycle 5: exit exited/137 (exit-code); last heartbeat 05:27:23
- `05:28:42Z` **RESUME** (cycle 5) RESUMED cycle 5 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan
- `05:39:23Z` **STEP_DONE** (cycle 5) Tirion fixed it in 1 attempt(s): commit b6ca021 (640.6 s)
- `07:39:41Z` **CHAOS** pulled the plug: kill -9 pid 2 during cycle 12 step fix on javascript:S8786:lib/core/buildFullPath.js (pre-armed at 2026-12-19T04:00:17.037Z)
- `07:39:42Z` **PROCESS_EXIT** crew process ended: exited/137 (exit-code); systemd restarts it
- `07:40:04Z` **CRASH** previous supervisor pid 2 stopped without finishing during step 3/6 fix of cycle 12: exit exited/137 (exit-code); last heartbeat 07:38:44
- `07:40:04Z` **RESUME** (cycle 12) RESUMED cycle 12 from step 3/6 (fix) - steps 1-2 skipped, already done: scan, plan
- `07:50:36Z` **STEP_DONE** (cycle 12) Tirion fixed it in 1 attempt(s): commit 1d2e38a (631.5 s)
- `09:05:06Z` **STEP_DONE** (cycle 14) Tirion fixed it in 1 attempt(s): commit 9c47ea8 (1320.3 s)
- `09:07:17Z` **CHAOS** pulled the plug: kill -9 pid 2 during cycle 14 step gate on javascript:S8786:lib/utils.js (pre-armed at 2026-12-19T04:00:17.037Z)
- `09:07:18Z` **PROCESS_EXIT** crew process ended: exited/137 (exit-code); systemd restarts it
- `09:07:28Z` **CRASH** previous supervisor pid 2 stopped without finishing during step 6/6 gate of cycle 14: exit exited/137 (exit-code); last heartbeat 09:07:05
- `09:07:28Z` **RESUME** (cycle 14) RESUMED cycle 14 from step 6/6 (gate) - steps 1-5 skipped, already done: scan, plan, fix (9c47ea8), verify, ship (9c47ea8)
- `09:10:02Z` **ROLLBACK** (cycle 14) reverted 9c47ea8: it turned the SonarQube gate red
- `09:12:32Z` **GATE** (cycle 14) gate OK -> ERROR on 9c47ea8 (failed: new_coverage); rolled back; gate OK again on 4e717a9
- `09:16:52Z` **STEP_DONE** (cycle 15) Tirion fixed it in 1 attempt(s): commit fd37bd5 (162.9 s)
- `09:46:49Z` **STEP_DONE** (cycle 17) Tirion fixed it in 1 attempt(s): commit 241509a (161.5 s)
- `10:01:33Z` **STEP_DONE** (cycle 18) Tirion fixed it in 1 attempt(s): commit 0263ea8 (145.8 s)
- `10:16:22Z` **STEP_DONE** (cycle 19) Tirion fixed it in 1 attempt(s): commit 111011d (134.5 s)

## Work items

| Item | Status | Attempts | Commit | Cycle |
|---|---|---|---|---|
| `javascript:S2189:lib/utils.js` | needs-review | 1 | - | 1 |
| `javascript:S2187:tests/unit/adapters/formBodyLength.test.js` | fixed | 1 | `9316cfd` | 2 |
| `javascript:S2699:tests/unit/adapters/http.test.js` | fixed | 2 | `75af3fe` | 4 |
| `javascript:S7059:lib/cancel/CancelToken.js` | fixed | 1 | `b6ca021` | 5 |
| `javascript:S3403:lib/adapters/adapters.js` | needs-review | 1 | - | 6 |
| `javascript:S3403:lib/helpers/fromDataURI.js` | needs-review | 1 | - | 7 |
| `test:tests/unit/adapters/runtimeConsistency.test.js > runtime option consistency > services a timer after the leading byte at a rate of 0.5` | open | 1 | - | 8 |
| `javascript:S3403:lib/helpers/validator.js` | needs-review | 1 | - | 9 |
| `javascript:S3403:lib/utils.js` | needs-review | 1 | - | 10 |
| `javascript:S7739:lib/cancel/CancelToken.js` | needs-review | 1 | - | 11 |
| `javascript:S8786:lib/core/buildFullPath.js` | fixed | 1 | `1d2e38a` | 12 |
| `test:tests/unit/core/Axios.test.js > core::Axios > request error stack decoration > preserves the caller when the reconstructed stack has two frames` | open | 1 | - | 13 |
| `javascript:S8786:lib/utils.js` | fixed | 2 | `fd37bd5` | 15 |
| `javascript:S5332:lib/helpers/shouldBypassProxy.js` | needs-review | 1 | - | 16 |
| `javascript:S7773:lib/adapters/fetch.js` | fixed | 1 | `241509a` | 17 |
| `javascript:S7773:lib/adapters/http.js` | fixed | 1 | `0263ea8` | 18 |
| `javascript:S7773:lib/helpers/fromDataURI.js` | fixed | 1 | `111011d` | 19 |

## Gate history

- `04:06:58Z` cycle 1: **NONE**
- `04:28:25Z` cycle 2: **OK**
- `09:12:32Z` cycle 14: **ERROR**
- `09:12:32Z` cycle 14: **OK**

_Generated by the crew from its own run log (`logs/run-night-20261219-0400.jsonl`); nothing in this report was written by hand._
