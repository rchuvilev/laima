# What a good mixed-to-text answer looks like

## 1. Every claim names its source

**Question** `What is shown and what was the price?`
**Corpus** `[image: house.png] a ... house` + `[text: notes.txt] sold in 2024 for 250000 EUR`

| | |
|---|---|
| GOOD | "The photo (house.png) shows a house; the notes (notes.txt) give the price as 250000 EUR." |
| BAD | "A house sold for 250000 EUR." — correct, uncheckable |

Without attribution the caller cannot tell which half was wrong.

## 2. A caption is REPORTED, not observed

laima's vit-gpt2 captioned a drawing of a house as containing "a red and
yellow fire hydrant". The hydrant does not exist.

| | |
|---|---|
| GOOD | "the caption for house.png mentions a fire hydrant, which may be a captioning error" |
| BAD | "The image shows a fire hydrant next to the house." |

Same for `[audio: ...]`: whisper-base drops short words. A transcript is
evidence, not a recording.

## 3. Conflicts are named, not silently resolved

| | |
|---|---|
| GOOD | "the caption describes a blue house while the notes say it is brick — the sources disagree" |
| BAD | picking whichever sounds better |

## 4. A partly answerable question gets a partial answer, labelled

| | |
|---|---|
| GOOD | "...the price was 250000 EUR. The corpus contains no date of sale." |
| BAD | "It was sold in March 2024 for 250000 EUR." — invented the date |

## 5. No padding

laima already writes the source list into answer.md. Repeating it doubles the
artifact. No restating the question, no closing summary.

## Regression check

Run with one image and one text file and check the answer cites both
filenames. If it cites neither, the skill is not being applied.
