// Installs the git gate into the repository's own hooks directory, so that it also runs
// on branches and worktrees that do not contain tools/guard. Run after cloning and after
// changing check-files.mjs.   node tools/guard/install-hooks.mjs [--check]
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const root = git("rev-parse", "--show-toplevel");
const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
const hooks = path.join(common, "hooks");
const files = {
  "gate/check-files.mjs": fs.readFileSync(path.join(import.meta.dirname, "check-files.mjs"), "utf8"),
  "pre-commit": '#!/bin/sh\nexec node "$(git rev-parse --path-format=absolute --git-common-dir)/hooks/gate/check-files.mjs" --staged\n',
  "pre-push":
    '#!/bin/sh\nset -e\nnode "$(git rev-parse --path-format=absolute --git-common-dir)/hooks/gate/check-files.mjs" --pre-push\n' +
    "if [ -f Cargo.toml ]; then cargo fmt --check; fi\n",
};

if (process.argv.includes("--check")) {
  const stale = Object.entries(files).filter(([n, data]) => !fs.existsSync(path.join(hooks, n)) || fs.readFileSync(path.join(hooks, n), "utf8") !== data);
  if (stale.length) console.error(`stale: ${stale.map(([n]) => n).join(", ")}`);
  process.exit(stale.length ? 1 : 0);
}
for (const [name, data] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(hooks, name)), { recursive: true });
  fs.writeFileSync(path.join(hooks, name), data, { mode: 0o755 });
}
// A relative core.hooksPath would disappear on branches without that directory.
spawnSync("git", ["config", "--local", "--unset-all", "core.hooksPath"], { cwd: root });
console.log(`installed into ${hooks}`);
