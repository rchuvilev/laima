# Keeping the skill collection current

Reviewed **weekly**, and immediately whenever the router's §6 fires ("no skill
covers this pair"). The point is not to accumulate skills — it is to keep the
ones that are here correct, and to notice a gap before a user hits it.

## Where to look

| source | what it is | how to use it |
|---|---|---|
| `rchuvilev/vaidelots` | 6736 `SKILL.md` files, 5468 unique, clustered into 30 topics (`TOPICS.md`, `topics.json`) | the first place to search — it already aggregates 155 upstream repos |
| `anthropics/skills` | the official 19, plus `spec/` and `template/` | the reference for FORMAT, not for content |
| `calesthio/generative-media-skills` | per-modality provider skills (image, audio, 3D, video) | formats and evidence notation; the skills themselves are cloud-API-bound |
| `ComposioHQ/awesome-claude-skills`, `sickn33/agentic-awesome-skills` | curated lists, thousands of entries | breadth search when vaidelots has nothing |
| npm `@*/skills`, `*-agent-skills` | packaged collections | rarer, but versioned, which the GitHub ones are not |

## The weekly pass

1. **Gaps first.** `laima modality list` against `skills/`: every pair an agent
   can run must have `SKILL.md` + `EVAL.md`. The test suite asserts this, so a
   gap is a red build, not a judgement call.
2. **Search the sources above for the gap**, in that order. Prefer adopting a
   proven skill over writing one.
3. **Check what changed upstream** for skills already vendored. A skill that
   encodes a tool's flags rots when the tool changes.
4. **Re-run the EVALs.** A skill whose examples no longer reproduce is worse
   than no skill, because it is trusted.

## Before vendoring anything

- **Licence.** Must be compatible and recorded in the skill's front matter.
  A skill with no licence is not vendored, however good it is.
- **No cloud lock-in.** laima runs offline by default. A skill that assumes an
  API key belongs behind `--agent`, and must say so in its own description.
- **Deduplicate by content hash.** vaidelots alone holds 1273 exact duplicates
  across collections; copying a third one in helps nobody.
- **Rewrite the claims you cannot verify.** Keep the structure, drop vendor
  numbers nobody here measured, mark what remains as `[Documented]`,
  `[Inference]` or `[Heuristic]`.

## What NOT to add

- A skill per SaaS connector. vaidelots' largest topic is 771 of them; none
  helps a modality transformation.
- A skill that merely restates the model's own instruction-following. If the
  skill does not change the ARTIFACT, it is noise in the context window.
- Anything whose EVAL you cannot write. If "good" cannot be stated as
  good/bad example pairs, the skill is not yet understood well enough.
