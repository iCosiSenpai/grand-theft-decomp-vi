# ADR-0001: Scope and authorised inputs

Status: accepted, 2026-12-01

**Problem.** The project studies recompilation and compatibility techniques that are
often discussed around a commercial game. Without a hard boundary, code or data of
unknown origin could end up in the work.

**Decision.** Experiments use only programs written for this project, open-source
programs under their licences, and synthetic data. Commercial game files, leaked
material and protection circumvention are out of scope. The rule is in `AGENTS.md` and
backed by a tool-call guard, a git gate and CI.

**Alternatives.** "Bring your own dump" tooling was rejected: it would tie the project
to inputs it cannot verify and cannot test in public.

**Consequences.** No claim about any game or console can be made. Results generalise
only as far as the experiments show. Revisit only for inputs whose owner has given
documented permission.
