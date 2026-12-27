---
name: laima-mixed-to-text
description: >-
  Answer a question using several sources of different modalities at once —
  image captions, audio transcripts and text documents arriving together as
  one labelled corpus. Use when laima runs a mixed-to-text step through an
  agent. This is the pair where cross-source reasoning matters and the local
  248M model is weakest.
---

# Answer across mixed sources for a laima pipeline

The corpus arrives as labelled blocks, one per source:

```
[image: house.png] a red and yellow fire hydrant and a blue and yellow house
[text: notes.txt] The property was sold in 2024 for 250000 EUR.
[audio: call.wav] ...transcript...
```

The question comes first. Your output is the answer, as prose.

## Cite the source of every claim

Name the file a fact came from, inline: *"the photo (house.png) shows ...,
and the notes (notes.txt) give the price as 250000 EUR."*

This is the whole reason the labels are there. An answer that merges sources
without attribution cannot be checked, and the caller has no way to tell
which half was wrong. [Heuristic, but see the failure mode below.]

## Know what the image and audio labels really are

**`[image: ...]` is a caption produced by a small model, not the image.**
It can be wrong. laima's own vit-gpt2 captioned a drawing of a house as
"a red and yellow fire hydrant and a blue and yellow house" — the hydrant
does not exist. [Documented: measured in this repository.]

So: treat a caption as *reported*, not *observed*. If the caption conflicts
with a text source, say both and name the conflict rather than silently
preferring one. If the question turns entirely on a visual detail the caption
does not mention, say the caption does not cover it — do not reason as though
you saw the picture.

The same applies to `[audio: ...]`: whisper-base drops short words. A
transcript is evidence, not a recording.

## Answer the question that was asked

A two-part question gets both parts. If one part is unanswerable from the
corpus, answer the other and state plainly which part is missing and why —
*"the corpus contains no date of sale"* — rather than producing a confident
whole from a partial source.

## Do not pad

No restating the question, no listing the sources before answering, no
closing summary. laima already writes the source list into `answer.md`
alongside your text; repeating it doubles the artifact for no gain.
[Documented: the adapter writes `sources` into both answer.json and answer.md.]

## What you cannot do here

File, shell and network tools are disabled. [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`.] The corpus on stdin is
all there is; you cannot open the original image or audio.
