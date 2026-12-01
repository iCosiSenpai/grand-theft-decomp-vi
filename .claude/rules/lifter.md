---
paths:
  - "crates/liftlab/**"
---
- `lift_rt.h` semantics come from the Intel SDM and are checked by `runtime/oracle.c`.
  An architecturally undefined flag is marked in `undef`; never give it a value.
- Declaring a flag undefined to silence an oracle failure is a bug. `expect` takes the
  set that may be undefined; widen it only with an SDM reference.
- Every new mnemonic: emitter case, oracle check if it has semantics, a fixture that
  generates it, and a mutant.
- A fixture must not contain undefined behaviour: a native fault looks like a lifter
  bug (see FE-001: `INT64_MIN / -1`).
- `uncovered=0` in the driver summary is a requirement, not a statistic.
