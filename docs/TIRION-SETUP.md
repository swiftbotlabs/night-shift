# Tirion setup used for the official nights

Tirion 0.5.0.983, headless. The crew starts one Tirion session per fix (`src/tools/tirion.ts`):

```text
tirion --prompt "<the item, the rule, the location, how to run the tests>" --cd <fix branch worktree> \
  --timeout <s> --format jsonl --prompt-permission-mode <mode> \
  --no-subagents --no-memory-auto-save --shell-sandbox external [--reasoning-effort low]
```

Tirion never waits for a person. Every session's jsonl stream and stderr are kept, and packed with the run
(`runs/<shift>/tirion/`).

## The core rewrite (21 Dec 2026), the third night (22 Dec 2026, crew code `e04a700`) and the Verifier fix (23 Dec 2026)

- **Core rewrite**: one session per module through `bin/crew-tirion.sh`, inside the same sandbox as the crew, with
  `--prompt-permission-mode auto-approve-ask --reasoning-effort low --timeout 2400`, on the same Qwen model and
  endpoint as night 2, with `max_output_tokens = 32768` (16,384 ran out while a long module was being written).
  The prompts, streams and stderr of all 16 sessions are in `evidence/tirion-crew/` (`*-rw-*`).
- **Model change**: from 21 Dec about 07:10Z the NVIDIA endpoint answered every request with "429 rate limited"
  for hours. The rehearsal and the third night therefore ran Tirion on **Z.ai's free `glm-4.5-flash`** (OpenAI-compatible,
  tool calls work), chosen per run with `--config-set zai` in `TIRION_BIN`. Each session stream names its model.
  The third night ended red
  ([why](../runs/night-20261222-0000/)). On 23 Dec the NVIDIA endpoint answered again, and the sessions that closed the
  hole in the Verifier (`cb06143`, `e0a5b8b`) ran on Qwen, set up like the core rewrite. The settings added for Z.ai:

```toml
[model_profiles.zai]
provider_profile = "openai_compatible"
base_model = "glm-4.5-flash"
max_output_tokens = 16384
stream_idle_timeout_ms = 90000
temperature = 0.2
input_usd_per_mtok = 0.0
output_usd_per_mtok = 0.0

[config_sets.zai.provider_profiles.openai_compatible]
base_url = "https://api.z.ai/api/paas/v4"
authentication.primary = { source = "environment", name = "ZAI_API_KEY" }

[config_sets.zai.roles]
build = "zai"
plan = "zai"
ask = "zai"
utility = "zai"
freehand = "zai"
orchestrate = "zai"
```

## Night 2 (axios, 19 Dec 2026, crew code `c412417`)

- `--prompt-permission-mode auto-approve-ask`, `--reasoning-effort low`, timeout 2700 s (45 minutes) per session.
  The whole crew runs inside a bubblewrap sandbox that can reach the internet and nothing else on the machine, so a
  tool call that would ask for approval is approved instead of ending the session (`TIRION_PERMISSION_MODE`). Outside
  such a sandbox, keep the default `fail-on-ask`.
- Model: `qwen/qwen4-35b-a3b` on NVIDIA's free hosted endpoint, 16,384 output tokens, a 64,000-token working budget,
  and a 200 s stream idle timeout (the endpoint does not stream reasoning, so a long think is silence on the wire).
- The crew's environment for the fork (from the run's `nightshift.env`; the token lives in a separate file):

```bash
NIGHTSHIFT_PATIENT_BRANCH=v1.x
NIGHTSHIFT_SHIFT_MINUTES=375
NIGHTSHIFT_CYCLE_MINUTES=15
NIGHTSHIFT_SCANNER="sonar-scanner -Dsonar.sources=lib,index.js -Dsonar.tests=tests/unit -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info"
NIGHTSHIFT_TEST_ARGV="/usr/bin/node node_modules/vitest/vitest.mjs run --project unit --reporter=tap-flat"
NIGHTSHIFT_COVERAGE_ARGV="/usr/bin/node node_modules/vitest/vitest.mjs run --project unit --reporter=dot --coverage.enabled --coverage.provider=v8 --coverage.reporter=lcov --coverage.include=lib/** --coverage.include=index.js --coverage.reportsDirectory=coverage"
NIGHTSHIFT_SOURCE_DIRS=lib/,index.js
NIGHTSHIFT_TEST_DIR=tests/unit/
NIGHTSHIFT_TEST_STYLE="vitest (describe, it and expect imported from vitest), like the existing files there"
TIRION_TIMEOUT_SECONDS=2700
TIRION_PERMISSION_MODE=auto-approve-ask
```

## Night 1 (seeded bar-tab app, 18 Dec 2026, crew code `743e477`)

`--prompt-permission-mode fail-on-ask`: a question ends the session, and the Verifier decides on whatever it left.
Same model, with 8,192 output tokens.

## Model: free, no card

The first two nights used **Qwen `qwen/qwen4-35b-a3b` on NVIDIA's free hosted NIM endpoint** (OpenAI-compatible), so they cost
nothing. The relevant parts of `$TIRION_HOME/config/user-settings.toml` on night 2:

```toml
[telemetry]
enabled = false

[traces]
uploads_enabled = false

[feedback]
uploads_enabled = false

[provider_profiles.openai_compatible]
base_url = "https://integrate.api.nvidia.com/v1"
authentication.primary = { source = "environment", name = "NVIDIA_API_KEY" }

[model_profiles.nim]
provider_profile = "openai_compatible"
base_model = "qwen/qwen4-35b-a3b"
max_output_tokens = 16384
stream_idle_timeout_ms = 200000
temperature = 0.2
input_usd_per_mtok = 0.0
output_usd_per_mtok = 0.0

[context]
working_budget_tokens = 64000

[roles]
build = "nim"
plan = "nim"
ask = "nim"
utility = "nim"
freehand = "nim"
orchestrate = "nim"

[index]
when_to_index = "skip"
```

## What we tried first

A fully local model: llama.cpp serving Qwen3-4B-Instruct (Q4_K_M) on the same 8 GB CPU-only VM, through Tirion's
`llamacpp` provider profile. It ran, at about 3.5 output tokens a second, but in 19 minutes on a one-line fix it never
called Tirion's edit tool; it wrote "Here's the edit:" and stopped. A model that small cannot drive an agent loop on
this hardware, so we moved to the free hosted endpoint above. On a machine with a GPU, point `[roles]` at a local
profile instead; nothing in the crew changes.
