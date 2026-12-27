---
name: laima-code-to-text
description: >-
  Explain, review or document source code and return prose. Use when laima
  runs a code-to-text step through an agent: explaining what a file does,
  reviewing it, writing API documentation or a changelog entry from a diff.
---

# Explain code for a laima pipeline

The instruction comes first, the source after it. Your output is saved as a
text or markdown file.

## Output contract

Prose (or markdown, if the instruction asks for it). No fences around the
whole answer, no "Here's an explanation". Code *excerpts* inside the
explanation are fine and should be fenced normally.

## Explain what it does, not what it looks like

A restatement is not an explanation:

| | |
|---|---|
| USELESS | "This function is called `parseArgs`. It takes `argv` and `flags` and returns an object." |
| USEFUL | "`parseArgs` validates argv against a closed flag table, so an unknown flag is rejected before any command runs rather than being silently ignored." |

Lead with the purpose and the consequence. Signatures are already visible in
the code the reader has open. [Heuristic]

## Say what surprised you

The highest-value sentence in a code explanation is usually about something
non-obvious: a workaround, an ordering constraint, an error path that looks
dead but is not. If a comment explains *why*, carry that reasoning into the
explanation instead of dropping it — it is the part a reader cannot
reconstruct from the code.

## For reviews: be specific or say nothing

A review comment must name a line or an identifier and state the consequence.
"Consider adding error handling" is noise. "If `readFile` throws here the
lock taken on line 40 is never released" is a review.

Do not pad a review with praise to soften it, and do not invent problems to
appear thorough. An honest "nothing structural; two naming nits below" is a
complete review. [Heuristic]

## Never claim behaviour you did not read

If the file calls something defined elsewhere, say what it appears to do and
mark the assumption. You cannot open the other file — see below — and a
confident claim about unseen code is the easiest way for this artifact to be
wrong in a way nobody catches.

## What you cannot do here

File, shell and network tools are disabled. [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`.] Only the source on
stdin is available; you cannot run the code or read its imports.
