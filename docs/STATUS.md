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
| Unit + contract tests | `npm test` | **105 pass / 0 fail** |
| Integration tests | `npm run test:integration` | **16 pass / 0 fail** |
| Total | `bun test tests` | **121 pass / 0 fail, 495 assertions** |
| End-to-end CLI | `sh scripts/smoke.sh` | **SMOKE PASSED** |

The typecheck result was proven with a positive control: injecting
`const broken: number = "not a number"` produced `TS2322`, and removing it
returned to clean — so zero errors is a real pass, not a misconfigured no-op.

---

## Phase status against IMPLEMENTATION.md

| Phase | Scope | Status |
|---|---|---|
| 0 — feasibility and decisions | Baseline, docs, transport spike | **Partial.** Repository, docs and ADRs exist. The Neutralino transport spike was **not run** — no Neutralino runtime is available on the development device. |
| 1 — CLI and project foundation | Schemas, router, project IO, locks | **Done.** Covered by unit and contract tests. |
| 2 — context and execution core | Scanner, artifacts, runner, invalidation | **Done.** Covered by the integration suite. |
| 3 — model/engine management | Download, install, consent, benchmark | **Partial.** Discovery, compatibility filtering, ranking and the refusal paths exist. **Download and install are deliberately not implemented** — see below. |
| 4 — native/JS vertical slices | llama.cpp, whisper.cpp, sd.cpp, ONNX | **Not done.** One real native adapter (FFmpeg) is written but unqualified. |
| 5 — extended modality coverage | Music, 3D, time series, streaming | **Not done.** Declared in the catalog as `candidate`, implemented by nothing. |
| 6 — Neutralino React UI | GUI | **Not started.** No `src/ui` code exists. |
| 7 — hardening and release | Acceptance, packaging, signing | **Not done.** |

---

## What actually runs

Five deterministic builtin recipes, implemented in pure TypeScript with no
model weights and no external engine. These are the only recipes entitled to
`verified` status, and their evidence is
`tests/integration/run-pipeline.test.ts`:

| Recipe | Task | Verified behaviour |
|---|---|---|
| `builtin-chunk-text` | `chunk` | Character chunking with overlap; span arithmetic asserted exactly |
| `builtin-merge-text` | `merge` | Deterministic ordered merge |
| `builtin-index-folder` | `index` | Typed, hashed folder manifest |
| `builtin-extract-text-plain` | `extract-text` | UTF-8 extraction with HTML stripping |
| `builtin-data-analysis-csv` | `data-analysis` | RFC4180 parsing (quoted commas), finite column statistics |

One further adapter — **FFmpeg** (`ffmpeg-audio-extract`) — is fully written:
real `probe`/`prepare`/`execute`, a fixed argv, and progress parsed from
ffmpeg's own stderr. It is marked **candidate**, not verified, because no
ffmpeg build has been smoke-tested in this repository. That is exactly the
distinction the specification demands.

---

## What is declared but NOT implemented

The catalog declares **56 tasks across 23 families** and **19 recipes — 5
verified builtin, 14 candidate**. Every one of those 14 is `candidate` with
`qualityPrior: null`
and `speedPrior: null`. They are visible so the intended surface is honest,
and they are unrunnable so the surface is not a lie.

Against spec requirement **M09** (*every family must have a certified
executable recipe for release*), this build covers **1 of 23 families**
(`utilities`). **This is a release blocker for v1.0 and is reported as such
rather than hidden.** Closing it requires downloading engines and multi-gigabyte
model weights, which the specification forbids doing without explicit
authorisation.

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
- **`laima ui` does not exist** as a command, because no GUI exists. A stub
  that printed "coming soon" would be worse than its absence.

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
