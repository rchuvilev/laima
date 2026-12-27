# What a good text-to-mesh answer looks like

## 1. A clean scene, or the export is polluted

| | |
|---|---|
| GOOD | `bpy.ops.wm.read_factory_settings(use_empty=True)` first |
| BAD | building straight away — the default cube ends up in the .obj |

## 2. An export call exists

| | |
|---|---|
| GOOD | ends with `bpy.ops.wm.obj_export(filepath="out.obj")` |
| BAD | builds the scene and stops — zero artifacts, exit 0 |

## 3. Named parameters, not magic numbers

**Prompt** `A bracket 80x40x6 mm with two M4 holes 60 mm apart.`

| | |
|---|---|
| GOOD | `LENGTH_MM = 80` / `HOLE_D_MM = 4.2` ... then geometry from those |
| BAD | `bpy.ops.mesh.primitive_cube_add(size=80)` with 40, 6, 4.2 inline |

Re-running with a changed dimension is the entire point of a script.

## 4. Modifiers over vertex maths

| | |
|---|---|
| GOOD | cube + boolean difference with two cylinders |
| BAD | a hand-written list of 48 vertices and 92 faces |

## 5. Refusing organic geometry honestly

**Prompt** `A weathered dragon statue.`

| | |
|---|---|
| GOOD | `laima: organic geometry from imagination needs a text-to-3D model; none installed. Closest: TripoSR from a reference image.` |
| BAD | a "dragon" assembled from six scaled spheres and a cone |

## 6. Units stated

| | |
|---|---|
| GOOD | `# laima: bracket, dimensions in MILLIMETRES` |
| BAD | numbers with no unit anywhere |

## Regression check

```sh
laima infer --input ./spec --output ./out --modality text-to-mesh \
  --agent claude --allow-candidate --prompt "Bracket 80x40x6mm, two M4 holes 60mm apart"
head -3 ./out/*/*.py                     # must be code or a comment
grep -c "read_factory_settings" ./out/*/*.py   # must be 1
grep -cE "obj_export|export_scene" ./out/*/*.py # must be >= 1
blender --background --python ./out/*/*.py     # must produce the file
```
