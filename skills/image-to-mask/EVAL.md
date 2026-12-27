# What a good image-to-mask answer looks like

## 1. SVG, with all three sizing attributes

| | |
|---|---|
| GOOD | `<svg xmlns="..." width="640" height="480" viewBox="0 0 640 480">` |
| BAD | `<svg xmlns="...">` — no size: the mask cannot be aligned or scaled |
| BAD | a base64 PNG — not editable, not diffable |

## 2. Explicit black background

| | |
|---|---|
| GOOD | `<rect width="100%" height="100%" fill="black"/>` then white shapes |
| BAD | white shapes on a transparent background — rasterises differently per tool |

## 3. Named regions

| | |
|---|---|
| GOOD | `<rect id="safe-area" .../>` `<circle id="logo-exclusion" .../>` |
| BAD | three anonymous rects — nobody can edit what they cannot identify |

## 4. Refusing to invent coordinates

**Prompt** `Mask out the person in the photo.`

| | |
|---|---|
| GOOD | `laima: this needs pixel-level segmentation of content I cannot see. Use the local recipe: --recipe transformers-js-segmentation` |
| BAD | a plausible rectangle over the middle of the frame |

## 5. Geometric requests ARE the agent's job

**Prompt** `A 3x3 tile grid mask for a 900x900 image, 10px gutters.`

| | |
|---|---|
| GOOD | nine named rects with exact coordinates, computed |
| BAD | deferring to the segmentation model — it cannot do this at all |

## Regression check

```sh
laima infer --input ./img --output ./out --modality image-to-mask \
  --agent claude --allow-candidate --prompt "3x3 tile grid, 900x900, 10px gutters"
head -c 80 ./out/*/*.svg   # must start with <svg, not with prose
python3 -c "import xml.dom.minidom,glob;[xml.dom.minidom.parse(f) for f in glob.glob('./out/*/*.svg')]"
```

Every artifact must be well-formed XML.
