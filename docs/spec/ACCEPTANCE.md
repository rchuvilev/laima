# Final acceptance protocol — laima 1.0

Acceptance is evidence-based. All normative requirements in PRODUCT.md must map to implementation, tests and evidence. A mock is never evidence of local model inference. A skipped test is not a pass. Release owner approves actual scope/platform, licenses and distribution; the coding agent does not self-certify unsupported capabilities.

## Acceptance scenarios

| ID | Requirement IDs | Procedure / expected result |
|---|---|---|
| A01 | P01,P02,P03,P05,U01 | Create two projects including Unicode/space paths; open/reorder/close/reopen tabs; duplicate/export and move a project to another directory. Relative paths resolve; no context deletion; no secrets/weights exported by default. |
| A02 | P04,F01 | Edit same revision via GUI and CLI concurrently; one conflict with actionable recovery, no lost writes. Interrupt atomic save; previous or complete new JSON remains valid. Validate malformed/future schema and backup migration. |
| A03 | U02,U10,N05 | Resize window and columns; navigate all controls by keyboard; test focus/modal escape, contrast and screen reader labels. Restart packaged app twice; localStorage state survives or documented recovery works; clear IndexedDB without loss of projects. |
| A04 | U03,F02,F03,F04 | Scan mixed directory with nested files, hidden/control files, broken symlink, oversized input; filter deterministically, assign roles and modes. Invalid roles/type/size fail preflight; no silent truncation; video→audio converter explicit. |
| A05 | U04,C05,M01,M02,M03,M04,M05,M06 | Choose each input type and task; CLI-driven modalities/recipes match registry; incompatible devices show reason; change hardware fixture and quality/speed presets, verify ranking changes with evidence; auto vs pinned resolution; remote-only model not runnable. |
| A06 | U05,F05,F06,W05 | Run valid step, inspect manifest and hash each result; next input resolves correct run. Repeat with collision; no overwrite by default. Force failure midway, last success unchanged; simultaneous writes blocked. |
| A07 | U06,W01,W02,W03,W04 | Create four-step workflow, execute all; run single/from/to/outdated; change source/params, only dependents stale; change unrelated step, independent output valid. Skip/disable/reorder invalid references rejected. Kill run and reopen; interrupted state visible. |
| A08 | U07,C01,C02,C03,C04 | Run GUI action and copied equivalent terminal command against same config; inspect subprocess evidence; CLI without UI works. Validate stdout JSON/JSONL and stderr, exit codes, help, no TTY prompt in noninteractive mode. |
| A09 | U08,M07,M08,S03,S04 | Select uninstalled model; cancel dialog (no download), approve exact plan, interrupt/resume download, detect changed ETag/hash, insufficient disk, gated auth, malicious archive and failed engine smoke. Only valid completed install marked ready. Token absent from logs and project. |
| A10 | U09,M04,M08,M10 | Inspect system/runtime; benchmark pinned recipe and cache; version change invalidates benchmark. Uninstall referenced dependency requires confirmation; no shared model data deleted unexpectedly. Base app installs without Python/Docker/Bun. |
| A11 | U11 | Open validated artifacts of every type: text/code, image, audio, video, JSON/table, mask/annotation, embeddings, mesh. Unsupported preview offers external open; no unsafe HTML or unrestricted path access. |
| A12 | R01,R02,N03 | Worker fixture emits partial multibyte JSONL, huge stderr, malformed event, unknown progress, exit 0 with missing output, timeout and spawned descendants. UI responsive, no fabricated progress, correct failure; cancellation cleans process tree and staging. |
| A13 | R03 | Real streaming recipe emits ordered partial results, bounded queue and stop; batch handles multiple files with correct names; no fake live behavior. Verify terminal event exactly once. |
| A14 | R04 | FFmpeg conversion, document parser and deterministic utility run through same workflow with no model download; output validated. |
| A15 | S01 | After approved install disconnect network; execute real recipes offline. Observe network attempts; no remote context/telemetry. Remote catalog unavailable gracefully; installed tasks usable. |
| A16 | S02,S03,S04,S05 | Malicious input path, symlink escape, project flags, shell metacharacters, untrusted archive/repo scripts, HTML model output, token in logs, destructive commands. Reject unsafe execution; no file outside authorized roots changed; action output stays data. |
| A17 | M09 | Every CATALOG family and claimed task/platform has actual pinned recipe, installation, real inference output and qualification record. Unsupported device visible; unresolved family blocks v1 unless owner explicitly changes scope. |
| A18 | N01,N02,N04 | Clean checkout locked install, strict typecheck, tests, build, standalone CLI and GUI package on clean reference machine. Verify help/docs, dependencies/licenses, checksums, version, signing where required. No mandatory global installs. |

## Golden journeys (real end-to-end)

G1 Media: short consented/synthetic MP4 → FFmpeg audio → Whisper transcript/subtitles → local LLM summary/translation → local TTS WAV. Verify known phrase, timestamps, summary, audio playability. Use GUI and CLI independently, record exact artifacts and run IDs.

G2 Image: prompt folder → image generation → upscale → image caption/detection/segmentation. Validate dimensions, actual outputs, coordinates/masks and use-as-next-input. Include mask/inpainting recipe where claimed.

G3 Retrieval: synthetic documents → extract/chunk → embeddings → rerank query. Validate text, vector dimensions/finite values, expected top result. No implicit external RAG service.

G4 Extended: music/sound, video generation/edit, text/image-to-3D, time-series forecast/anomaly, mixed context, live stream and observation-to-action fixture on declared compatible devices. Validate actual audio/video/mesh/schema outputs. Record any alternate hardware and evidence; action data never executes system commands.

G5 Failure/recovery: missing model, offline missing dependency, consent denied, invalid inputs, OOM preflight, cancel during download/run, crash, restart, disk full, concurrent launch, changed upstream output and external project edit. No data loss or false success; recovery path visible.

## Evidence format

For each requirement: ID, test ID, implementation path, command + exit code, fixture/output hashes or screenshots where relevant, hardware/OS, recipe and engine versions, date, status PASS/FAIL/BLOCKED/NOT-RUN, limitation. Use synthetic or explicitly consented data. Do not include sensitive data in evidence. Traceability file checked for orphan requirement IDs. For real model tests retain minimal fixture, output validation log and benchmark record; no need to commit large weights.

## Release checklist (all mandatory unless explicitly changed by owner)

- [ ] Scope/platform matrix agreed and documented; no unsupported claim.
- [ ] Every PRODUCT requirement has evidence and passing test or approved scope change.
- [ ] All required modality families real-qualified; individual unverified options labeled candidate/unavailable.
- [ ] All golden journeys pass on claimed hardware, with offline verification.
- [ ] No critical/high security issues, data loss, orphan process, unapproved download or false success.
- [ ] Deterministic unit/contract/integration tests pass; strict typecheck/lint/build pass.
- [ ] Native GUI E2E on packaged Neutralino; accessibility and layout checked.
- [ ] Clean machine installation/upgrade/migration/uninstall tested; signed/notarized as applicable.
- [ ] CLI public API docs and generated help agree; schemas/examples valid.
- [ ] Licensing, third-party notices, provenance, lockfile, SBOM, package hashes and changelog delivered.
- [ ] Known issues, measured performance, hardware limits and optional dependencies documented.
- [ ] Release report includes actual commands and results, unrun tests and blockers; owner approves release.

## Stop conditions

Do not declare v1.0 accepted if real engine support is missing for required family, CLI/GUI integration not tested, license unknown, security issue unresolved, data loss possible, output is mocked, or real tests were not run. Report blocked or candidate release. A user-approved scope change is a documented change to baseline, not a hidden exception.


---

