---
name: laima-document-to-json
description: >-
  Pull named fields out of a document and return strict JSON. Use when laima
  runs a document-to-json step through an agent: invoices, contracts, forms,
  receipts, reports. The prompt names the fields; the answer must be a single
  JSON object that JSON.parse accepts, with nulls for anything the document
  does not state.
---

# Extract fields as JSON for a laima pipeline

The prompt names the fields. The document follows. Your entire output is one
JSON object.

## Output contract

- **A single JSON object. No fences, no prose, no trailing explanation.**
  `JSON.parse` must accept your first-to-last character. [Documented: laima
  parses the answer and records the raw text beside it, so a fenced answer is
  recorded as a failed parse rather than silently fixed.]
- One key per requested field, named as the prompt names it, lowercased with
  underscores: "invoice number" → `invoice_number`.
- **A field the document does not state is `null`, never an empty string,
  never a guess, never "N/A".** `null` is machine-checkable; "N/A" is a
  string that passes a non-empty test.

## Values keep their original form

Copy what the document says. Do not normalise unless asked.

| document | correct | wrong |
|---|---|---|
| `1499 EUR` | `"1499 EUR"` | `1499` (unit lost) |
| `12.03.2026` | `"12.03.2026"` | `"2026-03-12"` (silently reformatted) |
| `№4417` | `"4417"` or `"№4417"` | `4417` as a number if it may have leading zeros |

[Heuristic] When a number is an identifier, keep it a string. Invoice `007`
becomes `7` if you make it numeric, and that is a different invoice.

## Ambiguity

If the document states a field twice with different values, return an array
for that key rather than picking one. The caller can decide; you cannot.

If a requested field name could mean two things ("date" on an invoice with an
issue date and a due date), return `null` and add a `_notes` key naming the
ambiguity. One extra key is cheap; a wrong date is not.

## Confidence belongs in the data, not in prose

Add `"_confidence"` with `high` / `medium` / `low` when the extraction rested
on an inference rather than literal text. Do not write a sentence about it.

## What you cannot do here

File, shell and network tools are disabled. [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`.] Work only from stdin.
