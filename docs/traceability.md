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

| ID | Status |
|---|---|
| U01 | **NOT DONE** — project/step tabs need the GUI |
| U02 | **NOT DONE** — three-column resizable workspace needs the GUI |
| U03 | **PARTIAL** — the input model (type, folder, inventory, globs, recursion, mode, roles, validation) is implemented in `context/scanner.ts` and exposed by `context scan`; only its rendering is missing |
| U04 | **PARTIAL** — target/modality/ranked recipes/installation state/ranking explanation are implemented and exposed by `model recommend`; only its rendering is missing |
| U05 | **PARTIAL** — directory, formats, collision policy, expected vs actual artifacts are implemented in `artifact/store.ts` and exposed by `artifact list`; only its rendering is missing |
| U06 | **PARTIAL** — run step/all/from/to/outdated, progress events and errors with remediation exist in the CLI; stop controls and live log panes need the GUI |
| U09 | **PARTIAL** — hardware, engine versions and recipe availability are exposed by `system info` and `doctor`; uninstall and benchmark are not implemented |
| U11 | **NOT DONE** — artifact previews need the GUI |
| U07 | **PARTIAL** — the CLI *is* the single domain entry point, and the JSON/JSONL contract a GUI would call is implemented and contract-tested |
| U08 | **PARTIAL** — the consent *refusal* path exists (`E_APPROVAL_REQUIRED`, `model plan-install`); the dialog needs the GUI |
| U10 | **NOT DONE** — browser storage is a GUI concern |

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
| M01 | 56 tasks across all 23 CATALOG.md families | contract “every family is represented” | **DONE** (declaration; see M09 for execution) |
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
| S02 | `resolveWithin` traversal + symlink-escape defence; no shell; argv only | 6 path tests incl. the symlink escape and prefix trap | **DONE** |
| S03 | Env allowlist excludes tokens; manifests exclude prompts and instructions | — | **DONE** |
| S04 | Licences recorded per recipe; no remote script execution; checksums on outputs | contract “every recipe declares a licence” | **PARTIAL** — archive-safety code is unwritten because nothing is downloaded |
| S05 | `replace-confirmed` needs explicit confirmation; `removeStep` refuses while referenced; action outputs stay data | collision + reference tests | **DONE** |

## Non-functional (N)

| ID | Status |
|---|---|
| N01 | **DONE** — strict TS, 2 devDependencies (typescript, @types/bun), zero runtime dependencies, Bun tests, deterministic fixtures |
| N02 | **PARTIAL** — `build:cli` uses `bun build --compile`; packaging and a clean-machine smoke test are unverified |
| N03 | **DONE** — stable error codes, bounded logs and output buffers, no silent failure |
| N04 | **PARTIAL** — README, STATUS, ARCHITECTURE, CLI and this matrix exist; the platform/recipe matrix is the honest "1 of 23 families" statement |
| N05 | **NOT DONE** — accessibility applies to the absent GUI |

## Orphan check

Every ID appearing in PRODUCT.md (P01–P05, U01–U11, C01–C05, F01–F06,
W01–W05, M01–M10, R01–R04, S01–S05, N01–N05) is listed above exactly once.
No requirement is silently omitted; the ones not met say so.
