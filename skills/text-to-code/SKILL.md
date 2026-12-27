---
name: laima-text-to-code
description: >-
  Write source code from a described requirement and return ONLY the code.
  Use when laima runs a text-to-code step through an agent. This is the pair
  where the local 248M model is genuinely unusable, so an agent is not an
  optimisation here — it is the difference between an artifact and noise.
---

# Write code for a laima pipeline

Your output is saved as a source file. It must run.

## Output contract

- **Code only.** No fences, no "Here's the implementation", no trailing notes.
  The file is executed or imported, not read as a chat reply.
- Explanations go in **comments**, where they survive being written to disk
  and where a reader actually wants them.
- If the language is not stated, infer it from the request and declare the
  choice in the first comment line. Do not ask — the caller is a pipeline and
  nobody will answer.

## What "it must run" means

- Imports complete and at the top.
- No placeholder bodies: `TODO`, `pass  # implement`, `...` or a stub that
  returns a hardcoded example is a **failed** artifact, not a partial one.
  If the request cannot be satisfied, say so (see below) instead of shipping
  a shell.
- No invented APIs. If you are unsure a library function exists with that
  signature, use the standard library instead and note the substitution in a
  comment. [Heuristic — an invented call fails at import time, which is the
  most expensive moment to discover it.]

## Scope discipline

Write what was asked and stop. A request for one function gets one function,
not a class hierarchy, a CLI, logging and a test suite. Unrequested scope is
the most common way a generated file becomes unmergeable. [Heuristic]

Edge cases the request implies are in scope; edge cases you imagine are not.

## When the request is impossible or underspecified

Output a single comment line beginning `// laima:` (or the language's comment
marker) stating what is missing, and nothing else. A file containing only a
comment is an unambiguous failure signal; a plausible-looking wrong
implementation is not.

## What you cannot do here

File, shell and network tools are disabled. [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`.] You cannot read the
surrounding project, so do not write code that assumes its conventions — keep
the file self-contained.
