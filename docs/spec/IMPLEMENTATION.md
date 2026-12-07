# Implementation and engineering process

## Definition of delivery

Build real laima v1.0, not a static prototype, not a CLI that prints planned commands, not a mock model picker. Development may use fake adapters solely for deterministic tests. Release tasks must pass real-engine smoke tests. All phases produce working vertical slices, tests and documentation. Do not download large models, use paid services, install globally or modify external repos without explicit authorization. Log blockers with exact commands and errors.

## Phase 0 — feasibility and decisions

Inspect repository and existing code before changes; preserve user changes. If empty initialize Bun + TS + React + Neutralino. Record baseline commit, tool versions, target machine/OS and dependency budget. Create `docs/adr/`, `docs/traceability.md`, `docs/coverage.md`, `docs/progress.md`. Spike actual Neutralino process transport (stdin JSON, stdout JSONL split chunks, immediate exit, cancellation, paths with quotes), WebView storage stability, standalone Bun CLI packaging and one real native inference. Establish minimal supported OS and test matrix. Probe optional workers/3D/music/forecast candidates early; don't leave platform blockers until release. Select exact releases with upstream docs, license checks and hardware evidence. Record decision if switching bundler or adding worker. Gate: executable transport and one real recipe demonstrated or explicit blocker.

## Phase 1 — CLI and project foundation

Create schemas and command router, machine outputs, error codes, CLI help and version. Implement portable project/settings IO, revisions, atomic writes, project/step CRUD, validation/migration, safe paths and locks. Tests for Unicode, malformed JSON, conflicts, traversal and broken references. Add stable event contract and test subprocess fixture. Gate: CLI creates/edits/validates portable project and can run deterministic utility step. No GUI business logic.

## Phase 2 — context and execution core

Implement typed registry, file scanner, roles/filtering, explicit converters, artifact staging/validation/publishing, run history and manifests. Build process manager (bounded streams, cancellation, process tree, failure), linear runner, run flags, dependency invalidation and recovery. Test mock worker for lifecycle plus real FFmpeg/utility. Gate: two-step pipeline consumes exact upstream artifacts, fails safely, resumes outdated steps; actual output files exist.

## Phase 3 — model/engine management

Implement system profile, compatibility filter and ranker with confidence, HF discovery, installation plan and consent, fetch streaming and safe archive handling, versioned manifest, integrity, lock/resume/uninstall, smoke qualification and benchmark storage. Test local HTTP fixtures for range, interrupted downloads, changed ETag, malicious archive, insufficient disk and concurrent installs. Real small model download with consent. Gate: install and run pinned recipe; offline rerun; evidence-based ranking and missing dependency errors.

## Phase 4 — native and JS modality vertical slices

Implement llama.cpp (LLM, embedding, qualified VLM), whisper.cpp, stable-diffusion.cpp (image and video), sherpa-onnx/Piper, FFmpeg, ONNX/Transformers.js worker, NCNN or equivalents. For each add task schemas, recipes, exact dependencies, pre/post processing, params, fixtures, real smoke, benchmark and docs. Avoid adapter duplication by common process/download utilities. No unsupported target shown as runnable. Gate: media pipeline video→transcript→summary→speech, image generation→vision/restore, embedding and vision analytics, real artifacts and offline tests.

## Phase 5 — extended modality coverage

Qualify music/sound, voice conversion, advanced video, 3D, time series, structured data, bounded streaming, policy/action data and mixed context. Use native or JS preferred; isolate optional Python environments where required. Early phase-0 qualification determines alternate certified platforms if necessary. Track every CATALOG row and each named task individually: verified recipe + platform + evidence, or blocked. Implement UI dynamic parameters/ports for unusual cases. Gate: all required task families covered on declared platforms, no fake support. If target impossible, report scope blocker and request owner decision rather than quietly dropping it.

## Phase 6 — Neutralino React UI

Build top projects, bottom steps, resizable three columns, native directory dialogs, CLI client, machine event parser, command preview, installer dialogs, settings/system manager, preview components, logs/progress and accessible controls. Connect every core action to actual CLI process. Browser storage only UI/caches. Use portable settings/FS through CLI. E2E test GUI uses same commands as terminal, switching tabs while running, persistence/restart, model install consent, cancellation, stale status, no-match/invalid inputs. Gate: packaged GUI runs real pipeline on target hardware; no hardcoded catalog or fabricated data.

## Phase 7 — hardening and release

Run full traceability and acceptance matrix, real recipe qualification per claimed platform, clean machine packaging, offline runs, security tests, failure recovery, accessibility, performance and resource checks. Review dependencies/licenses/SBOM, signing/notarization where applicable, changelog, docs, user quickstart, troubleshooting and release artifact checksums. Version 1.0.0 only after all blockers resolved or explicitly accepted scope change. Do not tag/publish without user authorization.

## Development loop for each work item

1. Read requirement IDs and existing architecture/tests; define observable acceptance criteria and smallest slice.
2. Research upstream docs/pinned versions for changed integrations; record decisions and compatibility limitations.
3. Add failing tests/fixtures first for core behavior; implement minimal typed code, use existing abstractions.
4. Run focused tests, then typecheck/lint/full deterministic tests; run relevant real integration when permitted. No skipped tests disguised as passes.
5. Review diff for regressions, security, portability, duplicated logic, resource cleanup and UX; fix issues.
6. Update traceability (requirement→implementation→test→evidence→status), coverage, docs and progress; commit only if authorized by repo workflow. Avoid broad unrelated refactors.
7. Continue next unblocked item. Ask only for material choices (license, expenditure, destructive change, large download or scope conflict); otherwise choose documented reasonable default.

## Test layers / CI

- Unit: schemas, ranking, fingerprint, DAG-free dependency logic, path validation, parser, event chunking, command builder, UI hooks.
- Contract: CLI JSON/JSONL schema, exit code consistency, adapter manifests, recipe compatibility, GUI client, fake process with controlled chunk/failure patterns.
- Integration: actual local file IO, concurrent writes, download HTTP server, process tree, FFmpeg, real small engine fixtures, IPC transport.
- E2E: CLI workflow and GUI on actual Neutralino WebView. Browser-only testing alone insufficient for native IPC/dialogs. Real-engine tests opt-in with explicit models/platforms; CI must report not-run separately.
- CI: locked install, typecheck, lint, deterministic tests, builds, artifact checks; target-specific real jobs/nightly where resources allow. Do not claim green GPU matrix if only mock tests ran.
- Performance: measure CLI cold start, catalog filter, scan, memory/progress for large files, UI responsiveness, benchmark throughput. Proposed targets: local simple CLI <1s median, 10k cached recipe filter <300ms, UI interaction <100ms p95 on reference hardware, bounded memory for stream/download. Confirm baselines and document deviations, not absolute cross-hardware promises.

## Progress template

```
Phase / work item:
Requirement IDs:
Implemented paths:
Commands executed + exit status:
Test and real-engine evidence:
Measured hardware/versions:
Known limitations / blockers:
Next unblocked work:
```

## Required repo docs

README quickstart CLI/GUI, architecture, CLI reference, JSON schemas and project examples, task/model/engine matrix, adding a recipe/adapter, offline and privacy guide, platform installation, developer setup/test commands, release checklist, ADRs, traceability, coverage, licenses and changelog. Keep instructions synchronized with real CLI help.


---

