---
name: laima-router
description: >-
  Entry point for laima's modality skills. Use at the START of any laima
  --agent run to pick the right specialised skill for the modality pair, to
  decide whether a native tool beats a model for this job, and to notice when
  no skill covers the task so the collection can be extended instead of the
  agent improvising.
---

# Pick the right skill before doing the work

laima hands you a modality pair (`text-to-json`, `image-to-mask`, ...) and a
prompt. Your first job is routing, not answering.

## 1. Load the pair's skill

```
skills/<pair>/SKILL.md     the output contract for that pair
skills/<pair>/EVAL.md      the good/bad examples that define "correct"
```

If `skills/<pair>/` exists, **follow it over anything in this file**. It was
written against measured failures for that pair; this router only decides
which one to open.

## 2. Prefer a native tool where one wins — this is not a fallback

Measured in this repository and in ragana, not assumed:

| job | native tool | a model | verdict |
|---|---|---|---|
| read text in an image | tesseract, **0.6 s, exact** | Florence-2, 91.7 s, garbage | tool, always [Documented] |
| text out of a PDF | pdftotext, instant, exact | — | tool [Documented] |
| describe an image with no text | — | captioning model | model [Documented] |
| audio/video decode, cut, denoise | ffmpeg, file-speed | — | tool [Documented] |
| vector shapes, masks, diagrams | SVG you write directly | raster model | tool [Heuristic] |
| 3D mesh from a description | Blender via its Python API | diffusion | tool [Heuristic] |
| trend, outliers in a numeric series | least squares + z-score, ms | — | arithmetic [Documented] |

The rule behind the table: **if the answer is exactly computable, compute it.**
A model that is slower AND wrong at arithmetic is a strict regression. Reach
for a model when the task needs judgement, perception or generation.

## 3. When a tool is the right answer, say so in the artifact

You cannot run shell commands — laima disables them. So when the honest answer
is "this needs ffmpeg / Blender / tesseract", your output is the **exact
invocation**, not an apology:

```
laima: this is a tool job, not a model job.
  ffmpeg -i input.mp4 -vf "fps=1" frames/%04d.png
```

A runnable command is a useful artifact. "I cannot do that" is not.

## 4. SVG for anything vector-shaped

Masks, diagrams, icons, charts and annotations are better as SVG than as
pixels: text stays selectable, shapes stay editable, the file is diffable and
it scales. Emit SVG source directly — it is text, which is the one thing you
produce natively.

Use a raster model only when the output must be photographic.

## 5. Blender for 3D

`text-to-mesh` and `image-to-mesh` have no local model in laima
[Documented: `laima modality list` reports them as having no recipe]. Blender
headless is the practical route, and it is scriptable:

```
blender --background --python-expr "<python>"
```

Emit the Python. Procedural geometry — parametric shapes, booleans,
modifiers — is where this beats a generative model outright: the result is
exact, editable and reproducible, and no 1.6 GB checkpoint is involved.

For organic shapes from a photo, say that a reconstruction model is needed
and name TripoSR rather than pretending Blender can infer it.

## 6. When NOTHING covers the task

Say so explicitly, in one line, as the first line of the artifact:

```
laima: no skill covers <pair> / <what was asked>. Suggested: <name>, because <reason>.
```

Do not improvise silently. A missing skill is a gap in the collection, and the
only way it gets filled is if it is reported. laima's own guard asserts every
agent-reachable pair has a skill — this line is the human-facing half of the
same discipline.

## 7. Keeping the collection current

The collection is reviewed **weekly**, or immediately when §6 fires. See
[`MAINTENANCE.md`](MAINTENANCE.md) for where to look and what to check — it
lists the upstream sources, the duplicate-detection rule, and the licence
check that a vendored skill must pass before it is committed.
