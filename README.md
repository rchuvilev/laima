# laima

Local-first, filesystem-native multimodal automation. Projects are directories,
steps are ordered, context and results are files. The Bun/TypeScript CLI is the
authoritative interface.

> **Status: v0.1.0 — a working foundation, not v1.0.**
> The CLI, project model, context scanner, run engine, artifact pipeline,
> catalog, ranking and a Neutralino/React GUI are implemented and tested.
> **No third-party inference engine is qualified yet**, so only the
> deterministic builtin recipes and your own Bun scripts actually run on this
> build. See [docs/STATUS.md](docs/STATUS.md) for the exact, measured scope —
> it lists what is done, what is partial and what is absent, with no capability
> claimed that has not been demonstrated.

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
npx laima doctor        # no install step; needs Bun on PATH
```

**Bun is a hard requirement**, not a preference: laima runs TypeScript directly
and uses Bun's process and filesystem APIs. If it is missing, the launcher says
so and exits 3 rather than failing with a cryptic `env: bun` error.

```sh
curl -fsSL https://bun.sh/install | bash      # or: brew install oven-sh/bun/bun
```

From a checkout, for development:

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

## The GUI

```sh
npx laima ui       # installed: fetches the WebView runtime once, with consent
npm run dev:ui     # from a checkout: builds the bundle and opens the window
```

The window needs a Neutralino WebView binary (~16 MB). It is **not** bundled —
seven platforms would mean every CLI user downloading six they cannot run — so
`laima ui` fetches the one for this machine on first use and **refuses without
explicit consent**, printing what it would fetch, from where, and under which
licence:

```
$ npx laima ui --non-interactive
  what      Neutralino binaries (~16 MB), including neutralino-mac_arm64
  from      github.com/neutralinojs/neutralinojs releases, via @neutralinojs/neu
  licence   MIT
laima has NOT verified a digest for these binaries; the upstream tool fetches them.
error [E_APPROVAL_REQUIRED]: downloading the Neutralino WebView runtime needs explicit approval
```

Three columns — Input, Inference, Output — with project tabs above and the
ordered steps below. It holds **no domain logic**: every action becomes an argv
array sent to one long-lived `laima request --stdin --format jsonl` child
process, and the panel at the bottom shows the exact shell-quoted command
equivalent to whatever you just did, ready to copy. If something cannot be
expressed as a real command, the GUI says so instead of simulating it.

That design is also what keeps it safe. `os.spawnProcess` takes a *string*, so
the command string is constant and every path, glob and instruction travels
afterwards as JSON on stdin — there is no code path from what you type into
something a shell parses. See
[docs/adr/0003-gui-transport.md](docs/adr/0003-gui-transport.md).

## Steps that run your own code, and agents as models

A step is a task plus a recipe, which is already enough to express both:

```sh
# A Bun script you wrote processes the input.
$L step add --project ./demo --id upper --task script \
    --input context/source --output context/upper \
    --recipe bun-script-transform --recipe-version 1.0.0
$L step update --project ./demo --id upper --parameters '{"script":"scripts/upper.ts"}'
$L run --project ./demo --step upper --allow-script
```

The script gets one JSON job on stdin (`inputs`, `upstream`, `outputDir`,
`parameters`, `instructions`, `mode`) and writes into the directory it is
handed. It needs `--allow-script` every time — a project file is untrusted
data, so opening one never grants permission to run the code it names — and it
must live inside the project root, which no flag can waive.

Claude Code and Codex are registered as engines, so they rank as models for the
text tasks:

```sh
$L model recommend --task summarization --format json | jq '.data.ranked[].recipeId'
```

They are **candidate**: running one costs money under your own account and
sends project content to its provider. laima detects the binaries and will
attempt them with `--allow-candidate`, but nothing here claims they work —
no inference has ever been run from this repository.

## Verify it yourself

```sh
npm run typecheck          # strict TS (CLI and UI), zero errors
npm test                   # unit + contract
npm run test:integration   # real runner and real CLI processes
sh scripts/smoke.sh        # end-to-end against the real CLI
npm run verify             # all of the above + traceability + the UI bundle
```

Measured on the development machine: **194 tests / 872 assertions, 0 failures**,
and `SMOKE PASSED` across 14 sections.

## Documentation

| Document | Contents |
|---|---|
| [docs/STATUS.md](docs/STATUS.md) | What is implemented, partial and absent — the honest scope |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layering, data flow and the rules each layer enforces |
| [docs/CLI.md](docs/CLI.md) | Command reference, exit codes, envelope and event formats |
| [docs/traceability.md](docs/traceability.md) | Every requirement ID → implementation → test → status |
| [docs/adr/](docs/adr/) | Decisions and the options rejected — including the GUI transport and the script/agent trust model |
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
- **The GUI is a client, not a peer.** It imports only `contracts/` and reaches
  the domain exclusively by running the CLI. A contract test enforces the
  import direction so it cannot quietly grow its own copy of the logic.
- **No mandatory daemon, database, Docker, Python or Node.**

## Licence

MIT. Third-party engines referenced by the catalog carry their own licences,
and their model weights carry theirs; laima neither bundles nor downloads them.
