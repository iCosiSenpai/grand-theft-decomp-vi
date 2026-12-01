# EXP-001: lifting an x86-64 subset to C

Date: 2026-12-01. Status: REPRODUCED on one machine; see limitations.

## Question

Can integer x86-64 functions be lifted to C so that the result matches the native code,
with every unsupported case refused, and can we show that the tests would notice if it
did not?

The success criteria below were written after the first prototype ran, not before it.
Later experiments should fix them in advance.

## Method

- **Inputs.** 19 C fixtures at `-O0`, `-O1`, `-O2` and `-Os`, plus 18 assembly fixtures
  for instructions the compiler does not emit. All written for this project.
- **Differential driver.** 20,000 inputs per fixture (edge values and random), comparing
  result, 64 bytes of memory, callee-saved registers and stack pointer. Native code runs
  twice so that a nondeterministic fixture fails. Lifted code is built with UBSan traps.
- **Hardware oracle.** Runtime helpers against the host CPU, 200,000 rounds. For each
  helper the set of undefined flags must match exactly and no other register may change.
- **Refusals.** 32 instruction cases, 22 relocation and symbol cases, 5 from C, and wrong file types, each matched on the reason given (three accept one of two reasons). 3,000
  corrupted objects must not cause a panic.
- **Mutation.** Planted semantic bugs; each must be caught by the oracle, a trap case or
  the driver. The unmodified code must pass first.

## Criteria and observations

| Criterion | Observed |
|---|---|
| No difference between native and lifted | 37 fixtures, 4 levels, 0 failures |
| Every lifted basic block executed | 162 / 122 / 126 / 121 blocks at O0/O1/O2/Os, 0 not executed |
| No oracle failure | 20,800,000 comparisons, 0 failures |
| Every planted bug detected | 87 of 87 |
| No panic on corrupted objects | 3,000 rounds, 0 panics |

Reproduce: `cargo test -- --nocapture`.

Environment: Windows 11, Rust 1.99.1 (MSVC), Clang 23.1.4 (`x86_64-w64-windows-gnu`),
an Intel x86-64 CPU. The same suite also passed on GitHub's Windows runner with Clang
20.1.8 (`x86_64-pc-windows-msvc`) and Rust 1.100.0; that runner's CPU was not recorded.

## What went wrong on the way

- The first mutation run let a partial-register bug survive: the oracle did not cover
  partial writes.
- An independent review found ten ways to get **silently wrong** code from the first
  version, among them dropped relocated immediates, linked images read at the wrong
  offset, data symbols captured by generated local names, and local symbols bound to
  unrelated globals. All 35 planted bugs of that time were being caught, so a full
  mutation score had not meant what it seemed to mean. Most cases are now
  refusal tests; one (addends) is an acceptance test, name capture is prevented by
  construction, and visible return addresses remain a documented limitation.
- A second review found one more silent mis-lift (a relocation that starts before the
  instruction it patches) and prefixes hidden behind REX. Both are refused now.
- A third review found two more on unusual objects (COFF sections with an address, IFUNC
  symbols) and seven fault checks that no test covered. All are refused or tested now.
- A review by another vendor's model (Codex) found a relocated NOP that three earlier
  reviews had missed. It is refused now.
- Two fixtures contained their own bugs: a division that faults natively, and a read of
  an uninitialised register.

## Limitations

- One CPU vendor. Vendor-specific behaviour elsewhere is untested.
- 87 of 87 says these 87 bugs are caught, nothing more.
- The oracle covers arithmetic, shifts, multiplication, division and register access.
  Memory, stack, call and condition code handling are covered only through fixtures.
- AF is not modelled; instructions that read it are refused.
- Return addresses on the lifted stack are synthetic. Code that reads its own return
  address gets a different value, which is **not** detected.
- Guest memory is host memory. Faults, alignment traps, concurrency and self-modifying
  code are out of scope. There is no isolation.
- Other global symbols must resolve, at link time, to the object that was lifted. Weak,
  COMDAT and IFUNC references are refused.
- Division faults are checked against fixed cases, not against the CPU.
- Only Clang-produced COFF (two Clang versions, GNU and MSVC targets) is exercised end to
  end. ELF is parsed and tested for
  refusals and addends, not run. MSVC and GCC output are untested.
