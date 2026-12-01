# Roadmap

Nothing here is a promise, and no percentage is given. An item is done when its
experiment is reproducible.

A phase may not start while an earlier one has open items. The ledger is
[docs/phases.json](docs/phases.json) and CI enforces it.

| Phase | Subject |
|---|---|
| 0 | Foundation and agent infrastructure |
| 1 | Global research ([projects](docs/research/projects.md), [papers](docs/research/papers.md), [comparison](docs/research/comparison.md), [feasibility](docs/research/feasibility.md)) |
| 2 | Architecture and technical strategy |
| 3 | Experiments on original programs (EXP-001 exists as the pilot) |
| 4+ | Implementation, interface, performance, release |

Next experiments:

- EXP-002: jump tables with a bounds proof, or a documented reason to keep refusing.
- EXP-003: the same fixtures built by another compiler (MSVC, GCC) and as ELF.
- EXP-004: scalar SSE2 arithmetic, checked against hardware including NaN handling.
- EXP-005: cost of eager versus lazy flags, measured.
