# ADR 0004 — Script steps and coding agents as models

**Status:** accepted · **Date:** 2026-12-07

## Context

Two capabilities were requested: a step whose processor is a **Bun script the
user wrote**, and the option to use **Claude Code or Codex as the model** for a
step's task.

Both look like they need a new step "kind" in `project.json`. They do not. A
step already names a `taskId`, a recipe selection and a parameter object, which
is exactly enough:

| Requested | Expressed as |
|---|---|
| Script step | task `script`, pinned to `bun-script-transform`, parameter `script` |
| Agent model | task `summarization` (etc.), pinned to `claude-code-summarization` |

Adding a `kind` field would have meant a schema migration, a second notion of
"what a step is", and a GUI that knows something the CLI does not.

## Decision

### Script steps

New engine `bun-script`, adapter `src/core/engines/bun-script.ts`, task
`script`, recipe `bun-script-transform`. The script receives one JSON job on
stdin and writes into a staging directory it is handed:

```ts
const job = JSON.parse(await Bun.stdin.text());
// job.inputs, job.upstream, job.outputDir, job.parameters, job.instructions, job.mode
```

This is the only adapter that executes code laima did not write, so it carries
**two independent gates**, both tested:

1. **`--allow-script` is required.** A `project.json` is untrusted data that
   may arrive by clone or download; opening one must never suffice to execute
   the code it names. The grant is a run-time flag and is deliberately **not**
   persisted — a project file that carried its own permission would defeat the
   gate entirely. In the GUI it is a per-window checkbox.
2. **The script must resolve inside the project root**, via the existing
   `resolveWithin` (lexical *and* post-realpath), so `../../../../etc/...` and
   a symlink pointing outside are both refused with `E_PATH_FORBIDDEN` — even
   when the trust grant has been given.

The script is spawned argv-only, like every other engine.

### Agent engines

New engines `claude-code` and `codex`, adapter `src/core/engines/agent.ts`, and
six recipes (summarization, text-generation, translation × both agents). Flags
were read from the installed CLIs rather than assumed:

- `claude --print --output-format text --disallowed-tools Bash,Edit,Write,…`
- `codex exec --sandbox read-only --skip-git-repo-check --output-last-message <file> -`

Both receive the document and the instructions on **stdin**, and both are
invoked with their file-touching tools disabled: laima wants a text
transformation, not an agent loose in the filesystem.

## Consequences

- **`bun-script-transform` is `verified`; every agent recipe is `candidate`.**
  That asymmetry is the point. The script transport is qualified by
  `tests/integration/script-and-transport.test.ts` — the stdin job contract,
  output collection, and both refusals. What a user's script then *does* is
  their code, and the qualification note says so explicitly.
  The agents are candidate because running one costs the user real money under
  their own account and sends project content to a remote provider; a version
  probe is free, inference is not, and nothing here has run one. They are
  therefore gated behind `--allow-candidate` and carry `qualityPrior: null`.
- `requiresNetworkAtRuntime: true` is set on the agent recipes, so ranking and
  `doctor` can tell an offline user why they are not usable.
- The contract test "only builtin recipes are verified" was widened to
  "only first-party, no-download engines", with a second test asserting that no
  `native-cli` or worker engine claims verified. The protection that mattered —
  a third-party engine cannot claim to work — is unchanged and now stated
  twice.
- `model recommend --task summarization` already lists the agents, ranked, with
  `installed: true` when the binary is on PATH and the candidate status
  visible. No GUI-side special-casing was needed.
