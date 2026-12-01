---
name: context-recovery
description: Rebuild a reliable picture after a compaction, a long break, contradictions, or repeated failures, before editing anything else.
---
# Context recovery

1. Stop editing. `git status`, `git log --oneline -10`, `git diff --stat`.
2. Read `plan&research/00-dashboard/*` and the newest `23-context-checkpoints/*.md`.
3. Read FACTS.md and the ADRs that touch the task; check that named files exist.
4. Run the fast tests. Trust the result over any summary.
5. Write down the task, what is verified, what is unknown, and the next step.
6. If it still does not add up, get an independent review or ask the owner.
