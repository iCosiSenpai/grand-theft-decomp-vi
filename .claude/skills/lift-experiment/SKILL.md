---
name: lift-experiment
description: Run a new recompilation or binary-analysis experiment on original test programs, from hypothesis to recorded evidence. Use when adding instruction support or starting an EXP-nnn.
---
# Lift experiment

1. Create `experiments/exp-nnn-slug/README.md`: hypothesis, inputs (original programs
   only), environment, method, success criteria. Write these before running anything.
2. Add fixtures to `crates/liftlab/fixtures/fixtures.c`; list them in `driver.c`.
3. Implement; unsupported cases stay errors with a reason.
4. Add oracle checks, then at least one mutant per new rule.
5. `cargo test`. A surviving mutant means the tests are weak: strengthen the tests.
6. Send the diff to `independent-reviewer`.
7. Record observed output, tool versions and limitations in the experiment README.
   Failures go to `plan&research/20-failed-experiments/`.

Common errors: UB in fixtures, buffered output hiding a crash, vacuous comparisons,
asserting on text the tool did not print.
