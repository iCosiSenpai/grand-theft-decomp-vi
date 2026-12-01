---
name: model-routing
description: Choose model, effort and verification before delegating a significant task to a subagent, or when an attempt failed and escalation is being considered.
---
# Model routing

1. Can a deterministic tool do it (compiler, test, script, grep)? Use that.
2. Otherwise pick the cheapest row whose failure mode you can detect:

| Work | Model | Effort | Verified by |
|---|---|---|---|
| Inventory, extraction, log triage | haiku | low | spot check against source |
| Implementing a written spec, tests, docs, web research | sonnet | medium/high | tests; primary sources |
| Architecture, lifter semantics, hard debugging, review | opus | high/xhigh | oracle, differential, mutation |
| Unsolved after opus with a changed method; milestone audit | fable | high | independent reproduction |

3. Pass `model` on the Agent call. Precedence (docs, checked 2026-12-01): call
   parameter, then agent frontmatter, then `CLAUDE_CODE_SUBAGENT_MODEL`, then session.
   `CLAUDE_CODE_EFFORT_LEVEL` overrides every effort setting, so leave it unset.
4. Escalate only with a new method or new evidence, never just a bigger model.
5. Fable advisor or usage credits may be billed: ask the owner first.
6. Log in `plan&research/29-model-routing/LOG.md`: task, model requested, why, result.
   Write "not observable" for anything you cannot confirm.

Never use routing to get around a refusal or a permission.
