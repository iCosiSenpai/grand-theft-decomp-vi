// SessionStart: short orientation. PreCompact: snapshot for recovery. Never blocks.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mainCheckout } from "./guard-rules.mjs";

const root = process.env.CLAUDE_PROJECT_DIR || path.resolve(import.meta.dirname, "../..");
const ops = path.join(root, "plan&research");
const git = (...args) => {
  try {
    return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 5000 }).trim();
  } catch (e) {
    return `(git ${args[0]} failed: ${e.message.split("\n")[0]})`;
  }
};
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "");

/** The gate runs from .git/hooks; it must match the one in the tree. */
function installed() {
  const gate = path.join(mainCheckout(root, fs), ".git/hooks/gate/check-files.mjs");
  const source = path.join(root, "tools/guard/check-files.mjs");
  return fs.existsSync(gate) && fs.existsSync(source) && fs.readFileSync(gate, "utf8") === fs.readFileSync(source, "utf8");
}

const input = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
if (input.hook_event_name === "PreCompact") {
  const dir = path.join(ops, "23-context-checkpoints");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.writeFileSync(
    path.join(dir, `${stamp}.md`),
    `# Checkpoint ${stamp} (${input.trigger ?? "unknown"})\n\nHEAD: ${git("log", "-1", "--format=%h %s")}\n\n` +
      `## git status\n\n${git("status", "--short", "--branch")}\n\n## Next actions at this point\n\n${read(path.join(ops, "00-dashboard/NEXT_ACTIONS.md"))}`,
  );
  const old = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().slice(0, -20);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
} else if (input.hook_event_name === "SessionStart") {
  const dirty = git("status", "--short").split("\n").filter(Boolean).length;
  const hasOps = fs.existsSync(path.join(ops, "00-dashboard"));
  const context = [
    `HEAD ${git("log", "-1", "--format=%h %s")}; ${dirty} uncommitted path(s).`,
    hasOps
      ? "Private operational centre present: read plan&research/00-dashboard/{PROJECT_STATUS,CURRENT_CONTEXT,NEXT_ACTIONS,BLOCKERS}.md before starting."
      : "No private operational centre in this checkout (expected in clones and worktrees).",
    fs.existsSync(path.join(mainCheckout(root, fs), ".claude/guard.local.json")) ? "" : "guard.local.json is missing: no protected paths are configured.",
    installed() ? "" : "The git hooks are missing or out of date: run `node tools/guard/install-hooks.mjs`.",
    input.source === "compact" ? "Context was compacted: verify against git and plan&research/23-context-checkpoints, not the summary alone." : "",
  ].filter(Boolean).join(" ");
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
}
