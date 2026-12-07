# laima

Local-first, filesystem-native multimodal automation. Projects are directories,
steps are ordered, context and results are files. The Bun/TypeScript CLI is the
authoritative interface.

> **Status: v0.1.0 — a working foundation, not v1.0.**
> The CLI, project model, context scanner, run engine, artifact pipeline,
> catalog and ranking are implemented and tested. **No third-party inference
> engine is qualified yet**, so only the deterministic builtin recipes actually
> run on this build. See [docs/STATUS.md](docs/STATUS.md) for the exact,
> measured scope — it lists what is done, what is partial and what is absent,
> with no capability claimed that has not been demonstrated.

## Why the "candidate" wording matters

The specification this repository implements is emphatic that a catalog entry
must never be mistaken for a working feature. laima encodes that in code, not
prose:

- A recipe may report `verified` **only** if it carries qualification evidence
  and a measurement date. This is enforced by a contract test, with a positive
  control proving the check can fail.
- A `candidate` recipe **refuses to run** unless you pass `--allow-candidate`,
  and says exactly why.
- Hardware values that cannot be measured are `null` and listed under
  `unknown` — never `0`, never "assumed compatible".
- `model plan-install` **errors** rather than inventing download URLs,
  revisions or checksums for weights nobody has verified.
- Exit code 0 with no output files is treated as a **failure**, not a success.

## Install

```sh
git clone https://github.com/rchuvilev/laima.git
cd laima
npm install          # see docs/STATUS.md for why npm and not bun install
```

## Quickstart

```sh
L="bun run src/cli/index.ts"

# What actually runs on this machine, and why the rest does not
$L doctor
$L system info
$L recipe list --verified-only

# A two-step pipeline: chunk text, then index the chunks
$L project create --project ./demo --name "Demo" --id demo
mkdir -p demo/context/source && echo "hello world" > demo/context/source/a.txt

$L step add --project ./demo --id chunk --task chunk \
    --input context/source --output context/chunks \
    --recipe builtin-chunk-text --recipe-version 1.0.0

$L step add --project ./demo --id catalogue --task index --mode aggregate \
    --from-step chunk --output context/index \
    --recipe builtin-index-folder --recipe-version 1.0.0

$L run --project ./demo --dry-run     # plan only; writes nothing
$L run --project ./demo               # real run
$L run status --project ./demo        # per-step freshness
$L run --project ./demo --outdated    # reuses unchanged results
```

Every command accepts `--format json` (exactly one envelope on stdout) or
`--format jsonl` (one event per line). Diagnostics always go to stderr, so
stdout stays machine-parseable.

## Verify it yourself

```sh
npm run typecheck          # strict TS, zero errors
npm test                   # unit + contract
npm run test:integration   # real runner against the real filesystem
sh scripts/smoke.sh        # end-to-end against the real CLI
```

Measured on the development machine: **121 tests / 495 assertions, 0 failures.**

## Documentation

| Document | Contents |
|---|---|
| [docs/STATUS.md](docs/STATUS.md) | What is implemented, partial and absent — the honest scope |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layering, data flow and the rules each layer enforces |
| [docs/CLI.md](docs/CLI.md) | Command reference, exit codes, envelope and event formats |
| [docs/traceability.md](docs/traceability.md) | Every requirement ID → implementation → test → status |
| [docs/spec/INDEX.md](docs/spec/INDEX.md) | The original v1.0 specification pack this implements, in its prescribed reading order |

## Design rules

- **CLI is the only domain entry point.** A GUI would launch this CLI as a
  subprocess; it would never re-implement selection, persistence or execution.
- **No shell, ever.** Engines are spawned with an argv array and a minimal
  environment allowlist. Recipe data never becomes a command string, so a
  filename containing `; rm -rf /` is just a filename.
- **Staging then publish.** Runs write to `.laima/runs/<id>/staging/`; outputs
  are validated before publication, so a failed run leaves the previous
  successful output untouched.
- **Fingerprints over timestamps.** Reuse is decided by hashing file content,
  configuration, recipe, engine version and resolved parameters — a touched
  file with identical bytes does not invalidate downstream work.
- **No mandatory daemon, database, Docker, Python or Node.**

## Licence

MIT. Third-party engines referenced by the catalog carry their own licences,
and their model weights carry theirs; laima neither bundles nor downloads them.
