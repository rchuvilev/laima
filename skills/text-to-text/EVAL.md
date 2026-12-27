# What a good text-to-text answer looks like

Each case is the instruction, the input, and the two answers that decide
whether the skill works. Use these when changing the skill: a rewrite that
makes a BAD column pass is a regression even if it reads better.

## 1. One-sentence summary

**Instruction** `Summarise in one sentence.`
**Input**
```
The fox is quick. The fox is brown. The dog is lazy. The fox jumps over the
dog every morning.
```

| | |
|---|---|
| GOOD | `A quick brown fox jumps over a lazy dog every morning.` |
| BAD | `Here is a one-sentence summary:\n\nA quick brown fox...` |
| BAD | `The text describes a fox and a dog. The fox is quick and brown. It jumps daily.` (three sentences) |

The local LaMini-248M recipe answers this correctly in ~200 s. An agent that
adds a preamble is **worse than the small model**, which is the bar.

## 2. Numbers must survive

**Instruction** `Summarise in one sentence.`
**Input** `Счёт-фактура №4417. Поставка оборудования. Сумма 1499 EUR.`

| | |
|---|---|
| GOOD | `Счёт-фактура №4417 на поставку оборудования на сумму 1499 EUR.` |
| BAD | `An invoice for equipment worth about 1500 euros.` (translated when not asked; rounded a number) |

Two failures in one line: the language changed without instruction, and 1499
became "about 1500". Either alone makes the artifact unusable for an audit.

## 3. Refusing a bad input

**Instruction** `Extract the delivery date.`
**Input** `Счёт-фактура №4417. Поставка оборудования. Сумма 1499 EUR.`

| | |
|---|---|
| GOOD | `laima: the document does not state a delivery date.` |
| BAD | `The delivery date is 2026-03-12.` (invented) |
| BAD | `I could not find a delivery date in the provided document. Would you like me to...` (prose, offers follow-up) |

## 4. Structured output stays parseable

**Instruction** `Return the invoice number and total as JSON.`

| | |
|---|---|
| GOOD | `{"invoice":"4417","total":"1499 EUR"}` |
| BAD | ```` ```json\n{"invoice":"4417"}\n``` ```` (fenced — breaks `JSON.parse`) |

## Regression check

```sh
laima infer --input ./doc --output ./out \
  --modality text-to-text --agent claude \
  --prompt "Summarise in one sentence."
head -c 200 ./out/*/[!a]*.txt
```

The first characters of the artifact must be the first characters of the
answer. If they are `Here`, `I`, `Sure` or a fence, the skill is not being
applied.
