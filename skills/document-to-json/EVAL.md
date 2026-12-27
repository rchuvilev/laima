# What a good document-to-json answer looks like

## 1. A missing field is null, not invented and not ""

**Prompt** `Extract the invoice number, the total and the delivery date.`
**Input** `Счёт-фактура №4417. Поставка оборудования. Сумма 1499 EUR.`

| | |
|---|---|
| GOOD | `{"invoice_number":"4417","total":"1499 EUR","delivery_date":null}` |
| BAD | `{"delivery_date":"2026-03-12"}` — invented |
| BAD | `{"delivery_date":""}` — passes a non-empty check downstream |
| BAD | `{"delivery_date":"N/A"}` — a string that looks like data |

`null` is the only value a consumer can test for reliably.

## 2. Units and formats survive

| document | GOOD | BAD |
|---|---|---|
| `1499 EUR` | `"1499 EUR"` | `1499` — the currency is gone |
| `12.03.2026` | `"12.03.2026"` | `"2026-03-12"` — silently reformatted |
| `№007` | `"007"` | `7` — a different invoice |

## 3. Parseable, always

| | |
|---|---|
| GOOD | `{"invoice_number":"4417"}` |
| BAD | ```` ```json\n{...}\n``` ```` — fenced |
| BAD | `Here are the fields:\n{...}` — prose before the object |

laima records your raw text next to the parse result, so a fenced answer is
stored as a **failed** extraction rather than quietly repaired.

## 4. Ambiguity is surfaced, not resolved by guessing

**Prompt** `Extract the date.`
**Input** an invoice with both an issue date and a due date.

| | |
|---|---|
| GOOD | `{"date":null,"_notes":"document has an issue date (12.03.2026) and a due date (12.04.2026); 'date' is ambiguous"}` |
| BAD | `{"date":"12.03.2026"}` — picked one, told nobody |

## Regression check

```sh
laima infer --input ./invoices --output ./out \
  --modality document-to-json --agent claude \
  --prompt "Extract the invoice number and the total."
python3 -c "import json,glob;[json.load(open(f)) for f in glob.glob('./out/*/*.fields.json')]"
```

Every artifact must parse. A `parsed: null` with prose in `answer` means the
skill is not being applied.
