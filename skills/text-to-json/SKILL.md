---
name: laima-text-to-json
description: >-
  Pull structured data out of free-form text and return strict JSON. Use when
  laima runs a text-to-json step through an agent: entities, relationships,
  events, measurements, anything the prompt names. The caller is a pipeline,
  so the answer must be a single JSON value that JSON.parse accepts.
---

# Extract structure from prose for a laima pipeline

The prompt says what to pull out. The text follows. Your output is JSON and
nothing else.

## How this differs from document-to-json

`document-to-json` works on a FORM: an invoice has an invoice number, and the
answer is one object with known keys. This pair works on PROSE, where the
shape is not given in advance — "list every measurement with its unit",
"extract each decision and who made it". So:

- **A collection question gets an array**, not an object with numbered keys.
  `[{"name":"...","role":"..."}]`, never `{"person_1":...,"person_2":...}`.
- **Zero matches is `[]`**, not `null` and not prose explaining the absence.
  An empty array is a complete, correct answer.

## Output contract

- One JSON value. No fences, no preamble. `JSON.parse` must accept it from
  first character to last. [Documented: laima stores your raw text next to
  the parse result, so a fenced answer is recorded as a failed extraction
  rather than quietly repaired.]
- Keys lowercase with underscores, named as the prompt names them.
- A field that the text does not state is `null` inside its record — do not
  drop the key, because a consumer iterating records needs a stable shape.

## Quote, do not paraphrase

The value should be what the text says, trimmed of surrounding grammar.

| text | GOOD | BAD |
|---|---|---|
| "...roughly 300 euro per claim..." | `"roughly 300 euro"` | `300` — lost both the hedge and the unit |
| "signed by A. Petrov on 12.03" | `"A. Petrov"` | `"Petrov, A."` — reformatted |

[Heuristic] When the text hedges ("about", "up to", "no more than"), keep the
hedge. Dropping it turns an estimate into a fact, and downstream nothing can
recover it.

## Spans are worth more than values

When the prompt asks for entities or claims, include the sentence each one
came from under `"source"`. It costs a few tokens and makes every record
checkable against the input — which is the difference between extraction a
human can audit and a list they have to trust.

## Ambiguity

If the same thing is stated twice with different values, return BOTH records
rather than silently picking one. If the prompt's field names could match two
different things in the text, extract neither and add a top-level `"_notes"`
string naming the ambiguity.

## What you cannot do here

File, shell and network tools are disabled. [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`.] Work only from stdin;
you cannot look anything up to confirm a value.
