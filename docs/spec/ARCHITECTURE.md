# Architecture and technical specification

## 1. Boundaries and dependencies

```
React + vanilla CSS (Neutralino WebView)
       | actual CLI subprocess, JSON request / JSON(L) responses
       v
laima (Bun standalone CLI) <--- shell / Codex / Claude Code
       | typed application use cases
       v
project / context / catalog / ranking / installer / run / artifact services
       | Bun.spawn(argv), JS workers, optional isolated Python workers
       v
native engines + local models + filesystem
```

CLI is the only domain entry point; GUI can use native folder dialogs, window functions and browser storage but never duplicate model selection, persistence or execution. No required daemon, HTTP service, Docker, Node runtime or Python in base distribution. An internal worker is permitted for an engine that needs it; it is not an alternative public API. All first-party core code TS/Bun except CSS and minimal platform packaging. Use strict TS, React hooks/context, native DOM controls, CSS modules or scoped classes, CSS variables, Grid/Flexbox, Vite or Bun build (choose one through a small spike). Prefer built-in Bun and Node-compatible APIs; add schema validator (e.g. Zod) only if useful. Lock dependencies. No Tailwind, shadcn, Redux, Electron. Single repo until actual package boundaries require workspaces.

```
src/{cli,contracts,core,ui}/
src/cli/{index,router,output,commands}/
src/core/{project,context,catalog,system,ranking,install,run,artifact,process,engines}/
src/ui/{app,widgets,features,entities,shared}/
src/ui/widgets/{project-tabs,step-tabs,input-panel,inference-panel,output-panel,cli-panel,status-bar}/
src/ui/shared/{cli,storage,components,styles,hooks}/
catalog/{tasks,modalities,engines,models,recipes}/
fixtures/ tests/{unit,contract,integration,e2e}/ scripts/ docs/
neutralino.config.json package.json bun.lock tsconfig.json
```

Core imports contracts, never UI. CLI imports core; UI imports serializable contracts only, communicates through CLI. Adapter modules cannot mutate project configuration or bypass artifact publishing. Package scripts: `dev:cli`, `dev:ui`, `dev`, `typecheck`, `lint`, `test`, `test:integration`, `test:e2e`, `test:real`, `build:cli`, `build:ui`, `package`, `verify`. Document exact flags after implementation. No fake test scripts.

## 2. Filesystem and persistence

Use OS-appropriate application data/cache/config roots with LAIMA_HOME override for tests and portable setups. Never require writing to application bundle or repository. Example:

```
$LAIMA_HOME/
  settings.json             # portable user presets; no secrets
  system-profile.json       # regenerable
  catalog/                  # versioned curated registry + remote metadata cache
  engines/<id>/<version>/<platform>/manifest.json
  models/<recipe-or-content-id>/manifest.json
  downloads/<install-id>/   # partial files + resume info
  benchmarks/*.json         # measurements keyed by recipe + system
  locks/ logs/ cache/
<project>/
  project.json
  context/{01-source,02-transcript,03-summary,04-narration}/
  .laima/runs/<run-id>/{run.json,events.jsonl,stderr.log,staging/}
  .laima/locks/
```

Project file and user settings written atomically via sibling temp file, flush as appropriate, rename; revision compare-and-swap under lock. Validate before replacing and retain a backup before migration. Detect external changes and surface conflicts. JSON UTF-8, versioned, reject unknown future versions. Run records immutable after terminal state; append events while active; recover interrupted state without calling it successful. Use per-run output directory by default (`output/<run-id>/`); upstream references resolve to explicit successful run manifest, never scan stale directory indiscriminately. Optional fixed destination publish must be collision-safe; use staging on same filesystem or copy/verify/rename; multi-file publication uses manifest/pointer commit, not a claim of global atomic rename. If external output roots allowed, explicit user authorization and validated realpaths; reject overlap with active input or other writer unless safe explicit mode. Do not recursively follow symlinks by default. Control files excluded from model input. Support project-relative paths and explicit external absolute paths; show portability warning for latter.

Browser storage: localStorage stores open tabs (paths), active IDs, splitter ratios, display/theme preferences. IndexedDB holds disposable catalog/previews and remote search cache; cache version/TTL and quota handling. Core catalog must remain accessible to CLI without browser; never make IndexedDB the sole copy of install data. Stable WebView origin must be tested (port, scheme, profile); if unstable, restore essential UI session via native application storage or portable settings, not silent state loss. No duplicate authoritative project JSON in UI. Actual run state reloaded from CLI on reopen.

## 3. Data contracts (normative shape; implement schemas and generate examples)

```ts
type Modality = 'text'|'code'|'document'|'image'|'audio'|'video'|'mesh'|'table'|'json'|'timeseries'|'tensor'|'embedding'|'mask'|'annotation'|'observation'|'action'|'event'|'mixed';
type Mode = 'context'|'batch'|'aggregate'|'stream';
interface Port { id:string; modality:Modality; mimeTypes:string[]; required:boolean; multiple:boolean; role:string; maxBytes?:number; }
interface Project { schemaVersion:1; id:string; revision:number; name:string; steps:Step[]; }
interface Step { id:string; name:string; enabled:boolean;
  input:{source:{kind:'directory';path:string}|{kind:'step';stepId:string;portIds?:string[]}; modality:Modality|'auto'; mode:Mode; recursive:boolean; include:string[]; exclude:string[]; instructions?:string; roles?:Record<string,string[]>};
  inference:{taskId:string; modalityId?:string; selection:{kind:'auto';profile:'balanced'|'quality'|'speed'|'lightweight'}|{kind:'pinned';recipeId:string;version:string}; parameters:Record<string,unknown>};
  output:{directory:string; formats:string[]; collision:'new-run'|'fail'|'replace-confirmed'};
}
interface Task { id:string; title:string; inputs:Port[]; outputs:Port[]; modes:Mode[]; modalityIds:string[]; }
interface Recipe { id:string; version:string; taskId:string; modalityId:string; engineId:string; engineVersion:string; modelVariantId?:string; inputs:Port[]; outputs:Port[]; modes:Mode[]; requirements:SystemRequirements; dependencies:Dependency[]; parameters:JsonSchema; preprocess:string[]; postprocess:string[]; adapterId:string; license:string; qualification:Qualification[]; }
interface Dependency { id:string; kind:'engine'|'weights'|'config'|'worker'; source:string; revision:string; files:{path:string; bytes?:number; sha256?:string}[]; license:string; }
interface Artifact { id:string; runId:string; portId:string; relativePath:string; modality:Modality; mimeType:string; role:string; bytes:number; sha256:string; parents:string[]; }
interface Run { id:string; projectId?:string; stepId?:string; state:RunState; fingerprint:string; recipeId:string; recipeVersion:string; engineVersion:string; parameters:Record<string,unknown>; inputs:Artifact[]; outputs:Artifact[]; startedAt:string; finishedAt?:string; error?:StructuredError; }
```

`SystemRequirements`, `Qualification`, `JsonSchema`, `RunState`, `StructuredError` require explicit schema definitions: OS/arch/backend/version, memory/disk constraints (including unknown), tested platform/device/version and evidence, allowed schema subset (string/number/integer/boolean/enum/arrays/objects with ranges/defaults), stable error code/message/hint/retryable. IDs must not be display names. Validate inputs/outputs against schemas. Required roles (prompt/reference/mask/query/documents etc.) must be assignable in UI and CLI. Task and recipe ports must agree; pre/post converters are explicit typed transformations. Artifact manifest uses relative paths to its containing root, no secret/full prompt unless user opts in. Run fingerprint uses canonical JSON, sorted file identities/content hashes, step config, resolved upstream artifact IDs/hashes, seed, recipe/model file identities, runtime and converter versions. Nondeterministic replay is not guaranteed byte identical.

Example project:

```json
{"schemaVersion":1,"id":"demo","revision":0,"name":"Media","steps":[{"id":"transcribe","name":"Transcribe","enabled":true,"input":{"source":{"kind":"directory","path":"context/source"},"modality":"video","mode":"batch","recursive":false,"include":["**/*.mp4"],"exclude":[]},"inference":{"taskId":"speech-recognition","modalityId":"audio-to-text","selection":{"kind":"auto","profile":"balanced"},"parameters":{"language":"auto"}},"output":{"directory":"context/transcript","formats":["txt","srt"],"collision":"new-run"}},{"id":"summary","name":"Summarize","enabled":true,"input":{"source":{"kind":"step","stepId":"transcribe","portIds":["transcript"]},"modality":"text","mode":"context","recursive":false,"include":[],"exclude":[],"instructions":"Summarize the transcript."},"inference":{"taskId":"summarization","modalityId":"text-to-text","selection":{"kind":"auto","profile":"quality"},"parameters":{}},"output":{"directory":"context/summary","formats":["md"],"collision":"new-run"}}]}
```

The video source is converted to audio explicitly by the recipe; this is not a claim that Whisper accepts video natively. Example IDs illustrative until catalog finalized.

## 4. CLI public surface

Canonical project argument `--project <directory-or-project.json>`; stable IDs for tasks/recipes. Global `--format text|json|jsonl`, `--non-interactive`, `--yes` (explicit install consent only within plan), `--help`, `--version`. No ambient cwd project selection in destructive commands unless explicit. JSON one envelope, JSONL stream only; stderr diagnostics; no progress escape sequences in machine modes. Exit codes: 0 success, 2 invalid arguments/schema, 3 unavailable/incompatible, 4 approval required, 5 install failure, 6 execution failure, 7 conflict, 8 I/O failure, 130 cancelled. Document and test.

| Group | Subcommands |
|---|---|
| project | create, inspect, validate, rename, duplicate, export, migrate |
| step | list, add, update, move, duplicate, remove, enable, disable |
| context | scan, validate, preview |
| modality | list, inspect |
| task | list, inspect |
| recipe | list, inspect, validate |
| model | search, list, inspect, recommend, plan-install, install, uninstall, benchmark |
| engine | list, detect, inspect, plan-install, install, uninstall, validate |
| system | info, scan, benchmark, status |
| settings | get, set, export, import |
| artifact | list, inspect |
| run | execute (`laima run --project ...`), status, cancel, history; flags --step, --from, --to, --outdated, --dry-run |
| infer | standalone: --input, --input-type, --target, --modality, --model or --recipe, --output, --parameters-file, --mode |
| doctor | diagnose with actionable remediation |
| ui | open packaged GUI if installed |

Use JSON schema for commands that accept complex config (`--config`, `--request-stdin`). Prefer explicit parameter file or stdin over huge escaped args. Examples:

```
laima project create --project ./demo --name Demo --format json
laima task list --input-type audio --format json
laima model recommend --task speech-recognition --input ./demo/context/source --format json
laima model plan-install --recipe whisper-turbo --format json
laima model install --plan <plan-id> --yes --non-interactive --format jsonl
laima run --project ./demo --step transcribe --format jsonl
laima run --project ./demo --outdated --non-interactive --format jsonl
laima infer --input ./audio --input-type audio --target speech-recognition --model auto --output ./text --format jsonl
```

`--dry-run` resolves plan, constraints and approvals but writes no artifacts/downloads. Installation plan binds versions/URLs/digests/bytes/license; changed plan requires reapproval. `--yes` must not imply trusting arbitrary code or accepting unknown license. Destructive operations require distinct explicit confirmation flags. Noninteractive install does not assume consent.

### Transport and events

Neutralino `os.spawnProcess(command)` accepts a string, emits `spawnedProcess` events for stdout/stderr/exit, supports stdin and termination. Use a fixed trusted CLI path plus constant subcommand e.g. `laima request --stdin --format jsonl`; safely escape executable path for platform, pass user arguments in JSON through stdin using `updateSpawnedProcess`, never concatenate user text into shell. Register listeners before spawn; buffer early events by process ID, drain on exit, decode UTF-8 and JSONL across arbitrary chunks; cap event size/log buffers. `request` must use exactly same router/use cases as public CLI, not a second implementation. A thin Bun launcher extension is fallback only if native process transport fails integration, still invoking actual CLI. GUI displays equivalent shell command safely quoted for target shell; JSON.stringify is not shell escaping. Use native allowlist and local trusted resources.

```jsonl
{"v":1,"requestId":"q1","runId":"r1","seq":1,"ts":"2026-12-07T00:00:00Z","event":"run.started","data":{}}
{"v":1,"requestId":"q1","runId":"r1","seq":2,"ts":"2026-12-07T00:00:01Z","event":"inference.progress","data":{"unit":"files","done":1,"total":3}}
{"v":1,"requestId":"q1","runId":"r1","seq":3,"ts":"2026-12-07T00:00:02Z","event":"artifact.created","data":{"path":"result.txt"}}
{"v":1,"requestId":"q1","runId":"r1","seq":4,"ts":"2026-12-07T00:00:03Z","event":"run.completed","data":{}}
```

Events: request accepted/result/error; run queued/started/completed/failed/cancelled; step started/completed/failed/skipped; install planned/started/progress/completed/failed/cancelled; model resolving/loading/ready; inference started/chunk/progress; artifact created; log; benchmark sample. All correlate request/run/step/install IDs as applicable. Terminal event exactly once, consistent exit code; malformed stream/abrupt exit becomes failure. Binary media never sent through JSONL; return validated paths. Support text streaming without unbounded UI state. Use monotonic sequence per run, UTC timestamps; unknown progress indeterminate.

## 5. Execution engine

Adapter contract: `probe`, `plan`, `prepare`, `execute` (spawn or worker), `parseEvents`, `collect`, `validateArtifacts`, `cancel`, `benchmark`. Shared subprocess manager uses Bun.spawn argv, minimal env, isolated cwd, concurrent bounded pipe draining, timeout, graceful termination then forced process-tree cleanup with platform-specific implementation. Never run arbitrary shell commands from recipe data; adapter code maps validated parameters to fixed argv. Optional custom script support requires separate trust grant and not a release dependency.

Run: resolve input and selected recipe → validate permissions/roles/format/limits → preflight available RAM/disk/backend → ensure consent and installed files → lock resources/project → fingerprint → stage → preprocess → run engine → postprocess → validate outputs (format, not empty, manifest) → publish → record terminal status → release locks. On failure preserve prior successful outputs; no false success on exit 0 without expected artifacts. Batch deterministic ordering and one output per input; failures fail-fast unless explicit per-file policy, recorded individually. Context mode rejects oversized inputs or uses explicit recipe-specific chunking; aggregate semantics defined by task. Stream mode bounded queues/backpressure, explicit stop, separate process capabilities. Action outputs are serialized data; physical/system actions not executed by default.

One heavy job per machine initially; acquire global lock across GUI and CLI with process identity/start timestamp and stale recovery, avoid PID reuse assumptions. Per-project writes serialized. Cancellation across CLI processes uses cancellation request file or process signal with ownership validation, polling/ack and escalation; define GUI close behavior (ask stop or leave run observable if platform supports it). No automatic background run on app exit. Run history survives restart; interrupted jobs never marked complete. Invalidation walks explicit dependency edges, not tab order alone; downstream stale if selected successful upstream output/config changes. Reorder/remove blocked if references invalid unless user relinks. `--outdated` reuses only verified outputs and fingerprints.

## 6. Model discovery, installer and recommendation

Curated versioned compatibility registry is authoritative. HF search provides candidates, metadata and license information, not proof of executability. Exact variant identity includes model family, repository, pinned revision, file set, format, quantization, engine version, backend and capability. Remote updates signed or trusted versioned source; user imports require validation and explicit trust. No executable remote recipe code. Download via fetch streams or audited CLI; HEAD/range/ETag when supported, resume only if source identity unchanged, atomic `.part` rename after verification, safe extraction (no traversal/symlink/hardlink escape, bounded unpack size), per-install lock/dedupe, cleanup policy. Handle gated repos with explicit auth and license acceptance; store token in OS keychain or environment, never URL/log/project. Verify SHA-256 from trusted metadata where available; if unavailable distinguish locally computed hash from upstream authenticity and require policy/consent. Verify binary provenance/signature when applicable. No silent privilege escalation, package manager global changes or curl-pipe-shell. Install workers in app-managed environment with pinned dependencies and license notices. Failed smoke test = not ready. Uninstall reference-aware, dry-run and confirmation; delete only owned paths.

System profile: OS/arch, CPU features/core count, total and available memory (macOS memory pressure/unified memory; not just os.freemem), GPU/VRAM/backend, disk free, runtime versions, permissions. Use OS APIs or fixed probes (`sysctl`, `system_profiler`, `nvidia-smi` where present), no shell injection. Missing data = unknown, not zero or compatible. Assess candidate input size, context/KV cache, weights, activations, runtime overhead, peak memory, disk staging; use measured or conservative recipe estimate with explicit confidence. Hard constraints first: incompatible task/ports, unsupported platform/backend/format, disallowed license, insufficient resources, unavailable dependencies. Unknown support not ranked as verified.

Ranking example normalized to [0,1]: score = .45Q+.25S+.20M+.10R for balanced; presets quality (.65,.15,.15,.05), speed (.20,.55,.15,.10), lightweight (.20,.20,.50,.10). Q = task-specific evidence (not parameter count); S = measured or documented prediction for workload; M = safe headroom / efficiency; R = installed readiness and setup cost. Compare same task/workload; unknown metrics use explicit prior with lower confidence and explanation, do not invent measurements. Tie-break stable ID. Show estimate vs measured, provenance, date, reasons, excluded candidates, available vs downloadable. Re-evaluate preflight before run. Benchmark exact recipe on synthetic/consented fixtures, record load time, latency, throughput, peak memory where measurable, correctness/quality task metric separately, OS/hardware/runtime/parameters and repeat count. Cache invalidated on changes. Auto selection never triggers download without approved plan; pinned mismatch fails. No fabricated hardware score in production.

## 7. GUI implementation details

Top tabs open multiple projects; bottom tabs ordered steps. Central 3 columns with independent scrolling, CSS Grid splitters with keyboard support, width preference localStorage, focus management. Input folder inventory from CLI scan, filter/mode/roles/instructions and native folder picker. Inference target list from CLI; modality selectable only valid options (auto if unique); ranked recipe list with evidence, status, resource estimates, parameters schema, installation dialog. Output directory, formats, collision policy, expected artifacts vs actual successful manifest, preview/open/use next. Run toolbar, copy command, event/log drawer, status bar. Empty/error/loading states, no models and incompatible hardware explanation. Switching tabs retains edits and run progress by project/step ID; project config autosave with revision checks. Keyboard access and screen reader labels. Use real HTML dialog or accessible React modal; system WebView feature detection. Text/JSON/table/image/audio/video previews from authorized paths; 3D basic preview if supported else explicit external open. No unsafe HTML rendering from model outputs; escape/sanitize. Avoid loading entire large file into WebView. Keep model data and secrets out of browser storage.

## 8. Packaging and security

Compile CLI with `bun build --compile` for declared targets; package Neutralino and local frontend with fixed CLI path, no mandatory Bun installed. Native addons may need separately packaged runtime workers; test them, do not promise single binary for all engines. macOS signing/notarization and Gatekeeper checks for GUI and downloaded executables; record external licenses and SBOM. Native APIs allowlist minimal operations; no remote WebView pages; CSP, localhost bind/auth if Neutralino internal server, no exposed custom API. Use command allowlists, input schemas, path authorization, lockfile, integrity verification, secret redaction. Offline test after install with network disabled. No silent telemetry. External dependencies may themselves network; enforce documented offline flags/test, reject unsupported remote execution. Threat model untrusted model repos, malicious archive, malicious project, prompt injection, symlink, shell injection, cross-project overwrite, arbitrary tool/action. Never claim model sandbox if not actually implemented; optional Python code executes under user permissions and requires explicit trust. Logs bounded, configurable retention, user-visible deletion/export.


---

