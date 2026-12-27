# What a good text-to-code answer looks like

## 1. Code only — the file is executed, not read as a reply

**Prompt** `Write a Python function that returns the nth Fibonacci number.`

| | |
|---|---|
| GOOD | `def fib(n: int) -> int:` ... (file starts with the code) |
| BAD | `Here's a Python function:\n\n```python\ndef fib...` — prose + fence, and the fence lands in the .py file |

## 2. No placeholder bodies

| | |
|---|---|
| GOOD | a complete implementation |
| BAD | `def fib(n):\n    pass  # TODO: implement` |
| BAD | `def fib(n):\n    return 55  # example` — a hardcoded answer that passes one test |

A stub is a FAILED artifact, not a partial one. If the request cannot be
satisfied, emit one `# laima:` comment line saying why.

## 3. Scope matches the request

**Prompt** `Write a function to parse an ISO date string.`

| | |
|---|---|
| GOOD | one function, with the edge cases the request implies |
| BAD | a `DateParser` class, a CLI, logging, and a test suite |

Unrequested scope is the most common reason a generated file is unmergeable.

## 4. No invented APIs

| | |
|---|---|
| GOOD | standard library, or a comment noting the substitution |
| BAD | `from dateutil import isoparse_strict` — plausible, does not exist |

An invented import fails at load time, the most expensive moment to find it.

## Regression check

```sh
laima infer --input ./spec --output ./out --modality text-to-code --agent claude \
  --prompt "Write a Python function that reverses a string."
head -1 ./out/*/*.md    # must be code or a comment, never "Here"
```
