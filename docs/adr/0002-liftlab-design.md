# ADR-0002: liftlab emits C and refuses what it cannot prove

Status: accepted, 2026-12-01

**Problem.** Choose a first architecture for recompilation experiments that can be
validated, on x86-64 input.

**Alternatives.** Lift to LLVM IR (stronger optimisation, heavy versioned dependency);
use an existing lifter such as Remill or Rellume (mature, but then we would be studying
their semantics rather than testing our own); emit C (readable, any compiler can check
it, easy to run under sanitizers).

**Decision.** Rust lifter, C output. Decoding by `iced-x86`, object parsing by `object`,
semantics written here in `lift_rt.h`. Recursive traversal from known function symbols.
Anything outside the subset is an error. Undefined flags are tracked and trap when read.

**Why Rust and C.** The parser handles untrusted bytes, so memory safety matters; the
output must be compilable by unrelated compilers.

**Costs.** Flags are computed eagerly, so lifted code is slow; performance is not a goal
yet. Guest memory is host memory, so this is not an isolation boundary. Symbols are
required. Single-threaded integer code only.

**Revisit when** SIMD, indirect control flow or performance become the subject of an
experiment.
