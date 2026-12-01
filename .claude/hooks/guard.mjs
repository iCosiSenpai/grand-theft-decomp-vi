// PreToolUse hook. A call that cannot be checked is blocked (exit 2). It cannot block if
// this file itself does not parse, node is missing, or the harness times it out.
// A missing guard.local.json is allowed, so that clones work; SessionStart reports it.
// Linked worktrees use the configuration of the main checkout.
import fs from "node:fs";
import path from "node:path";

try {
  // Imported here so that a broken rules file is caught too.
  const { decide, readConfig, mainCheckout } = await import("./guard-rules.mjs");
  const call = JSON.parse(fs.readFileSync(0, "utf8"));
  const root = process.env.CLAUDE_PROJECT_DIR || path.resolve(import.meta.dirname, "../..");
  const local = path.join(mainCheckout(root, fs), ".claude", "guard.local.json");
  const protectedPaths = fs.existsSync(local) ? readConfig(fs.readFileSync(local, "utf8")) : [];
  const { decision, reason } = decide(call, protectedPaths);
  if (decision !== "allow") {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason },
    }));
  }
} catch (e) {
  process.stderr.write(`guard hook could not check this call: ${e.message}\n`);
  process.exit(2);
}
