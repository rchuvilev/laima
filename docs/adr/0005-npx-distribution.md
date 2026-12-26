# ADR 0005 — Ship on npm as `npx laima`, with Bun as a hard requirement

**Status:** superseded by [ADR 0006](0006-node-bundle-supersedes-bun-requirement.md) · **Date:** 2026-12-07

> **Superseded on the runtime requirement only.** A measured Node port (236 KB bundle,
> verified running a real `infer` with bun off PATH) made Option 1 viable after all.
> Everything here about the GUI runtime, the consent gate and the removed scripts
> still stands.

## Context

The distribution channel is `npx laima`. That raises an immediate conflict:
npx belongs to the Node ecosystem, and laima runs on Bun — it executes
TypeScript directly, with no build step, and uses `Bun.spawn`, `Bun.which`,
`Bun.file` and `Bun.stdin`.

The Bun surface was measured before deciding, not assumed: **26 call sites
across 10 files**, every one with a direct `node:` equivalent.

| API | Uses |
|---|---|
| `Bun.which` | 8 |
| `Bun.version` | 7 |
| `Bun.file` | 5 |
| `Bun.spawn` / `Bun.Subprocess` | 4 |
| `Bun.write`, `Bun.stdin`, `import.meta.main` | 3 |

So a Node port was genuinely available. Three options were weighed:

1. **Port to `node:` APIs.** One code path, runs on both runtimes, `bun test`
   still exercises exactly what ships. The risk is concentrated in
   `process/spawn.ts`, whose concurrent pipe draining and process-group kill
   are load-bearing and explicitly tested.
2. **Require Bun.** Near-zero risk, no behaviour change — but `npx laima`
   fails for anyone without Bun, which is most npx users.
3. **Prebuilt binaries per platform.** No runtime prerequisite, but each
   `bun build --compile` output is 60–100 MB and it means four or more
   published packages to maintain.

## Decision

**Option 2.** Bun is a declared prerequisite (`engines.bun`), and the package
ships TypeScript sources that Bun runs directly.

`bin/laima.mjs` is the npm entry point: plain Node, zero imports that are not
`node:` builtins, because it executes before anything about the environment is
known. It finds `bun` on PATH and re-execs with `stdio: 'inherit'` so the
output contract (one envelope on stdout, events on stdout in jsonl mode,
diagnostics on stderr, a real TTY when there is one) survives the hop. When
Bun is absent it prints install instructions and exits **3** — the same
"unavailable/incompatible" code the CLI uses for a missing engine.

### The GUI runtime

The intended approach was `bun i`-style platform selection, the way esbuild
publishes `@esbuild/darwin-arm64` with `os`/`cpu` fields. **Neutralino does not
publish such packages** — the registry has `@neutralinojs/neu` (the CLI tool)
and nothing else; binaries come from GitHub releases via `neu update`. So the
package manager cannot do the platform selection.

Instead: `@neutralinojs/neu` is an **optional** dependency, and `laima ui`
fetches the runtime on first use behind `requireApproval` — the same consent
gate the specification mandates for engine and model downloads (C03, M07). The
refusal prints what would be fetched, from where, into which directory, and
under which licence, and states that **laima has verified no digest for these
binaries**. Delegating to `neu` rather than downloading from a URL laima chose
is the honest option: M07 requires an install plan to bind exact URLs,
revisions and digests, and laima has none for these artefacts.

The `neu` lookup walks parent directories, because npm hoists an optional
dependency to the **top-level** `node_modules/.bin` rather than nesting it —
looking only beside ourselves found nothing in a real install, which is how
that bug was caught.

## Consequences

- The tarball is **250 kB across 49 files**: sources, the minified UI bundle,
  the 15 kB Neutralino client library, and two docs. No tests, no spec pack, no
  platform binaries.
- **No required runtime dependencies.** `react`/`react-dom` moved to
  devDependencies because `prepack` builds the bundle; the published package
  needs nothing but Bun.
- `ui/js/neutralino.js` (15 kB, MIT) is vendored rather than fetched — the GUI
  cannot start without it, and pinning it to the `clientVersion` in
  `neutralino.config.json` beats a second download path. The ~16 MB platform
  binaries stay out.
- **`build:cli` and the `neu build --release` packaging script were removed.**
  With npx as the channel, nothing consumed a compiled binary or a standalone
  app bundle, and a script nobody runs is a claim nobody checks. A contract
  test asserts no script references them again.
- Verified end to end from the published artefact, not from the checkout:
  `npm pack` → `npm i ./laima-0.1.0.tgz` → `laima --version`, a real
  chunk pipeline producing files on disk, `laima ui` refusing without consent
  and downloading nothing, then installing and opening the window with `--yes`.
