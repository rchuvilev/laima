# ADR 0002 — Use `npm install`, keep Bun as the runtime

**Status:** accepted · **Date:** 2026-12-07

## Context

The project targets Bun. On the Android/PRoot development device, `tsc`
failed on every Node type with `TS6054: unsupported extension`.

## Measurement

`bun install` (default, and with `--backend=copyfile`) materialises
`node_modules/@types/node` as 14 entries named like:

```
.l2s..l2s.index.d.ts0001.00020001.0002
```

instead of real `.d.ts` files. `tsc` rejects them. `npm install` on the same
machine, same package, writes `node_modules/@types/node/index.d.ts` correctly.

The fault is therefore bun's symlink/hardlink strategy against this
filesystem — not the types package, not the tsconfig.

## Decision

Install with `npm install`. Keep Bun as the runtime and test runner
(`bun test`, `bun run`, `bun build --compile`).

## Consequences

- `package-lock.json` is the committed lockfile; `bun.lock` is not used.
- On platforms where `bun install` lays files out correctly it remains usable;
  nothing in the source depends on the installer.
- Verified afterwards by a positive control: an injected type error produced
  `TS2322` and its removal returned the typecheck to clean, so the passing
  typecheck is real rather than a silently skipped one.
