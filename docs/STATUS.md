# Implementation status

**Version 0.1.0. This is NOT v1.0 and does not claim to be.**

The specification pack in [spec/](spec/) describes a complete v1.0 product:
seven implementation phases, a Neutralino/React GUI, and a qualified inference
recipe in every modality family. This document records, precisely, how much of
that exists here — measured, not estimated.

The guiding rule throughout: **report blocked or candidate rather than
substituting a placeholder.** Nothing below is marked done unless a test or a
reproducible command demonstrates it.

---

## Measured verification (reproduce with the commands shown)

| Check | Command | Result |
|---|---|---|
| Strict typecheck | `npm run typecheck` | **0 errors** |
| Unit + contract tests | `npm test` | **168 pass / 0 fail** |
| Integration tests | `npm run test:integration` | **40 pass / 0 fail** |
| Total | `bun test tests` | **208 pass / 0 fail, 1065 assertions** |
| End-to-end CLI | `sh scripts/smoke.sh` | **SMOKE PASSED** (14 sections) |
| UI bundle | `npm run build:ui:prod` | **23 modules, 0.48 MB minified** |
| GUI launches and reaches the CLI | `npm run dev:ui` | **window renders; transport child process confirmed** |
| Published package installs and runs | `npm pack` + `npm i ./laima-0.1.0.tgz` | **250 kB / 49 files; `laima --version`, a real pipeline, and `laima ui` all work from the tarball** |

The typecheck result was proven with a positive control: injecting
`const broken: number = "not a number"` produced `TS2322`, and removing it
returned to clean — so zero errors is a real pass, not a misconfigured no-op.

---

## Phase status against IMPLEMENTATION.md

| Phase | Scope | Status |
|---|---|---|
| 0 — feasibility and decisions | Baseline, docs, transport spike | **Done.** The Neutralino transport spike has now been run on macOS/arm64: the app launches, spawns the CLI and renders catalog data fetched over the transport. See ADR 0003. |
| 1 — CLI and project foundation | Schemas, router, project IO, locks | **Done.** Covered by unit and contract tests. |
| 2 — context and execution core | Scanner, artifacts, runner, invalidation | **Done.** Covered by the integration suite. |
| 3 — model/engine management | Download, install, consent, benchmark | **Partial.** Discovery, compatibility filtering, ranking and the refusal paths exist. **Download and install are deliberately not implemented** — see below. |
| 4 — native/JS vertical slices | llama.cpp, whisper.cpp, sd.cpp, ONNX | **Not done.** Three real adapters are written: FFmpeg, Claude Code and Codex. All three are unqualified (candidate). |
| 5 — extended modality coverage | Music, 3D, time series, streaming | **Not done.** Declared in the catalog as `candidate`, implemented by nothing. |
| 6 — Neutralino React UI | GUI | **Partial.** The three-column workspace, project/step tabs, CLI panel and status bar are implemented in `src/ui` and run. U08 (install dialog) and U09 (system manager) are absent; previews are text-only. Detail below. |
| 7 — hardening and release | Acceptance, packaging, signing | **Partial.** The npm package is real and verified end to end from its own tarball (see ADR 0005). Signing, notarisation and a clean-machine test on Linux/Windows are **not done**. |

---

## What actually runs

Six recipes. Five are deterministic builtins in pure TypeScript with no model
weights and no external engine; the sixth runs a Bun script the user wrote.
These are the only recipes entitled to `verified` status:

| Recipe | Task | Verified behaviour |
|---|---|---|
| `builtin-chunk-text` | `chunk` | Character chunking with overlap; span arithmetic asserted exactly |
| `builtin-merge-text` | `merge` | Deterministic ordered merge |
| `builtin-index-folder` | `index` | Typed, hashed folder manifest |
| `builtin-extract-text-plain` | `extract-text` | UTF-8 extraction with HTML stripping |
| `builtin-data-analysis-csv` | `data-analysis` | RFC4180 parsing (quoted commas), finite column statistics |
| `bun-script-transform` | `script` | The stdin job contract, output collection from staging, and refusal without `--allow-script` or outside the project root — evidence `tests/integration/script-and-transport.test.ts`. **What a user's script does is their code and is never qualified by laima.** |

Three further adapters are fully written and all three are **candidate**:

- **FFmpeg** (`ffmpeg-audio-extract`) — real `probe`/`prepare`/`execute`, fixed
  argv, progress parsed from ffmpeg's own stderr. Candidate because no ffmpeg
  build has been smoke-tested in this repository.
- **Claude Code** and **Codex** (6 recipes across summarization,
  text-generation and translation) — real flags read from the installed CLIs,
  prompts on stdin, file-touching tools disabled. Candidate because running one
  costs the user money under their own account and sends project content to a
  remote provider: **a version probe is free, inference is not, and no
  inference has been run from this repository.** `engine detect` reports them
  as installed when the binary is on PATH; that is a statement about the
  binary, not about the recipe working.

That distinction — written, detected, and still not claimed to work — is
exactly what the specification demands.

### The GUI

`src/ui` is a React + vanilla CSS app in a Neutralino WebView. It holds no
domain logic: every action becomes an argv array sent to `laima request
--stdin --format jsonl`, and the CLI panel shows the exact shell-quoted
equivalent of whatever the GUI just did (U07). Verified by launching it:
the window renders, the catalog loads over the transport, and the child
`bun run ./src/cli/index.ts request --stdin --format jsonl` is observable in
`ps`.

**Not implemented in the GUI, and not faked:** the install dialog (U08) —
`model plan-install` errors by design, so there is nothing to show; the global
system/model manager (U09); image/audio/video/3D previews (U11) — previews are
text-only with a size cap, and anything else opens externally. Changing a
step's task or input folder is refused with an explanatory error because
`step update` does not support it; the GUI does not simulate an operation its
CLI lacks.

---

## What is declared but NOT implemented

The catalog declares **57 tasks across 23 families** and **28 recipes — 6
verified, 22 candidate**. Every one of those 22 is `candidate` with
`qualityPrior: null` and `speedPrior: null`. They are visible so the intended
surface is honest, and they are unrunnable without `--allow-candidate` so the
surface is not a lie.

Against spec requirement **M09** (*every family must have a certified
executable recipe for release*), this build covers **1 of 23 families**
(`utilities`). **This is a release blocker for v1.0 and is reported as such
rather than hidden.** The agent recipes do not close it: they are candidate,
and six candidate recipes across three text tasks are not a certified family.
Closing it requires downloading engines and multi-gigabyte model weights, or
running a billable agent — neither of which the specification permits without
explicit authorisation.

### The closest family to becoming real: vision

Four `visionpsy2-*` recipes wrap **VisionPsy2** (Tether AI Research / QVAC),
a sub-1B on-device VLM. They are the only catalog entries carrying **real
pinned dependencies**, because the repository metadata was fetched and checked
rather than taken from the announcement:

- licence **Apache-2.0**, ungated — confirmed via the HF model API
- exact revisions `d0297c23…` (490M) and `3a168bfe…` (850M)
- exact files and sizes: `VisionPsy2-490M-q4_k_m-imat.gguf` 233 MiB +
  `mmproj-VisionPsy2-490M-q8.gguf` 108 MiB ≈ **341 MiB total**
- driven by `llama-mtmd-cli` (**not** `llama-cli` — a VLM needs the `--mmproj`
  projector alongside the LM weights)

They remain **candidate**, because:

1. `llama-mtmd-cli` is not installed here and upstream publishes no
   musl/aarch64 build, so **no inference has been run**;
2. `sha256` is deliberately **absent** — the HF blob API returned no LFS oids
   for these files, and fabricating a digest would defeat the purpose of
   having one. The installer must report integrity as unverified-at-source.

The vendor's published scores (95.6 DocVQA, 81.2 ChartQA, 69.30 across 26
benchmarks) are recorded in the recipe notes as **the vendor's numbers**, and
contribute **nothing** to ranking: `qualityPrior` stays `null`. A vendor
benchmark is not a measurement by laima, and letting it act as one would rank
an unrun recipe above a verified one.

### Speech synthesis: the first fully pinned dependencies

Two `irodori-cpu-tts-*` recipes wrap **irodori-cpu** (Apache-2.0), a CPU-only
runtime for the Japanese TTS models Irodori-TTS v5-Small and v5-Small-MF
(weights **MIT**, ungated — confirmed via the HF model API).

They are the only entries in the catalog whose weights carry a **verified
`sha256`**. irodori-cpu pins repository, revision, byte size and digest in its
own `tools/models.cpp` and refuses a file whose digest differs; each value was
re-checked here against the HF `paths-info` API at that revision, where the
LFS oid and size matched byte for byte:

| recipe | revision | bytes | verified |
|---|---|---|---|
| `irodori-cpu-tts-mf` | `6b7f6db8…` | 1 647 491 296 | oid + size |
| `irodori-cpu-tts-v5` | `2ee8d8a2…` | 1 658 369 632 | oid + size |

**They are `linux` + `x64` only, and that is a measurement rather than
caution.** Upstream ships `linux-x64` binaries alone. The source *does* build
on this aarch64/musl device — cmake configure and build both exited 0,
`--version` printed `irodori-cpu 0.1.7`, `kernels-check` passed — but
`src/kernels/dispatch.cpp` has no SIMD path off x86_64 and says so itself:
*"no kernels for this ISA yet, so the plain kernels run, far slower"*.
`attention-bench` measured **2.0 GFLOP/s** here. `--precision bf16` and `int8`
are gated on AVX512_BF16 / AVX512_VNNI and throw without them, which is why
no `precision` parameter is exposed at all.

They remain **candidate**: no synthesis has been run by laima, so the vendor's
RTFx figures (2.86 f32, 9.34 int8 on 4 vCPU EPYC) stay in the notes as *the
vendor's numbers* and `speedPrior` stays `null`.

Limits recorded in the recipe notes: **Japanese only**, **60 s of audio per
request**, no streaming and no continuation. The model card forbids imitating
a person's voice without their consent.

### Deliberate refusals

These are implemented *as refusals*, which is the specified behaviour:

- **`model plan-install` errors unless the recipe is fully pinned.** A plan
  must bind exact versions, URLs, digests, byte counts and a licence (M07).
  For every recipe whose weights are not fully pinned — including the
  `visionpsy2-*` family, which has no `sha256` — the command refuses and points
  at the upstream project instead of fabricating a download set.

  The `irodori-cpu-tts-*` recipes are the exception, and they are the reason
  the refusal became conditional: their dependencies carry source, revision,
  path, byte count **and** a `sha256` that was checked against the HF
  `paths-info` API at the pinned revision. M07 forbids *inventing* that data,
  not *using* it; continuing to refuse would have made the error message itself
  dishonest, claiming the digests were missing while they sat in the record.
  The emitted plan still downloads nothing, still excludes the engine binary,
  and still reports the recipe as a candidate.
- **Candidate recipes refuse to execute** without `--allow-candidate`.
- **Script steps refuse to run without `--allow-script`**, and refuse a script
  outside the project root even when the grant is given. The grant is never
  written to `project.json`: a project file carrying its own permission to
  execute code would defeat the gate.
- **Agent recipes are never authenticated speculatively.** Probing whether
  `claude` or `codex` can actually answer would mean making a billable call,
  so `prepare()` checks only that the binary exists and lets the agent fail
  loudly with its own message if it is not signed in.
- **`laima ui` exists and is real.** It launches the GUI, and on first use it
  refuses to download the ~16 MB Neutralino runtime without explicit consent
  (`E_APPROVAL_REQUIRED`, exit 4), printing what would be fetched, from where,
  and under which licence. It also states plainly that laima has verified no
  digest for those binaries — the upstream `neu` tool is what vouches for them.
  Verified from the published tarball: refusal downloads nothing; `--yes`
  installs and the window opens.

---

## Known environment findings

**`bun install` is unusable on this Android/PRoot filesystem.** It materialises
`node_modules/@types/node` as 14 mangled entries named
`.l2s..l2s.index.d.ts0001.00020001.0002` instead of real `.d.ts` files, and
`tsc` rejects them with `TS6054: unsupported extension`. `--backend=copyfile`
does not help. `npm install` on the same machine writes
`node_modules/@types/node/index.d.ts` correctly, so **use `npm install`**.
The runtime is still Bun; only the installer differs.

**`src/ui` is intentionally absent.** The specification requires that the GUI
call the real CLI and duplicate no domain logic. Since the CLI contract
(envelope, JSONL events, exit codes) is implemented and contract-tested, the
GUI can be built against it without changing core — but shipping an untested
WebView shell would violate the "no fabricated screenshots or compatibility"
rule.

---

## Honest gaps in what IS built

Listed so no reader over-reads the status table:

- **Streaming mode** (`Mode = 'stream'`) is declared in the contracts and
  accepted by the validator, but no adapter implements it. Bounded live
  streams are not supported.
- **The GUI transport is POSIX-only.** The launcher path is shell-quoted for
  POSIX shells; on Windows the client refuses with `E_UNAVAILABLE` rather than
  guessing at `cmd.exe` quoting around a process launch.
- **The GUI has not been tested on Linux or Windows.** It was launched and
  observed on macOS/arm64 only. `neu update` fetches the binaries for the other
  platforms but nothing here has run them, and `laima ui` returns
  `E_INCOMPATIBLE` for a platform/arch Neutralino does not ship at all.
- **The published package runs on plain Node** (ADR 0006). `npm run build`
  bundles the CLI to `dist/cli.mjs` (236 KB, no dependencies) and
  `bin/laima.cjs` loads it. MEASURED with bun removed from PATH: `--version`,
  `modality/task/engine/recipe list`, `system info`, `doctor` and a real
  `infer` that writes artifacts all succeed. `src/core/runtime-compat.ts`
  shims the Bun read-path APIs. Bun is still needed for development, for the
  test suite, and for `process/spawn.ts` — so engines that shell out remain
  Bun-only.
- **The minified bundle was verified functionally, not visually.** The window
  spawns its CLI transport child only after React mounts and the boot effect
  runs, so the minified bundle demonstrably parses, mounts and reaches the CLI
  — but the screenshot taken at that moment caught other windows in front, so
  nobody has looked at the minified build's pixels.
- **No automated UI test exists.** The pure logic underneath it is tested —
  shell quoting, line framing, and the transport end to end against the real
  CLI process — but nothing clicks a button. The rendering evidence is a human
  looking at the window, which is why this says "launched and observed" rather
  than "tested".
- **Benchmarks** (`M04`) have a storage location defined and no implementation.
  Ranking therefore uses explicit priors flagged `confidence: 'unknown'` rather
  than measurements.
- **Process-tree termination** escalates SIGTERM → SIGKILL and signals the
  process group on POSIX. It is **not verified against a deeply nested
  descendant tree**, and the Windows path is unimplemented.
- **Multi-file publication is not globally atomic.** It is a per-file move
  with the manifest written last as the commit point. The code says so rather
  than claiming an atomicity it cannot provide.
- **Input artifacts in run records carry an empty `sha256`.** Content hashing
  happens in the fingerprint; duplicating it per run record would double the
  hashing cost for large inputs. Output artifacts always carry real hashes.
