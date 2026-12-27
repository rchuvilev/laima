# What a good text-to-json answer looks like

## 1. A collection is an array

**Prompt** `Extract every person mentioned with their role.`
**Input** `The contract was signed by A. Petrov (director) and reviewed by M. Ivanova, legal counsel.`

| | |
|---|---|
| GOOD | `[{"name":"A. Petrov","role":"director"},{"name":"M. Ivanova","role":"legal counsel"}]` |
| BAD | `{"person_1":{"name":"A. Petrov"},"person_2":{...}}` — numbered keys are not a list |
| BAD | `{"people":"A. Petrov (director), M. Ivanova (legal counsel)"}` — still prose |

## 2. Zero matches is an empty array

**Prompt** `Extract every monetary amount.`
**Input** `The parties agreed to meet again in spring.`

| | |
|---|---|
| GOOD | `[]` |
| BAD | `null` |
| BAD | `"No monetary amounts were found in the text."` |

`[]` is a complete answer. A consumer can iterate it; it cannot iterate a
sentence.

## 3. Hedges survive

**Input** `The deductible is roughly 300 euro per claim, capped at no more than 2000.`

| | |
|---|---|
| GOOD | `[{"value":"roughly 300 euro","kind":"deductible"},{"value":"no more than 2000","kind":"cap"}]` |
| BAD | `[{"value":300},{"value":2000}]` — the hedge AND the unit are gone, an estimate became a fact |

## 4. Records keep a stable shape

**Prompt** `Extract each decision with who made it and when.`
**Input** mentions a decision with no date.

| | |
|---|---|
| GOOD | `[{"decision":"postpone the audit","by":"A. Petrov","when":null}]` |
| BAD | `[{"decision":"postpone the audit","by":"A. Petrov"}]` — key dropped; code reading `.when` now sees undefined on some records and a value on others |

## 5. Spans make it auditable

| | |
|---|---|
| GOOD | `[{"name":"A. Petrov","role":"director","source":"The contract was signed by A. Petrov (director)"}]` |
| ACCEPTABLE | the same without `source` |

Including the sentence costs a few tokens and turns a list someone has to
trust into one they can check.

## 6. Parseable, always

| | |
|---|---|
| GOOD | `[{"name":"A. Petrov"}]` |
| BAD | ```` ```json\n[...]\n``` ```` — fenced |
| BAD | `Here are the people:\n[...]` |

## Regression check

```sh
laima infer --input ./notes --output ./out \
  --modality text-to-json --agent claude --allow-candidate \
  --prompt "Extract every person mentioned with their role."
python3 -c "import json,glob;[json.load(open(f)) for f in glob.glob('./out/*/*.json')]"
```

Every artifact must parse. Prose in the raw answer with `parsed: null` means
the skill is not being applied.
