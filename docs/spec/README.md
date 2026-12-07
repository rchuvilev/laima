# laima — specification pack for v1.0

Status: implementation baseline, not implemented software. Date: 2026-12-07.

laima is a local-first, filesystem-native, multimodal automation application. Its primary interface is a standalone Bun/TypeScript CLI; Neutralino + React + vanilla CSS is a graphical client of that CLI. Projects are directories, steps are ordered tabs, context and results are files. A hardware-aware catalog selects a compatible model/engine recipe, downloads missing dependencies only with consent, and executes local inference.

## Reading order

1. [PRODUCT.md](PRODUCT.md) — scope and numbered requirements.
2. [ARCHITECTURE.md](ARCHITECTURE.md) — contracts, storage, CLI, UI, execution and security.
3. [CATALOG.md](CATALOG.md) — modality/task coverage, candidate engines and qualification rules.
4. [IMPLEMENTATION.md](IMPLEMENTATION.md) — phased implementation and development process.
5. [ACCEPTANCE.md](ACCEPTANCE.md) — release gates, traceability and acceptance scenarios.
6. [AGENTS.md](AGENTS.md) — standing instructions for Codex/Claude Code.
7. [START_PROMPT.md](START_PROMPT.md) — initial agent prompt.

The documents are normative together. MUST/SHALL are release requirements; SHOULD are defaults that may be changed with an ADR; MAY is optional. Candidate engine/model names are not verified installation recipes. Do not market untested capabilities as supported. A checked requirement needs executable evidence, not prose.

## Scope decisions

User-agreed: name `laima`; BunJS CLI as foundation and actual GUI invocation target; Neutralino; React; pure CSS; top project tabs; bottom ordered automation step tabs; three columns Input / Inference / Output; portable JSON project/settings; localStorage/IndexedDB for UI state/cache; local folders as artifact context; all major modalities exposed; on-demand model installation dialog; hardware-based ranking; no mandatory Docker/Python/server.

Proposed release decisions (agent must record and validate): macOS arm64 first certified GUI target; other platforms capability-gated and not certified until tested; linear workflows with explicit references, no DAG editor; one active heavy run per machine initially; optional isolated Python for otherwise unsupported tasks; no mandatory database; stable catalog IDs and pinned versions; no silent remote inference. V1 release requires a real runnable recipe in every major capability family on at least one declared supported platform, with transparent per-device availability. If impossible, block release or obtain explicit scope approval; do not silently substitute placeholders. Exact model variants, versions, performance thresholds, signing identities and licensing need verification.


---

