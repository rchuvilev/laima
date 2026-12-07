# Architecture

## Layering

```
(future) React + vanilla CSS in a Neutralino WebView
        | spawns the real CLI; JSON in, JSONL out
        v
src/cli/      argument parsing, envelope/event output, command router
        | typed use cases, no business logic in the CLI layer
        v
src/core/     project · context · catalog · ranking · run · artifact · process · engines
        | Bun.spawn(argv) — never a shell string
        v
native engines + local models + the filesystem
```

`src/contracts/` is imported by everything and imports nothing from `core` or
`cli`. `core` never imports `cli`. A future `ui` would import **only**
`contracts` (serialisable shapes) and talk to the CLI as a subprocess.

## Module map

| Path | Responsibility |
|---|---|
| `contracts/types.ts` | Normative shapes; the stable error-code → exit-code map |
| `contracts/errors.ts` | `LaimaError`, the single error type crossing the CLI boundary |
| `contracts/validate.ts` | Hand-written validators (no schema dependency) |
| `core/paths.ts` | `LAIMA_HOME` resolution; traversal and symlink-escape defence |
| `core/fsx.ts` | Atomic write (temp → fsync → rename → dir fsync), canonical JSON, hashing |
| `core/lock.ts` | Advisory locks with heartbeat-based stale recovery |
| `core/project/` | Project store with revision compare-and-swap; pure step operations |
| `core/context/` | Glob matcher, magic-byte detection, deterministic scanner |
| `core/catalog/` | Tasks, engines, recipes and the `verified` predicate |
| `core/system/profile.ts` | Hardware discovery; unmeasurable values are `null` |
| `core/ranking/rank.ts` | Hard-constraint filtering, then weighted scoring |
| `core/process/spawn.ts` | argv-only subprocess manager, bounded concurrent draining |
| `core/engines/` | Adapter contract + the builtin and FFmpeg adapters |
| `core/run/` | Event emitter, fingerprint, run store, runner, workflow |
| `core/artifact/store.ts` | Staging, validation, publication, manifests |

## Properties enforced in code

### Path safety
`resolveWithin(root, candidate)` rejects a path that escapes `root`
**lexically** and again **after realpath resolution**, so a symlink pointing
outside is refused. Non-existent paths are checked against the realpath of
their nearest existing ancestor. Tested including the prefix trap
(`/a/bc` is not inside `/a/b`).

### No shell
`runProcess` takes `string[]` and never sets Bun's `shell` option. Adapters map
validated parameters onto fixed argv positions. Environment is an explicit
allowlist, so tokens and API keys are not forwarded to engines.

### Pipe deadlock avoidance
stdout and stderr are drained **concurrently** with `Promise.all`. Draining
sequentially is the classic deadlock: a child filling stderr blocks forever
while the parent waits on stdout. Each stream has a hard byte cap, and the
`TextDecoder` stays in streaming mode so multi-byte characters survive chunk
boundaries.

### Atomic persistence and conflict detection
`writeFileAtomic` writes a sibling temp file in the same directory (keeping
`rename` on one filesystem), fsyncs the data, renames, then fsyncs the
directory. `saveProject` performs a compare-and-swap on `revision` **inside**
the project lock, so a concurrent external edit yields `E_REVISION_CONFLICT`
instead of a silent clobber.

### Locks
A lock file is created with `wx` (exclusive create). The record holds a pid,
host, purpose and a heartbeat. Staleness is decided by **heartbeat age, not by
PID liveness**, because PIDs are reused. Recovery unlinks and retries the
exclusive create, so two simultaneous recoverers cannot both win. Release only
removes a lock the caller still owns.

### Fingerprints
`computeFingerprint` hashes canonical JSON of: input file paths + **content
hashes**, the step's input configuration, task, recipe id/version, engine id
and version, model variant, pre/post-processing, resolved parameters, output
formats, upstream artifact identities and the runtime version.

Deliberately excluded: the step's **id and name**. Renaming a step is cosmetic
and must not invalidate downstream work. Include/exclude globs are sorted, so
their order does not matter but their content does. Both properties are tested.

### Run lifecycle
```
resolve inputs → validate mode/modality → resolve recipe (pinned or ranked)
→ validate parameters → fingerprint → outdated check → preflight
→ acquire heavy-run lock → stage → execute → collect + validate artifacts
→ publish → write manifest → record terminal state → release
```
A failure or cancellation discards staging and never publishes, so the previous
successful output survives byte-identical. Exit 0 with zero artifacts raises
`E_OUTPUT_MISSING` — success is proven by output, not by an exit code.

### Events
`EventEmitter` guarantees a strictly monotonic `seq` from 1 and **exactly one**
terminal event; later terminal emissions are refused. Progress with an unknown
total is marked `indeterminate` rather than given a fabricated percentage.
`JsonlParser` buffers partial lines and collects malformed ones in `.malformed`
so a broken stream is a reported failure, never a silent empty success.

Event writes are serialised through one chained promise and awaited before a
run returns — an earlier fire-and-forget version raced staging cleanup and
produced unhandled rejections.

### Ranking
Hard constraints are applied first and produce an **exclusion with a reason**;
excluded candidates are never scored. Scoring then combines quality, speed,
memory headroom and readiness under the profile weights from the specification.
Any component that was never measured contributes an explicit prior and sets
`confidence` to `estimated` or `unknown`, with a human-readable sentence saying
so. Verified recipes always sort above candidates; ties break on the stable id.

## Storage layout

```
$LAIMA_HOME/            # settings, catalog cache, engines, models, locks, logs
<project>/
  project.json          # portable, versioned, relative paths
  context/…             # user inputs
  output/<step>/<run-id>/   # published artifacts + artifacts.json manifest
  .laima/
    runs/<run-id>/{run.json, events.jsonl, stderr.log, staging/}
    locks/              # project and heavy-run locks
    backups/
```

Upstream references resolve through the **last successful run's manifest**,
never by scanning an output directory — a stale directory listing would
silently feed the wrong inputs downstream.
