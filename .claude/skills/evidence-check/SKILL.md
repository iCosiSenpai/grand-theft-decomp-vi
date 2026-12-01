---
name: evidence-check
description: Check the claims in a report, README, ADR or agent output against evidence before it is published or recorded as fact.
---
# Evidence check

For each factual statement in the text:
1. Find its evidence: a command output, test, commit, or a primary source actually read.
2. Assign a label (see AGENTS.md). A search-result summary is not a primary source.
3. Look for a counter-example: rerun the command, or search for contrary evidence.
4. No evidence: delete the statement or mark it UNKNOWN.

Output a table: statement, label, evidence, action. Facts go to
`plan&research/22-known-facts/FACTS.md`, guesses to `19-hypotheses/`.
