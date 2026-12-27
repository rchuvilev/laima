---
name: laima-text-to-mesh
description: >-
  Produce 3D geometry from a description. Use when laima runs a text-to-mesh
  step through an agent. Emit a Blender Python script: procedural geometry is
  exact, editable and reproducible, where a generative 3D model is none of
  those and laima has no local one.
---

# 3D as a script, not as a checkpoint

## Why this is a tool job

laima has **no local text-to-3D recipe** [Documented: `laima modality list`
reports text-to-mesh with no recipe]. shap-e and LGM exist only as PyTorch
checkpoints; TripoSR has an ONNX conversion but does image-to-3D and stops at
scene codes, not a mesh.

Meanwhile most 3D asked for in a pipeline is **parametric**: a housing with
given dimensions, a gear with N teeth, a stand at a stated angle, a container
with a wall thickness. For those a script is strictly better than a model —
exact dimensions, editable afterwards, diffable in review, no 1.6 GB download
and no sampling lottery.

Reach for a reconstruction model only for organic shapes from a photograph,
and then say so by name instead of approximating.

## Output contract

Emit a **Blender Python script**, nothing else. No fences, no preamble.

```python
import bpy

# laima: parametric bracket, 80x40x6 mm, two M4 holes
bpy.ops.wm.read_factory_settings(use_empty=True)   # deterministic start
...
bpy.ops.wm.obj_export(filepath="out.obj")
```

Non-negotiable:

- **Start from `read_factory_settings(use_empty=True)`.** Without it the
  script inherits whatever is in the default scene — the cube, a camera, a
  lamp — and the export silently contains them.
- **Export explicitly** at the end (`wm.obj_export`, `export_scene.gltf`).
  A script that only builds the scene produces no artifact at all.
- **Units in the comment header.** Blender is unitless by default; "80" means
  nothing to a reader six months later.
- Name every object (`obj.name = "bracket"`). Exported meshes keep names, and
  that is what makes a multi-part file usable.
- Parameters as named constants at the top, not inline magic numbers. The
  whole advantage of a script is that it can be re-run with a change.

## How the caller runs it

```
laima: render with
  blender --background --python script.py
```

Give the command; you cannot run it.

## Prefer modifiers to raw vertex maths

`bpy.ops.mesh.primitive_*` plus boolean, array, bevel and solidify modifiers
produces clean, editable geometry. Hand-built vertex lists are brittle, hard
to review and usually wrong at the seams. [Heuristic]

## When it genuinely needs a model

```
laima: "a weathered dragon statue" is organic geometry from imagination, not
parametric. A text-to-3D model is needed; none is installed. Closest local
option: image-to-3D via TripoSR from a reference image.
```

That is a useful answer. A lumpy approximation built from spheres is not.

## What you cannot do here

File, shell and network tools are disabled [Documented: laima's agent adapter
passes `--disallowed-tools` / `--sandbox read-only`]. You cannot run Blender,
check that the script executes, or inspect the result — so keep it simple
enough to be right by construction.
