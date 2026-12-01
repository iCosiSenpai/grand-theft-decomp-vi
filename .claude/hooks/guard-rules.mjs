// Pure decision logic for the PreToolUse guard. Best effort: variables, scripts,
// encodings and programs that build paths at run time can evade text inspection. It
// backs up permission rules and judgement; it is not a sandbox. Work is bounded by the
// input size times a small constant.
import path from "node:path";

// ---------------------------------------------------------------- paths

const unescapeUrl = (s) => {
  try {
    return /%[0-9a-f]{2}/i.test(s) ? decodeURIComponent(s) : s;
  } catch {
    return s;
  }
};

/** /d/x, /mnt/d/x, \\host\d$\x, \\?\d:\x, file:///d:/x and D:\x all become d:/x. */
const toWindows = (p) =>
  unescapeUrl(p).replaceAll("\\", "/").toLowerCase()
    .replace(/^file:\/\/\/?/, "")
    .replace(/^\/\/[?.]\//, "")
    .replace(/^\/\/[^/]+\/([a-z])\$(?=\/|$)/, "$1:")
    .replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/, "$1:")
    .replace(/^([a-z]:)$/, "$1/");

/** Absolute, dot-free, lower-case form of `p` seen from `cwd`. Windows ignores trailing dots. */
const resolve = (p, cwd) =>
  path.win32.resolve(toWindows(cwd || "c:/"), toWindows(p)).replaceAll("\\", "/")
    .split("/").map((c) => c.replace(/(?<=[^.])[. ]+$/, "")).join("/");

const hasDrive = (p) => /^[a-z]:/.test(toWindows(p));
/** `/usr/x` or `/regex/`: rooted, but not a drive. In Git Bash it is not a Windows path. */
const posixRooted = (p) => p.startsWith("/") && !p.startsWith("//") && !hasDrive(p);
const parts = (p) => p.split("/").filter(Boolean);

/** Component equality, including 8.3 short names such as PRIVAT~1. */
function same(a, b) {
  const m = /^([^~]{1,6})~\d/.exec(a);
  return a === b || (m !== null && b.replace(/\s/g, "").startsWith(m[1]));
}
const prefixOf = (short, long) => short.length <= long.length && short.every((c, i) => same(c, long[i]));
const within = (p, dir) => {
  const pp = parts(p);
  return parts(dir).every((c, i) => i < pp.length && same(pp[i], c));
};

const globPart = (g) => new RegExp(`^${g.slice(0, 64).replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*+/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
/** Could the glob match the protected directory or something inside it? */
function globReaches(glob, dir) {
  const g = parts(glob);
  const d = parts(dir);
  for (let i = 0; i < d.length; i++) {
    if (g[i] === undefined) return false; // names an ancestor only
    if (g[i] === "**") return true;
    if (!/[*?[]/.test(g[i])) {
      if (!same(g[i], d[i])) return false;
      continue;
    }
    let re;
    try {
      re = globPart(g[i]);
    } catch {
      return true;
    }
    if (!re.test(d[i])) return false;
  }
  return true;
}

// ---------------------------------------------------------------- shell text

/** Simple commands plus here-document bodies. Comments, escapes and continuations are understood. */
function scan(command) {
  const segments = [[]];
  const bodies = [];
  const pending = [];
  let word = null;
  let quote = "";
  const end = () => {
    if (word !== null) segments.at(-1).push(word);
    word = null;
  };
  const cut = () => {
    end();
    if (segments.at(-1).length) segments.push([]);
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1] ?? "";
    if (quote) {
      if (ch === quote) quote = "";
      else if (quote === '"' && (ch === "\\" || ch === "`") && /["\\$`]/.test(next)) word += command[++i];
      else word += ch;
    } else if ((ch === "\\" || ch === "`") && (next === "\n" || (next === "\r" && command[i + 2] === "\n"))) {
      i += next === "\n" ? 1 : 2;
    } else if (ch === "@" && (next === "'" || next === '"') && /^\r?\n/.test(command.slice(i + 2, i + 4))) {
      const close = command.indexOf(`\n${next}@`, i);
      bodies.push(command.slice(i + 2, close < 0 ? undefined : close));
      if (close < 0) break;
      word = (word ?? "") + "_";
      i = close + 2;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= "";
    } else if (ch === "\\" && /[\s'"]/.test(next)) {
      word = (word ?? "") + command[++i];
    } else if (ch === "#" && word === null) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i++;
    } else if (ch === "<" && next === "<" && command[i + 2] !== "<") {
      const m = /^<<-?\s*(["']?)([\w.]+)\1/.exec(command.slice(i, i + 80));
      if (m) {
        pending.push(m[2]);
        i += m[0].length - 1;
      } else word = (word ?? "") + ch;
    } else if (ch === "\n") {
      cut();
      while (pending.length) {
        const mark = pending.shift();
        const lines = [];
        let at = i + 1;
        for (;;) {
          const stop = command.indexOf("\n", at);
          const line = command.slice(at, stop < 0 ? undefined : stop);
          at = stop < 0 ? command.length : stop + 1;
          if (line.trim() === mark || stop < 0) break;
          lines.push(line);
        }
        bodies.push(lines.join("\n"));
        i = at - 1;
      }
    } else if (/[;|&()`{}]/.test(ch) && !(ch === "{" && command[i - 1] === "$") && !(ch === "}" && word?.includes("${"))) cut();
    else if (/\s/.test(ch)) end();
    else word = (word ?? "") + ch;
  }
  end();
  return { segments: segments.filter((s) => s.length), bodies, balanced: !quote };
}

const PREFIX = /^(?:then|do|else|elif|if|while|until|builtin|command|sudo|time|nohup|env|exec|eval|start|!|\.|[a-z_]\w*=.*)$/i;
const SHELL = /^(?:bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|wsl|eval|iex|invoke-expression)$/i;
const exe = (w) => path.win32.basename(w).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "");
const strip = (seg) => {
  let i = 0;
  while (i < seg.length - 1 && PREFIX.test(seg[i])) i++;
  return seg.slice(i);
};

/** Every simple command in the text, including those passed to another shell. */
export function commands(text, depth = 0) {
  const { segments, bodies, balanced } = scan(text);
  const out = segments.map(strip);
  if (depth < 3) {
    let shell = false;
    for (const seg of [...out]) {
      if (!SHELL.test(exe(seg[0]))) continue;
      shell = true;
      for (const w of seg.slice(1)) if (/\s/.test(w)) out.push(...commands(w, depth + 1));
      const at = seg.findIndex((w) => /^(?:-c|-command|\/c|--)$/i.test(w));
      if (at >= 0 && seg.length > at + 1) out.push(strip(seg.slice(at + 1)));
    }
    if (shell) for (const b of bodies) out.push(...commands(b, depth + 1));
    // An odd quote means the reading above cannot be trusted: read each line plainly too.
    if (!balanced) {
      for (const line of text.split(/[\n;|&]+/)) {
        const seg = line.replace(/["'`]/g, "").trim().split(/\s+/).filter(Boolean);
        if (seg.length) out.push(strip(seg));
      }
    }
  }
  return out.filter((s) => s.length);
}

// ---------------------------------------------------------------- what a call reaches

function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

// Tools whose text is prose, not something that opens a file on this machine.
const PROSE = new Set(
  ("Agent SendMessage AskUserQuestion WebSearch WebFetch Skill ToolSearch ExitPlanMode EnterPlanMode ScheduleWakeup CronCreate " +
    "PushNotification ReportFindings TodoWrite TaskCreate TaskUpdate mcp__ccd_turn__update_plan " +
    "mcp__ccd_session__start_session mcp__ccd_session__hand_off_to_session mcp__ccd_session__mark_chapter").split(" "),
);
const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);
const ALWAYS_RECURSIVE = new Set("find rg tree tar zip 7z robocopy xcopy rsync fd du ag ack".split(" "));
const UNIX_RECURSIVE = new Set("grep egrep fgrep ls cp rm mv chmod chown scp diff cat".split(" "));
const PS_RECURSIVE = new Set("get-childitem gci dir ls copy-item cpi copy remove-item ri del rd rmdir select-string sls".split(" "));

function isRecursive(seg) {
  const name = exe(seg[0]);
  const args = seg.slice(1);
  if (ALWAYS_RECURSIVE.has(name)) return true;
  if (name === "git") return args.includes("grep");
  if (UNIX_RECURSIVE.has(name) && args.some((a) => /^-(?!-)[a-z]*r/i.test(a) || a === "--recursive")) return true;
  return PS_RECURSIVE.has(name) && args.some((a) => /^-r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?$/i.test(a) || /^(?:\/[a-z])*\/s/i.test(a));
}

/**
 * `paths` are opened, `roots` are searched recursively, `globs` are expanded, `text` is
 * scanned for embedded absolute paths.
 */
export function reach({ tool_name: tool, tool_input: input = {}, cwd = "" }) {
  const none = { text: [], paths: [], roots: [], globs: [] };
  if (PROSE.has(tool)) return none;
  if (FILE_TOOLS.has(tool)) {
    const p = [input.file_path, input.notebook_path, input.path].filter((v) => typeof v === "string");
    return { ...none, paths: p.map((x) => resolve(x, cwd)) };
  }
  if (tool === "Glob" || tool === "Grep") {
    const root = resolve(typeof input.path === "string" ? input.path : ".", cwd);
    const globs = [tool === "Glob" ? input.pattern : input.glob].filter((v) => typeof v === "string").map((g) => resolve(g, root));
    // A Glob only visits what its pattern can match; Grep walks its root.
    return { ...none, paths: [root, ...globs], roots: tool === "Grep" ? [root] : [], globs };
  }
  const out = { text: strings(input), paths: [resolve(".", cwd)], roots: [], globs: [] };
  for (const s of out.text) {
    const visited = [cwd]; // directories the script may be in
    const bases = [cwd]; // plus absolute words that later words may be joined to
    if (s.length < 4096) out.paths.push(resolve(s, cwd));
    for (const seg of commands(s)) {
      const recursive = isRecursive(seg);
      for (const w of seg) {
        // `--file=path`, `>path`, `@path` and lists hide a path behind other characters.
        const forms = new Set([w, w.replace(/^[^=]*=/, ""), w.replace(/^[0-9]*[<>@]+/, ""), ...w.split(",")]);
        for (const f of forms) {
          if (!f) continue;
          for (const b of bases) {
            const r = resolve(f, b);
            out.paths.push(r);
            if (posixRooted(f)) continue;
            if (/[*?[]/.test(f)) out.globs.push(r);
            else if (recursive && visited.includes(b)) out.roots.push(r);
          }
          if (hasDrive(f) && bases.length < 10 && !bases.includes(f)) bases.push(f);
        }
      }
      if (recursive) visited.forEach((b) => out.roots.push(resolve(".", b)));
      if (/^(?:cd|pushd|chdir|set-location|push-location|sl)$/i.test(seg[0]) && visited.length < 8) {
        for (const w of seg.slice(1)) {
          if (w.startsWith("-") || posixRooted(w)) continue;
          const d = resolve(w, visited.at(-1));
          visited.push(d);
          bases.push(d);
        }
      }
    }
  }
  // MCP tools may walk a directory they are given.
  if (tool.startsWith("mcp__")) out.roots.push(...out.text.filter(hasDrive).map((s) => resolve(s, cwd)));
  return out;
}

/** True when the call reaches `target`, an absolute path or the start of a file name. */
function touches({ text, paths, roots, globs }, target) {
  if (!path.win32.isAbsolute(target)) {
    const name = target.toLowerCase();
    return paths.some((p) => parts(p).some((c) => c.startsWith(name)));
  }
  const dir = resolve(target, "");
  if (paths.some((p) => within(p, dir))) return true;
  if (roots.some((r) => within(r, dir) || prefixOf(parts(r), parts(dir)))) return true;
  if (globs.some((g) => globReaches(g, dir))) return true;
  // Absolute spellings embedded in scripts: python -c "open('D:/x/y')".
  const tail = dir.slice(2);
  const forms = [dir, `/${dir[0]}${tail}`, `/mnt/${dir[0]}${tail}`];
  return text.some((s) => {
    const t = unescapeUrl(s).toLowerCase().replace(/\\(?=\s)/g, "").replace(/[\\/]+/g, "/");
    return forms.some((f) => {
      for (let i = t.indexOf(f); i >= 0; i = t.indexOf(f, i + 1)) {
        if (!/[a-z0-9_\-]/.test(t[i + f.length] ?? " ") && !/[a-z0-9_.\-]/.test(t[i - 1] ?? " ")) return true;
      }
      return false;
    });
  });
}

// ---------------------------------------------------------------- commands

const abbreviates = (arg, option, min) => arg.length >= min && option.startsWith(arg);
const ROOT = /^(?:\/|~|\$home|\$\{home\}|\$env:userprofile|[a-z]:|\/[a-z]|\/mnt\/[a-z]|(?:[a-z]:|\/[a-z]|\/mnt\/[a-z])[\\/]users)[\\/]*\*?$/i;
const HOOKS = "the git hooks are the quality gate; run tools/guard/install-hooks.mjs to change them";

function gitRule(args) {
  let i = 0;
  for (; i < args.length && args[i].startsWith("-"); i++) {
    if (args[i] === "-c" && /^core\.hookspath\b/i.test(args[i + 1] ?? "")) return ["deny", HOOKS];
    if (["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"].includes(args[i])) i++;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === "push" && rest.some((a) => /^--(?:for|mi|del|pru)/.test(a) || /^-(?!-)[a-z]*[fd]/.test(a) || /^[+:]./.test(a))) {
    return ["deny", "this push rewrites or deletes shared history"];
  }
  if (["push", "commit", "merge", "rebase", "am", "cherry-pick"].includes(sub) && rest.some((a) => abbreviates(a, "--no-verify", 6))) {
    return ["deny", "--no-verify skips the quality gate"];
  }
  if (sub === "commit" && rest.some((a) => /^-(?!-)[abdehijklopqrsvz]*n/.test(a))) return ["deny", "commit -n skips the quality gate"];
  if (sub === "config") {
    const at = rest.findIndex((a) => /^core\.hookspath$/i.test(a));
    const changes = at >= 0 && (rest.some((a) => /^--(?:unset|remove|rename|replace)/.test(a)) || rest.includes("unset") || rest.includes("set") || rest[at + 1] !== undefined);
    if (changes) return ["deny", HOOKS];
  }
  if (sub === "reset" && rest.some((a) => abbreviates(a, "--hard", 3))) return ["ask", "git reset --hard discards uncommitted work"];
  if (sub === "clean" && rest.some((a) => /^-(?!-)[a-z]*f/.test(a) || abbreviates(a, "--force", 4))) return ["ask", "git clean deletes untracked files"];
  return null;
}

const WRAPPERS = new Set("xargs timeout nice watch parallel start-process find".split(" "));
const WRITERS = new Set("rm mv cp tee sed del set-content out-file add-content remove-item move-item copy-item".split(" "));
const isLocalConfig = (w) => /(?:^|[\\/])guard\.local\.json$/i.test(w);

function commandRule(command) {
  let ask = null;
  for (const seg of commands(command)) {
    const name = exe(seg[0]);
    const git = name === "git" ? 0 : WRAPPERS.has(name) ? seg.findIndex((w) => exe(w) === "git") : -1;
    let found = git >= 0 ? gitRule(seg.slice(git + 1)) : null;
    const del = seg.findIndex((w) => ["rm", "remove-item", "ri", "rd", "rmdir", "del"].includes(exe(w)));
    if (!found && (del === 0 || (del > 0 && WRAPPERS.has(name))) && isRecursive(seg.slice(del)) && seg.slice(del + 1).some((a) => ROOT.test(a))) {
      found = ["deny", "recursive delete of a root directory"];
    }
    const redirected = seg.some((w, i) => /^[0-9]*>{1,2}$/.test(w) ? isLocalConfig(seg[i + 1] ?? "") : /^[0-9]*>/.test(w) && isLocalConfig(w.replace(/^[0-9]*>+/, "")));
    if (redirected || (WRITERS.has(name) && seg.some(isLocalConfig))) found = ["deny", "the local guard configuration belongs to the owner"];
    if (found?.[0] === "deny") return found;
    ask ??= found;
  }
  return ask;
}

// ---------------------------------------------------------------- decision

/** @returns {{decision: "allow"|"deny"|"ask", reason?: string}} */
export function decide(call, protectedPaths = []) {
  if (typeof call?.tool_name !== "string" || !call.tool_name) throw new Error("no tool_name");
  const seen = reach(call);
  for (const k of Object.keys(seen)) seen[k] = [...new Set(seen[k])];
  if (protectedPaths.some((p) => touches(seen, p))) {
    return { decision: "deny", reason: "This call reaches a protected location that this project must never read, run or copy." };
  }
  if (FILE_TOOLS.has(call.tool_name) && call.tool_name !== "Read") {
    if (seen.paths.some(isLocalConfig)) return { decision: "deny", reason: "the local guard configuration belongs to the owner" };
    if (seen.paths.some((p) => /\/\.claude\/(?:hooks\/|settings[^/]*\.json$)|\/\.githooks\//.test(p))) return { decision: "ask", reason: "this edits a guard" };
  }
  const command = call.tool_input?.command;
  const rule = typeof command === "string" ? commandRule(command) : null;
  return rule ? { decision: rule[0], reason: rule[1] } : { decision: "allow" };
}

/** @returns {string[]} the configured paths; throws when the file is present but unusable */
export function readConfig(json) {
  const list = JSON.parse(json)?.protectedPaths;
  if (!Array.isArray(list) || !list.length || !list.every((p) => typeof p === "string" && p.trim().length >= 4)) {
    throw new Error("guard.local.json needs a non-empty protectedPaths array of strings");
  }
  return list;
}

/** The main checkout: linked worktrees share its untracked configuration. */
export function mainCheckout(root, fs) {
  const dotGit = path.join(root, ".git");
  if (!fs.existsSync(dotGit) || fs.statSync(dotGit).isDirectory()) return root;
  const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, "utf8"));
  const common = m && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(path.resolve(root, m[1].trim()));
  return common ? common[1] : root;
}
