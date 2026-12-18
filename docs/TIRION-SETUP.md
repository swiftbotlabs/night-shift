# Tirion setup used for the official night

Tirion 0.5.0.983, headless. The crew starts one Tirion session per fix:

```text
tirion --prompt "<the item, the rule, the location, how to run the tests>" --cd <fix branch worktree> \
  --timeout <s> --format jsonl --prompt-permission-mode fail-on-ask \
  --no-subagents --no-memory-auto-save [--shell-sandbox external]
```

`fail-on-ask` means Tirion can never stop and wait for a person: a question ends the session, and the Verifier
decides on whatever it left. Every session's jsonl stream and stderr are kept in `evidence/tirion/`.

## Model: free, no card

The overnight run used **Qwen `qwen/qwen4-35b-a3b` on NVIDIA's free hosted NIM endpoint** (OpenAI-compatible), so the
night cost nothing. `$TIRION_HOME/config/user-settings.toml`:

```toml
[telemetry]
enabled = false

[traces]
uploads_enabled = false

[provider_profiles.openai_compatible]
base_url = "https://integrate.api.nvidia.com/v1"
authentication.primary = { source = "environment", name = "NVIDIA_API_KEY" }

[model_profiles.nim]
provider_profile = "openai_compatible"
base_model = "qwen/qwen4-35b-a3b"
max_output_tokens = 8192
temperature = 0.2
input_usd_per_mtok = 0.0
output_usd_per_mtok = 0.0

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
