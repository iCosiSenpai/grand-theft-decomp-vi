@AGENTS.md

## Claude Code

- The SessionStart hook reports the git state. When `plan&research/00-dashboard/`
  exists, read PROJECT_STATUS, CURRENT_CONTEXT, NEXT_ACTIONS and BLOCKERS first.
- Guard hooks live in `.claude/hooks/`; machine-specific paths in
  `.claude/guard.local.json` (untracked). A denied call is final: do not rephrase it
  to get past the guard.
- Delegate with the skill `model-routing`. Use the `independent-reviewer` agent before
  integrating anything that changes lifting semantics.
- Do not enable usage credits, API billing or a paid advisor without the owner's
  explicit approval.
