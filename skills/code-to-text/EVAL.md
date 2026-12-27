# What a good code-to-text answer looks like

## 1. Purpose, not paraphrase

**Input** `parseArgs(argv, flags)` validating against a closed flag table.

| | |
|---|---|
| GOOD | "Validates argv against a closed flag table, so an unknown flag is rejected before any command runs rather than silently ignored." |
| BAD | "This function is named parseArgs. It takes argv and flags and returns an object." |

The signature is already visible to the reader. Say what it is FOR and what
breaks without it.

## 2. Carry the "why" forward

If a comment explains a workaround, the explanation must keep that reasoning.
It is the part a reader cannot reconstruct from the code.

| | |
|---|---|
| GOOD | "numThreads is pinned to 1 because ORT builds its worker from a blob: URL, which Node cannot load." |
| BAD | "Sets numThreads to 1." |

## 3. Reviews name a line and a consequence

| | |
|---|---|
| GOOD | "If readFile throws here, the lock taken on line 40 is never released." |
| BAD | "Consider adding error handling." |
| BAD | "Great structure! One small nit..." — padding to soften |

## 4. Unseen code is marked as an assumption

| | |
|---|---|
| GOOD | "calls `ensureDir`, which appears to create the directory tree (not visible here)" |
| BAD | "calls ensureDir, which creates the directory and sets 0755 permissions" |

## Regression check

Ask for an explanation of a file whose first function has a non-obvious
comment. If the answer restates the signature and drops the comment's
reasoning, the skill is not being applied.
