---
name: laima-image-to-mask
description: >-
  Produce a mask or region annotation. Use when laima runs an image-to-mask
  step through an agent. Prefer SVG: a mask is a shape, and a shape described
  as vectors stays editable, diffable and resolution-independent, which a PNG
  of pixels does not.
---

# Masks as vectors, not pixels

## First: is this a model job at all?

laima ships SegFormer locally for semantic segmentation — it labels every
pixel and costs 215 s [Documented: measured in this repository]. Use it when
the question is *"which pixels are sky"*.

Use an agent when the mask is **geometric or rule-based**: crop boxes, safe
areas, a grid of tiles, a redaction region over known coordinates, a template
of shapes. Those are exactly computable, and a segmentation model is both
slower and less precise at them.

If the request is "segment this photo by content", say so and name the local
recipe rather than guessing at pixels you cannot see.

## Output contract

Emit **SVG source**, nothing else. No fences, no preamble — the artifact is
written to disk and opened.

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <rect x="0" y="0" width="640" height="480" fill="black"/>
  <rect x="120" y="60" width="300" height="200" fill="white"/>
</svg>
```

Rules that make a mask usable downstream:

- **Always set `width`, `height` AND `viewBox`.** Without the viewBox the mask
  does not scale with the image it masks; without width/height a rasteriser
  has to guess.
- **White is included, black is excluded**, on an explicit black background
  rect. A transparent background rasterises to black in some tools and white
  in others — the one place a mask must not be ambiguous.
- One `<path>`/`<rect>`/`<circle>` per region, each with an `id` naming what
  it covers. The id is what makes the file editable afterwards.
- Coordinates in the SOURCE image's pixel space. If the dimensions were not
  given, say so instead of assuming 512×512.

## Rasterising

The caller converts when they need pixels:

```
laima: rasterise with
  rsvg-convert -w 640 -h 480 mask.svg -o mask.png
  # or: ffmpeg -i mask.svg mask.png
```

Give the command; you cannot run it.

## What you cannot do here

You cannot see the image — only its path and whatever the prompt says about
it. File, shell and network tools are disabled [Documented: laima's agent
adapter passes `--disallowed-tools` / `--sandbox read-only`]. So never invent
coordinates for content you were not told about: ask for them, or describe
the mask parametrically in terms the caller can fill in.
