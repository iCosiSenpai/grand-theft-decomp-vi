# Roadmap

Nothing here is a promise, and no percentage is given. An item is done when its
experiment is reproducible.

| Phase | Subject | State |
|---|---|---|
| 0 | Guards, instructions, CI, identity | In place, still being hardened |
| 1 | Survey of recompilation and compatibility projects | First pass done; licences and papers still to be read in full |
| 2 | Architecture decisions and testing strategy | ADR-0001, ADR-0002 |
| 3 | Experiments on original programs | EXP-001 recorded |
| 4+ | Runtime, graphics and tooling experiments | Not started |

Next experiments:

- EXP-002: jump tables with a bounds proof, or a documented reason to keep refusing.
- EXP-003: the same fixtures built by another compiler (MSVC, GCC) and as ELF.
- EXP-004: scalar SSE2 arithmetic, checked against hardware including NaN handling.
- EXP-005: cost of eager versus lazy flags, measured.
