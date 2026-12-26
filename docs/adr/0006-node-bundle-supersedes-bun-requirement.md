# ADR 0006 — Ship a Node-executable bundle; Bun stops being a hard requirement

**Status:** accepted · **Date:** 2026-12-26 · **Supersedes:** [ADR 0005](0005-npx-distribution.md)

## Context

ADR 0005 chose **Option 2 — require Bun**, and it did so on an honest reading
of the trade-offs at the time. Its own text records what that costs:

> `npx laima` fails for anyone without Bun, which is most npx users.

It also measured the Bun surface (26 call sites across 10 files) and noted that
**every one had a direct `node:` equivalent**, concentrating the real risk in
`process/spawn.ts` — the concurrent pipe draining and process-group kill.

Two things changed since.

**1. The published entry point never actually worked for the target user.**
`npx laima --version` printed a version *in this repository*, which read as a
pass. It was a false one: npx ran the `bin` entry, which pointed at
`src/cli/index.ts` with a `#!/usr/bin/env bun` shebang, and bun happens to be
on PATH on the development machine. On the plain node every npx user has:

```
TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts"
```

ADR 0005's launcher handled that case deliberately and well — it printed
install instructions and exited 3. But "exits 3 with advice" is still "does not
run", and the decision rested on that being unavoidable.

**2. It is avoidable, and the cost was measured rather than estimated.**
Bundling the CLI with `bun build --target node` produces **236 KB with no
dependencies**. With bun removed from PATH, on plain node 22:

| command | result |
|---|---|
| `--version` | ok |
| `modality list --runnable` | ok |
| `task list`, `engine list`, `recipe list` | ok |
| `system info`, `doctor` | ok |
| `infer --modality text-to-json` (real run, writes artifacts) | **ok** |

That last row is the one that matters: a full run through the project
machinery — scan, fingerprint, adapter execute, artifact publication — not a
read-only command.

The port needed one small module, `src/core/runtime-compat.ts`, shimming
`Bun.file` / `Bun.write` / `Bun.which` / version on the read paths.
`process/spawn.ts` — the part ADR 0005 correctly flagged as risky — was **not**
ported: it still uses `Bun.spawn`, and the engines that shell out still need
bun. Those engines are all `candidate` with absent binaries anyway.

## Decision

Ship **`dist/cli.mjs`** (built by `npm run build`, wired into `prepack`) and a
CommonJS launcher `bin/laima.cjs` that prefers the bundle and falls back to bun
on the TypeScript sources when the bundle is absent.

`engines` declares **node >= 18**, not bun. Declaring a bun requirement would
refuse installs that demonstrably work.

The package is renamed **`laima-cli`**: `laima` on npm is an unrelated date
library at v1.1.0, so the name ADR 0005 assumed was never available.

## Consequences

- `npx laima-cli` works without bun. Bun remains required for development
  (`bun run src/cli/index.ts`), for the test suite, and for any engine that
  spawns a process.
- The tarball ships `bin/` + `dist/` instead of the TypeScript tree: plain node
  cannot execute `.ts`, so shipping `src/` would be dead weight for every user.
- **Three defects were found only by testing the artefact users install**, each
  invisible from the checkout:
  1. The launcher swallowed a rejected dynamic import — node printed nothing
     and exited **0**, so a hard `ReferenceError` looked like success.
  2. The bundle gated its entry on `import.meta.main`, which is **false** under
     a dynamic import. Silence plus exit 0 again.
  3. Matching `process.argv[1]` against the file name fixed (2) locally and
     still failed from a real install: npm links bins into `node_modules/.bin`,
     so argv[1] is the **symlink** path. An explicit `LAIMA_LAUNCHED` marker is
     the only reliable signal.
- Guards exist for the silence case and the symlink case; both fail without
  their fix. Verified by `npm pack` → install into a clean project → run
  through `node_modules/.bin/laima` with bun removed from PATH.
- ADR 0005 is superseded only on the runtime requirement. Its reasoning about
  the GUI runtime, the optional `@neutralinojs/neu` dependency, the consent
  gate for downloads, and the removal of `build:cli` all still stand.
