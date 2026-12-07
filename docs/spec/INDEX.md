# laima v1.0 specification pack

This folder holds the **original, unmodified specification** that this
repository implements. It is the requirements baseline, not a description of
what is built — for the actual implementation status, see
[../STATUS.md](../STATUS.md) and [../traceability.md](../traceability.md).

## The files

[`laima-v1-specification.md`](laima-v1-specification.md) is the delivered
specification pack, byte-identical to the source (67,608 bytes). **It is the
authority.** The eight documents below are derived from it by
[`../../scripts/split-spec.sh`](../../scripts/split-spec.sh), because the
pack's own "Reading order" section links to them by name and those links would
otherwise not resolve.

Verified on split: 540 lines in, 540 lines out, all 56 requirement IDs
preserved, with a positive control proving the checker can fail.

## Reading order (as prescribed by the pack)

| # | Document | Contents |
|---|---|---|
| 1 | [README.md](README.md) | Scope decisions and the reading order |
| 2 | [PRODUCT.md](PRODUCT.md) | The 56 numbered requirements (P/U/C/F/W/M/R/S/N) |
| 3 | [ARCHITECTURE.md](ARCHITECTURE.md) | Contracts, storage, CLI surface, execution, security |
| 4 | [CATALOG.md](CATALOG.md) | Modality/task coverage and qualification rules |
| 5 | [IMPLEMENTATION.md](IMPLEMENTATION.md) | The seven phases and the development process |
| 6 | [ACCEPTANCE.md](ACCEPTANCE.md) | Release gates, A01–A18 scenarios, golden journeys |
| 7 | [AGENTS.md](AGENTS.md) | Standing instructions for a coding agent |
| 8 | [START_PROMPT.md](START_PROMPT.md) | The initial agent prompt |

## How to read this against the implementation

The specification describes a complete v1.0. This repository implements
**phases 1–2 fully, phase 3 partially, and phases 4–7 not at all**, with no
GUI. That gap is deliberate and documented rather than papered over:

- `PRODUCT.md` requirement → implementation → test → status:
  [../traceability.md](../traceability.md) (all 56 IDs, checked mechanically
  by `scripts/check-traceability.sh`).
- Honest scope, including the **M09 release blocker** (1 of 23 modality
  families has a certified recipe): [../STATUS.md](../STATUS.md).

Per the pack's own rule — *"A checked requirement needs executable evidence,
not prose"* — nothing in this repository is marked done on the strength of a
document. Regenerate the derived files after any spec change:

```sh
sh scripts/split-spec.sh
```
