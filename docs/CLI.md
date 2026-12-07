# CLI reference

Run `laima <command> --help` for the authoritative, generated flag list. This
document covers the contract: formats, exit codes and events.

```sh
npx laima <command> [flags]                      # installed from npm (needs Bun on PATH)
bun run src/cli/index.ts <command> [flags]       # from a checkout
```

## Global flags

| Flag | Meaning |
|---|---|
| `--format text\|json\|jsonl` | Output shape. Default `text`. |
| `--non-interactive` | Never prompt; a missing approval becomes an error. |
| `--yes` | Approve an already-displayed plan. Never implies trusting code or accepting a licence. |
| `--help`, `-h` | Help for the command. |
| `--version`, `-V` | Version. |

Global flags may appear anywhere in the argument list.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success |
| 2 | invalid arguments or schema |
| 3 | unavailable / incompatible |
| 4 | approval required |
| 5 | install failure |
| 6 | execution failure |
| 7 | conflict |
| 8 | I/O failure |
| 130 | cancelled |

The error-code → exit-code mapping is a table in `contracts/types.ts` and is
asserted exhaustively by `tests/contract/cli.test.ts`, so it cannot drift.

## Output contract

- `--format json` — **exactly one** envelope on stdout:
  ```json
  { "ok": true,  "command": "task list", "data": { } }
  { "ok": false, "command": "run", "error": { "code": "E_UNAVAILABLE", "message": "…", "hint": "…", "retryable": false } }
  ```
- `--format jsonl` — one event per line on stdout, nothing else.
- Diagnostics, progress and human text always go to **stderr**, in every
  format, so stdout stays parseable.
- No ANSI escapes are emitted in machine formats.

## Events (`--format jsonl`)

```json
{"v":1,"runId":"…","seq":1,"ts":"2026-12-07T00:00:00.000Z","event":"run.started","data":{}}
{"v":1,"runId":"…","seq":2,"ts":"…","event":"inference.progress","data":{"unit":"files","done":1,"total":3,"indeterminate":false}}
{"v":1,"runId":"…","seq":3,"ts":"…","event":"artifact.created","data":{"path":"…","bytes":421}}
{"v":1,"runId":"…","seq":4,"ts":"…","event":"run.completed","data":{"artifacts":1}}
```

`seq` is strictly monotonic from 1 per run. Exactly one terminal event
(`run.completed` / `run.failed` / `run.cancelled` / `request.result` /
`request.error`) is emitted. When a total is unknown the progress event sets
`"total": null, "indeterminate": true` — laima does not invent percentages.
Binary data is never embedded; artifacts are reported as validated paths.

## Commands

### project
| Command | Purpose |
|---|---|
| `project create` | Create a directory with a portable `project.json` |
| `project inspect` | Project, steps and per-step run status |
| `project validate` | Structural + reference validation |
| `project rename` | Change the display name (the id stays stable) |
| `project duplicate` | Copy; context and results excluded unless asked for |
| `project migrate` | Schema migration (backup written first) |
| `project recover` | Mark interrupted runs failed |

### step
`step list`, `step add`, `step update`, `step move`, `step duplicate`,
`step remove`, `step enable`, `step disable`.

`step add` takes either `--input <dir>` or `--from-step <stepId>`, never both.
Pinning requires both `--recipe` and `--recipe-version`; pinning without a
version is refused so a model cannot change underneath you.

### catalog
| Command | Purpose |
|---|---|
| `task list` / `task inspect` | Tasks and their ports; shows how many recipes are verified |
| `recipe list` / `recipe inspect` | Recipes with their real qualification records |
| `engine list` / `engine detect` | Which engines are actually present, and why not |
| `modality list` | Declared modality transformations |
| `model recommend` | Ranked recipes for **this** machine, with reasons and exclusions |
| `model list` | Model variants and installation state |
| `model plan-install` | Errors rather than fabricating a plan — see docs/STATUS.md |

### interface
| Command | Purpose |
|---|---|
| `ui` | Launch the GUI. Fetches the WebView runtime on first use, with consent; `--install-only` fetches without opening a window. |
| `request` | Long-lived JSONL transport used by the GUI. See below. |

### execution
| Command | Purpose |
|---|---|
| `run` | `--step` / `--from` / `--to` / `--outdated` / `--dry-run` |
| `run status` | Per-step freshness with the reason |
| `run history` | Recorded runs, newest first |
| `artifact list` | Artifacts of a run, with hashes |
| `context scan` | What is selected, what is skipped and exactly why |
| `infer` | Standalone inference, no project needed |
| `system info` | Hardware; unmeasurable values reported as unknown |
| `doctor` | What works here and what does not |

### Notable run flags

- `--dry-run` resolves the plan, fingerprint and blockers. Writes nothing,
  downloads nothing. An upstream step that has not run yet appears as a
  **blocker in the plan**, not as a fatal error, so a whole fresh workflow can
  be planned.
- `--outdated` skips a step only when the fingerprint is unchanged **and** the
  previous outputs still exist.
- `--allow-candidate` permits recipes with no qualification evidence. Off by
  default, deliberately.
- `--allow-script` permits a script step to execute code from the project. Off
  by default, and never persisted: a `project.json` is untrusted data, so
  opening one must not be enough to run the code it names. The script must
  also resolve inside the project root, which is enforced separately and
  cannot be waived by this flag.
- `--confirm-replace` is required by the `replace-confirmed` collision policy.
  There is no default overwrite path anywhere in laima.

## Examples

```sh
laima doctor --format json | jq '.data.counts'
laima model recommend --task speech-recognition --format json | jq '.data.excluded'
laima context scan --input ./media --recursive --include '**/*.mp4' --format json
laima run --project ./demo --outdated --format jsonl --non-interactive
laima infer --input ./texts --output ./chunks --target chunk \
            --recipe builtin-chunk-text --recipe-version 1.0.0
```

## `laima request` — the GUI transport

```sh
laima request --stdin --format jsonl
```

One long-lived process; one JSON object per line on stdin. Every request is
dispatched through the **same router and the same command objects** as the
public CLI — this is a framing layer, not a second implementation. The design
and its reasoning are in [adr/0003-gui-transport.md](adr/0003-gui-transport.md).

Requests:

```jsonl
{"id":"q1","argv":["project","inspect","--project","/path with spaces"]}
{"id":"q2","cancel":"q1"}
```

- `argv` is an **array of strings**, never a command string. Nothing is parsed
  by a shell at any point, so a path containing `; rm -rf /` is just a path.
- `id` is echoed on every reply so concurrent callers can correlate. It is
  optional; one is generated if absent.
- Global flags work inside `argv` exactly as on the command line, including
  `--version`, `--help` and `--yes`.
- `--non-interactive` is forced: the transport owns stdin, so a prompt could
  never be answered. A missing approval is an error, as C03 requires.

Replies, for each request id:

```jsonl
{"v":1,"requestId":"q1","seq":1,"ts":"…","event":"request.accepted","data":{"argv":[…]}}
{"v":1,"requestId":"q1","seq":2,"ts":"…","event":"run.started","runId":"…","data":{…}}
{"v":1,"requestId":"q1","seq":3,"ts":"…","event":"request.result","data":{…}}
```

`request.accepted` is always `seq` 1. Exactly one terminal event
(`request.result` or `request.error`) is emitted per request, including for a
line that failed validation — a rejected request answered under a different id
would leave the caller waiting forever.

Requests run one at a time, but stdin keeps being read while one is in flight,
so a `cancel` arrives and takes effect during a long run.

Refused on purpose: a request whose argv starts with `request` (no nested
transports), and any `--format` other than `jsonl` (one envelope cannot
describe a stream of requests).
