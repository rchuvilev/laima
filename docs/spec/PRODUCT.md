# Product requirements — laima 1.0

## Product model

A user can start from a task, a folder, or a model. The normal interaction is open/create project → choose step → choose input type and folder → select target and model modality → select hardware-ranked recipe → approve missing downloads → choose output folder → execute → inspect outputs → reuse as input of another step. CLI users can do the same without GUI. The app must not require prior knowledge of model formats or engine flags.

Terminology: modality = semantic data type; task = operation; recipe = a pinned executable implementation of a task, including engine, model variant and preprocessing; artifact = typed file plus metadata; step = persisted task configuration; run = immutable execution attempt; project = portable directory of steps and files. Model family and executable variant are distinct.

## Normative requirements

| ID | Requirement |
|---|---|
| P01 | Open, create, rename, close, reopen and switch multiple project folders; closing a tab never deletes files. |
| P02 | Portable versioned project.json with stable IDs, relative paths by default, ordered steps, explicit dependencies; validate and migrate safely. |
| P03 | Native folder dialogs and support spaces, Unicode, long paths and empty directories; report permissions failures. |
| P04 | Persist project changes atomically with revision conflict detection; no silent overwriting external CLI edits. |
| P05 | Project duplication/export with explicit choice to include context/results; never include secrets/model weights by default. |
| U01 | Top tabs for projects, plus/open/close and active indication; bottom tabs for steps, add/rename/duplicate/delete/reorder/disable; status independent of selection. |
| U02 | Central resizable three-column workspace; keyboard accessible, scrollable, responsive to minimum window width, native light/dark theme; React and vanilla CSS only. |
| U03 | Input column: type Auto/explicit, folder or upstream reference, file inventory, include/exclude glob, recursion, mode, instructions, validation, preview. |
| U04 | Inference column: target, compatible modalities, ranked recipes, installation state, explanation of ranking, quality/speed/lightweight presets, dynamic typed parameter fields and advanced settings. |
| U05 | Output column: directory, formats, naming, collision policy, expected vs actual files, previews, open folder, use as next input. |
| U06 | Run step/all/from/to/outdated, stop, retry; disabled controls with reason, live progress/logs, errors and remediation. |
| U07 | Show exact safely generated CLI representation (copy); all core actions call real CLI, no duplicate domain logic in React. |
| U08 | Model/dependency install dialog: source, pinned revision, license, downloads, peak memory estimate, disk requirement, backend, confirmation, progress, cancel/resume/retry, failure reason. |
| U09 | Global system/model manager: hardware, engine versions, installed/downloadable/unavailable recipes, disk use, benchmark, uninstall with references and confirmation. |
| U10 | Persist only presentation/navigation in localStorage; IndexedDB disposable large UI caches; portable settings via CLI JSON; stable WebView origin or explicit recovery. |
| U11 | Render text/code, image, audio, video, table/JSON, annotations, vectors and 3D (basic preview or external open if unsupported); no separate mandatory studio screens. |
| C01 | Bun/TypeScript standalone CLI is authoritative application interface; GUI launches it; no compulsory daemon or web server. |
| C02 | Every domain operation has help, typed arguments, JSON output, structured errors; long jobs support JSONL events and cancellation. |
| C03 | Noninteractive execution never prompts; missing approval returns actionable error; terminal may prompt only on TTY. |
| C04 | CLI supports standalone inference and project operations; works without Neutralino or browser storage. |
| C05 | Model, task, modality, recipe, engine catalogs are queried by CLI, not hardcoded UI; registry is versioned. |
| F01 | FS is canonical for project data, installed dependencies, outputs and run metadata; no mandatory SQLite. |
| F02 | Scan and classify input using format inspection where practical, deterministic ordering, explicit size limits and selection; ignore control files unless explicitly selected. |
| F03 | Support per-file batch, joint context and aggregate modes where recipe allows; validate required roles and context capacity; never silently truncate. |
| F04 | Normalize supported inputs with registered converters; do not equate a PDF/video container with native model modality. |
| F05 | Produce typed artifact manifests with provenance, hashes, MIME, role, paths and run ID; allow ordinary folders without manifests. |
| F06 | Write to per-run staging; validate before publishing; no default overwrite; preserve last successful output on failure/cancel. |
| W01 | Ordered linear workflow, explicit fromStep/output-port references, manual external folder sources; validate references, no cycles/forward dependencies. |
| W02 | Sequential execution and fail-fast by default; rerun step, range, outdated; skip only if downstream inputs remain valid. |
| W03 | Fingerprint inputs, config, recipe/version, engine, preprocessing and resolved parameters; mark dependent results stale transitively. |
| W04 | Persist run status and logs; recover interrupted runs on restart; distinguish queued/running/succeeded/failed/cancelled/skipped/stale. |
| W05 | Prevent conflicting writers and incompatible concurrent runs; stable run IDs, locks with safe stale recovery. |
| M01 | Catalog covers text/code, image/vision, audio/speech/music, video, 3D, documents, structured data, tensors/embeddings, time series, mixed inputs, stream and action outputs. |
| M02 | Filter by task, input/output roles, actual engine/model support, OS/arch/backend, memory/disk, installation feasibility, policy and licenses. |
| M03 | Rank feasible candidates by task quality, measured/predicted speed, peak memory and readiness; explain scores and uncertainty; distinguish estimates from measured. |
| M04 | Discover hardware and runtimes; benchmark exact recipe/parameters/device; cache and invalidate results on relevant changes. |
| M05 | Allow auto and pinned recipe selection; persist resolved recipe per run; do not silently change pinned models. |
| M06 | Search remote HF catalog, but only vetted executable recipes are runnable; unsupported search results clearly labeled. |
| M07 | Download exact files/revisions, validate integrity, resume when server permits, handle auth/gated licenses, atomic install, dedupe, no implicit downloads. |
| M08 | Detect/install pinned engine binaries or isolated workers; smoke test; no arbitrary model repo code execution by default. |
| M09 | All catalog families have at least one certified executable recipe on a declared platform for release; unavailable on this device is a visible state, not a fake option. |
| M10 | Native CLI first, Bun/JS workers next, optional platform-specific/Python workers as required; no global Python/Docker requirement. |
| R01 | Engine subprocesses use argument arrays, explicit cwd, constrained environment and streaming stdout/stderr; parse actual progress, no fabricated percentages. |
| R02 | Cancellation cleans up process tree and temporary artifacts; resource guard prevents known unsafe loads; clear failure on OOM. |
| R03 | Request/response, output stream, batch and bounded live streams through common run protocol; live sources require explicit permissions and stop controls. |
| R04 | Deterministic utilities (FFmpeg, parsers etc.) use same step/recipe contract without needing model weights. |
| S01 | Offline inference after installation; no telemetry/remote context upload by default; catalog/download networking only with user intent. |
| S02 | Restrict native APIs, trusted local UI, no arbitrary executable flags from untrusted project/catalog, path traversal and symlink escape defenses. |
| S03 | Secrets in environment or OS credential facility, never project/settings/logs; redact sensitive tokens and content in diagnostics. |
| S04 | Check licenses, provenance, checksums, archive safety; never execute remote scripts automatically; explicit trust for custom scripts and action execution. |
| S05 | No destructive operation without clear confirmation; safe delete and uninstall; actions are data by default and not automatically executed. |
| N01 | TypeScript strict, minimal dependencies, pure CSS, Bun tests, deterministic fixtures, documented CLI/JSON schemas. |
| N02 | Build reproducibly with pinned lockfiles/catalogs; standalone CLI and packaged Neutralino GUI; clean machine smoke test. |
| N03 | Observable errors with stable codes, bounded logs, resource metrics when measurable, no silent failure. |
| N04 | Release docs include platform/recipe matrix, known limitations, offline behavior, security model, licenses and troubleshooting. |
| N05 | Accessibility: keyboard navigation, labels, focus handling, status announcements, contrast, no color-only meaning. |

## Non-goals for 1.0

Training/fine tuning, cloud inference, distributed compute, full visual DAG designer, general agent framework, arbitrary external plugin execution, full nonlinear media editor, multiuser sync. Optional later MCP can wrap CLI; not required to ship. Do not confuse output streaming with live duplex support. A bounded live stream is supported only by a qualified recipe; arbitrary microphone/camera automation and physical control are not implicit.

## UX acceptance sketch

```
[laima] [Project A x] [Project B x] [+ Open/Create] [System/settings]
[project root / step title / save status]
+-------------------+----------------------------+-------------------+
| INPUT             | INFERENCE                  | OUTPUT            |
| Auto / data type  | Target                     | Directory [..]    |
| Folder [Browse]   | Model modality             | Formats / naming  |
| File list/filter  | Ranking profile            | Expected results  |
| Mode / roles      | #1 recipe + why + status   | Actual artifacts  |
| Instructions      | #2 recipe / alternatives   | Preview / open    |
| Preview           | Parameters / install       | Link next step    |
+-------------------+----------------------------+-------------------+
[Run step] [Run all] [Stop] [CLI command / logs / progress]
[1 Transcribe] > [2 Summarize] > [3 Translate] > [4 Narrate] [+]
[Hardware / memory / queue / errors]
```


---

