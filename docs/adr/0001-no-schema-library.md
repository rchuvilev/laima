# ADR 0001 — Hand-written validators instead of a schema library

**Status:** accepted · **Date:** 2026-12-07

## Context

ARCHITECTURE.md permits adding a schema validator such as Zod "only if
useful", and N01 requires minimal dependencies.

## Decision

Validate with hand-written functions in `contracts/validate.ts`. The project
ships **zero runtime dependencies**; `typescript` and `@types/bun` are
dev-only.

## Rationale

- The validated surface is small and fixed: one project schema, one step
  schema, and a deliberately restricted JSON Schema subset for parameters.
- Hand-written checks produce exactly the stable error codes the CLI contract
  requires (`E_SCHEMA_INVALID` vs `E_UNSUPPORTED_SCHEMA_VERSION`) and exact
  JSON paths (`$.steps[1].input.mode`). Mapping a library's error shape onto
  that contract is comparable work to writing the checks.
- A zero-dependency CLI compiles to a standalone binary with no supply-chain
  surface, which matters for software that reads untrusted project files.

## Consequences

- The parameter schema supports only the documented subset (string, number,
  integer, boolean, enum, array, object, with ranges, defaults and patterns).
  Anything beyond it must be added deliberately.
- If recipe parameter schemas later need full JSON Schema, revisit this ADR;
  `validateParameters` is the single replacement point.
