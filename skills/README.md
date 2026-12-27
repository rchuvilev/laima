# laima modality skills

One skill per modality pair, handed to a coding agent (`--agent claude` or
`--agent codex`) through `--append-system-prompt-file`. They tell the agent
what a *good* answer for that pair looks like, so the same prompt produces a
usable artifact instead of prose about the artifact.

## Why these exist at all

laima's local recipes are small models: LaMini-Flan-T5 is 248M, whisper-base
is 77M. They are honest, offline and free, and they are **weak at open-ended
judgement** — summarising a contract, writing code, reasoning across several
documents. An agent is strong at exactly that and hopeless at the things the
local recipes do well (transcribing audio, embedding text, detecting objects).

So `--agent` is not a better backend for everything. It is a *different* one,
for the pairs where judgement beats throughput.

## Evidence notation

Borrowed from `calesthio/generative-media-skills`, because a skill that mixes
vendor facts with guesses is worse than no skill:

- **[Documented]** — stated by the tool's own documentation or `--help`.
- **[Inference]** — follows from documented behaviour, not stated directly.
- **[Heuristic]** — production advice; validate against your own outputs.

Facts here were verified **2026-12-27** against Claude Code 2.1.269. Treat
flags and limits as volatile and recheck before relying on them.

## What an agent may and may not do here

laima invokes agents with their file-touching and network tools disabled
(`--disallowed-tools Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch` for
Claude; `--sandbox read-only` for Codex). [Documented: the adapter's fixed
argv in `src/core/engines/agent.ts`]

This is deliberate. laima wants a *transformation*, not an agent loose in the
filesystem. A skill that tells the agent to "read the rest of the repo" or
"fetch the spec" will simply fail, and the skill is wrong, not the sandbox.

## Cost and privacy — say it plainly

Every agent run sends the input to a remote service under the user's own
account and **costs real money**. The local recipes do not. That is why every
agent recipe is a `candidate`, gated behind `--allow-candidate`, and why
`--agent` is opt-in rather than a default. [Documented: the recipe notes]

## Layout

```
skills/<modality-pair>/SKILL.md     the instruction given to the agent
skills/<modality-pair>/EVAL.md      what a good answer looks like, with examples
```

The pair name matches `laima modality list`, so `text-to-text` is the skill
used for `--modality text-to-text --agent claude`.
