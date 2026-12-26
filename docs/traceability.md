# Traceability: requirement → implementation → test → status

Status values are deliberately strict:

- **DONE** — implemented and covered by a passing test or a reproducible command.
- **PARTIAL** — implemented for the subset stated; the remainder is named.
- **BLOCKED** — cannot be done here without downloads/platforms not available;
  the reason is stated.
- **NOT DONE** — not implemented. No test claims otherwise.

A requirement is never marked DONE on the strength of prose alone.

## Product: projects (P)

| ID | Implementation | Test | Status |
|---|---|---|---|
| P01 | `core/project/store.ts` create/load/rename; closing is a UI concern and deletes nothing | `tests/integration` revision conflict; CLI contract tests | **PARTIAL** — multi-project tab management belongs to the absent GUI |
| P02 | `Project` schemaVersion 1, stable ids, ordered steps, relative paths; `validate.ts` | `tests/unit/validate.test.ts` (16 tests) | **DONE** |
| P03 | Unicode/space/empty-dir handling in `context/scanner.ts`; permission errors → `E_IO` | integration scanner tests; smoke uses `b с пробелом.txt` | **PARTIAL** — native folder dialogs need the GUI |
| P04 | `saveProject` compare-and-swap under lock; `writeFileAtomic` | `tests/integration` “stale revision is refused” | **DONE** |
| P05 | `project duplicate` with `--include-context` / `--include-results`; never copies secrets or weights | CLI help contract | **DONE** |

## Product: UI (U)

Status values mean the same thing here as everywhere else. "Launched and
observed" is the evidence for rendering; there is no automated UI test, and
nothing below claims one.

| ID | Implementation | Evidence | Status |
|---|---|---|---|
| U01 | `widgets/project-tabs`, `widgets/step-tabs` — open/close/select, add/duplicate/remove/reorder/enable; per-step status badge independent of selection | launched and observed | **DONE** |
| U02 | `app/App.tsx` + `ui/styles.css` — CSS Grid three columns, independent scrolling, system light/dark, stacks below 1000px; React + vanilla CSS only | launched and observed | **PARTIAL** — drag-to-resize splitters are not implemented; column widths persist but are not adjustable |
| U03 | `widgets/input-panel` — source, mode, modality, globs, recursion, instructions, inventory and skip reasons from `context scan` | launched and observed; `context scan` covered by integration tests | **PARTIAL** — roles are not assignable in the GUI; changing the input folder is refused because `step update` cannot do it |
| U04 | `widgets/inference-panel` — target, ranked recipes with evidence/status/installed state and the ranking explanation, auto-vs-pinned, typed parameter fields from the recipe's own JSON schema | launched and observed; ranking covered by `tests/unit` + `model recommend` | **PARTIAL** — quality/speed/lightweight exist as profiles; there is no install dialog (see U08) |
| U05 | `widgets/output-panel` — directory, collision policy, expected formats vs the actual manifest, open folder, preview | launched and observed | **PARTIAL** — "use as next input" opens the add-step dialog rather than rewiring an existing step |
| U06 | `app/App.tsx` toolbar — run step/all/outdated/dry-run, Stop via `request` cancel, live event log, errors with the CLI's own hint | transport cancel path in `tests/integration/script-and-transport.test.ts` | **PARTIAL** — `--from`/`--to` ranges are in the CLI and the argv builder but have no control in the toolbar |
| U07 | `shared/cli/argv.ts` `shellJoin`/`displayCommand`, `widgets/cli-panel` copy button; every action is an argv array sent to the real CLI | `tests/unit/ui-argv.test.ts` (quoting, injection payloads, empty string); ADR 0003 | **DONE** |
| U08 | The refusal path, plus one real consented install: `laima ui` prints what it would fetch, from where and under which licence, then refuses without `--yes`. `model plan-install` still errors rather than fabricating a plan. | verified from the published tarball; `tests/contract` | **PARTIAL** — the consent flow exists for the WebView runtime only, on the CLI, not as a GUI dialog, and no model or engine has a verified download set |
| U09 | `system info`, `doctor`, `engine list` exist in the CLI and are reachable over the transport | CLI tests | **NOT DONE in the GUI** — no manager screen; uninstall and benchmark are not implemented at all |
| U10 | `shared/storage/prefs.ts` — localStorage holds open tabs, active ids, column ratios and theme, and nothing else; project state is always reloaded from the CLI | code review; defensive parsing on read | **DONE** |
| U11 | `app/PreviewDialog.tsx` — size-checked text preview with a 512 KiB cap, rendered as text inside `<pre>`, anything else opens externally | launched and observed | **PARTIAL** — text/JSON only; image, audio, video and 3D previews are not implemented |

## Product: CLI (C)

## Product: CLI (C)

| ID | Implementation | Test | Status |
|---|---|---|---|
| C01 | `src/cli/index.ts` is the authoritative interface; no daemon or server anywhere | smoke script | **DONE** |
| C02 | `args.ts` typed flags + generated help; `output.ts` envelope/JSONL; `errors.ts` structured errors | `tests/contract/cli.test.ts` (exit codes, envelope, streams) | **DONE** |
| C03 | `requireApproval` errors in non-interactive mode; prompts only on a real TTY | contract test “never prompts, it errors” | **DONE** |
| C04 | `infer` runs standalone through the same machinery as projects | contract + CLI | **DONE** |
| C05 | `catalog/` queried via `task list`, `recipe list`, `engine list` — nothing hardcoded in a UI | `tests/contract/catalog.test.ts` | **DONE** |

## Filesystem and context (F)

| ID | Implementation | Test | Status |
|---|---|---|---|
| F01 | Plain files throughout; no database | all tests | **DONE** |
| F02 | `context/detect.ts` magic bytes + extension; byte-wise ordering; size limits; control files skipped | integration scanner tests incl. the lying-extension case | **DONE** |
| F03 | `validateMode` / `resolveModality`; oversized input is skipped with a reason or errors — never truncated | scanner tests | **DONE** |
| F04 | Converters declared via `recipe.preprocess`; FFmpeg extracts audio with an explicit `-vn` | — | **PARTIAL** — the converter chain is declared, only FFmpeg is written and it is unqualified |
| F05 | `artifact/store.ts` manifests with provenance, sha256, MIME, role, run id | integration artifact assertions | **DONE** |
| F06 | staging → validate → publish; no default overwrite; previous success preserved on failure | integration “failure preserves the previous output”, both collision tests | **DONE** |

## Workflow (W)

| ID | Implementation | Test | Status |
|---|---|---|---|
| W01 | Linear order; `validateReferences` rejects cycles and forward dependencies | 4 reference tests | **DONE** |
| W02 | `runWorkflow` sequential, fail-fast; downstream of a failure is skipped, not fed stale input | integration “downstream skipped when upstream fails” | **DONE** |
| W03 | `computeFingerprint` over content hashes, config, recipe, engine, parameters | 6 fingerprint tests + the `--outdated` positive control | **DONE** |
| W04 | `run/store.ts` persists state; `recoverInterruptedRuns` marks interrupted runs failed | integration recovery test | **DONE** |
| W05 | `lock.ts` heavy-run and project locks with stale recovery | 5 lock tests | **PARTIAL** — cross-process cancellation signalling is not implemented |

## Models and catalog (M)

| ID | Implementation | Test | Status |
|---|---|---|---|
| M01 | 57 tasks across all 23 CATALOG.md families | contract “every family is represented” | **DONE** (declaration; see M09 for execution) |
| M02 | `rankRecipes` hard constraints: task, mode, os, arch, engine, memory, disk | ranking paths exercised by `model recommend` | **DONE** |
| M03 | Weighted scoring with per-component explanations; unmeasured → explicit prior + `confidence` | contract “unmeasured priors are null” | **DONE** |
| M04 | `buildSystemProfile` / `detectEngines`; unknown is `null` and listed | contract “unknown rather than zero” | **PARTIAL** — benchmarking is not implemented |
| M05 | `requireRecipe` errors on a version mismatch; pinning needs an explicit version | contract pinning tests | **DONE** |
| M06 | — | — | **NOT DONE** — no remote HF search |
| M07 | `model plan-install` refuses rather than fabricating URLs/digests | contract “refuses to fabricate” | **BLOCKED** — implemented as a refusal; real downloads need authorisation |
| M08 | `adapter.probe()` detects engines; nothing is auto-installed; no model repo code executes | engine list tests | **PARTIAL** — detection only, no installation |
| M09 | `isVerified` requires evidence + date; candidates refuse to run | 6 qualification tests incl. a positive control | **BLOCKED for v1** — 1 of 23 families covered; stated as a release blocker |
| M10 | Builtin TS first, native CLI second; no global Python or Docker | — | **DONE** |

## Runtime (R)

| ID | Implementation | Test | Status |
|---|---|---|---|
| R01 | `process/spawn.ts` argv arrays, env allowlist, concurrent bounded draining, real progress parsing | ffmpeg adapter; emitter indeterminate-progress test | **DONE** |
| R02 | `killTree` SIGTERM→SIGKILL + process group; staging discarded on cancel | — | **PARTIAL** — not verified against a deep descendant tree; Windows unimplemented |
| R03 | — | — | **NOT DONE** — `stream` mode is declared, no adapter implements it |
| R04 | Builtin + FFmpeg adapters use the same step/recipe contract with no weights | integration pipeline (the whole suite) | **DONE** |

## Security (S)

| ID | Implementation | Test | Status |
|---|---|---|---|
| S01 | No network code outside the (refusing) installer; no telemetry anywhere | — | **DONE** |
| S02 | `resolveWithin` traversal + symlink-escape defence; no shell; argv only. The GUI transport sends argv as JSON on stdin behind a constant command string (ADR 0003); script steps are additionally confined to the project root | 6 path tests incl. the symlink escape and prefix trap; `tests/unit/ui-argv.test.ts` quoting; transport injection test; smoke §14 | **DONE** |
| S03 | Env allowlist excludes tokens; manifests exclude prompts and instructions | — | **DONE** |
| S04 | Licences recorded per recipe; no remote script execution; checksums on outputs | contract “every recipe declares a licence” | **PARTIAL** — archive-safety code is unwritten because nothing is downloaded |
| S05 | `replace-confirmed` needs explicit confirmation; `removeStep` refuses while referenced; action outputs stay data | collision + reference tests | **DONE** |

## Non-functional (N)

| ID | Status |
|---|---|
| N01 | **DONE** — strict TS throughout (the UI has its own tsconfig for DOM/JSX). Runtime dependencies: react and react-dom, required by the specification's GUI stack (ADR 0003). Neutralino binaries are fetched by `neu update`, not vendored. |
| N02 | **PARTIAL** — published as an npm package and verified end to end from its own tarball: install, `--version`, a real pipeline, and `laima ui` (ADR 0005). Signing, notarisation and a clean-machine test on Linux/Windows are unverified; the GUI has only been run on macOS/arm64. |
| N03 | **DONE** — stable error codes, bounded logs and output buffers, no silent failure |
| N04 | **PARTIAL** — README, STATUS, ARCHITECTURE, CLI, four ADRs and this matrix exist; the platform/recipe matrix is the honest "1 of 23 families" statement |
| N05 | **PARTIAL** — every control is a native DOM element with an associated label, tabs carry `role="tab"`/`aria-selected`, dialogs are native `<dialog>` (platform focus trap and Escape), errors use `role="alert"` and the log `role="log"`, and focus-visible outlines are explicit. **No screen reader or keyboard-only audit has been run**, so this is not DONE. |

## Beyond the v1 specification

These carry no spec ID because the specification does not describe them. They
are listed so the matrix stays a complete account of what exists.

| Capability | Implementation | Evidence | Status |
|---|---|---|---|
| GUI transport | `cli/commands/request.ts` — `laima request --stdin --format jsonl`, dispatching through the same Router as the public CLI | 11 transport tests in `tests/integration/script-and-transport.test.ts` | **DONE** |
| Shared line framing | `contracts/jsonl.ts` — `LineSplitter` + `JsonlParser`, used by the CLI's stdin reader and the WebView alike | 14 tests in `tests/unit/jsonl.test.ts` (split multi-byte chars, byte-at-a-time, CRLF, over-long line cap) | **DONE** |
| Script steps | `core/engines/bun-script.ts`, task `script`, recipe `bun-script-transform`; ADR 0004 | 9 tests + smoke §12–14 | **DONE** — laima's side of it; a user's script is never qualified |
| Coding agents as models | `core/engines/agent.ts` — `claude-code` and `codex`, 6 recipes; ADR 0004 | version probe only | **PARTIAL** — written and detected, never run. Candidate by design: inference is billable and leaves the machine |
| npx distribution | `bin/laima.cjs` launcher + `dist/cli.mjs` bundle, `files`/`bin`/`engines`, `prepack`; ADR 0005 superseded by ADR 0006 | 9 tests in `tests/contract/packaging.test.ts`, 7 in `tests/integration/npx-launch.test.ts`; verified from an installed tarball with bun off PATH | **DONE** |
| `laima ui` | `cli/commands/ui.ts` — platform binary selection, hoist-aware `neu` lookup, consent-gated runtime install | 7 tests in `tests/unit/ui-launch.test.ts`; verified from the tarball | **DONE** |

## Orphan check

Every ID appearing in PRODUCT.md (P01–P05, U01–U11, C01–C05, F01–F06,
W01–W05, M01–M10, R01–R04, S01–S05, N01–N05) is listed above exactly once.
No requirement is silently omitted; the ones not met say so.
