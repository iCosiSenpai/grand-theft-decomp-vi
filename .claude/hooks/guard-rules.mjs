// Pure decision logic for the PreToolUse guard. Best effort: variables, scripts,
// encodings and programs that build paths at run time can evade text inspection. It
// backs up permission rules and judgement; it is not a sandbox. Everything here runs in
// time linear in the input.
import path from "node:path";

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

/** Absolute, dot-free, lower-case form of `p` seen from `cwd`. */
const resolve = (p, cwd) => path.win32.resolve(toWindows(cwd || "c:/"), toWindows(p)).replaceAll("\\", "/");

const within = (p, dir) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);

/** Shell words grouped into simple commands. Quotes and escaped spaces are understood. */
export function parse(command) {
  const segments = [[]];
  let word = null;
  let quote = "";
  const end = () => {
    if (word !== null) segments.at(-1).push(word);
    word = null;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = "";
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= "";
    } else if (ch === "\\" && /\s/.test(command[i + 1] ?? "")) {
      word = (word ?? "") + (command[++i] === "\n" ? "" : command[i]);
    } else if (/[;|&\n()`{}]/.test(ch) && !(ch === "{" && command[i - 1] === "$") && !(ch === "}" && word?.includes("${"))) {
      end();
      if (segments.at(-1).length) segments.push([]);
    } else if (/\s/.test(ch)) end();
    else word = (word ?? "") + ch;
  }
  end();
  return segments.filter((s) => s.length);
}

function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

// Tools whose text is prose, not something that opens a file on this machine.
const PROSE = new Set(
  ("Agent SendMessage AskUserQuestion WebSearch WebFetch Skill ToolSearch ExitPlanMode EnterPlanMode ScheduleWakeup CronCreate " +
    "PushNotification ReportFindings mcp__ccd_turn__update_plan mcp__ccd_session__start_session " +
    "mcp__ccd_session__hand_off_to_session mcp__ccd_session__mark_chapter").split(" "),
);
const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);
const RECURSIVE = /^(?:find|rg|tree|tar|zip|7z|robocopy|xcopy|rsync|fd|du)(?:\.exe)?$/i;
const RECURSIVE_FLAG = /^(?:-[a-z]*r[a-z]*|--recursive|-recurse|\/[se])$/i;

/**
 * What a call can reach: `paths` are opened, `roots` are searched recursively,
 * `text` is scanned for embedded absolute paths.
 */
export function reach({ tool_name: tool, tool_input: input = {}, cwd = "" }) {
  const none = { text: [], paths: [], roots: [] };
  if (PROSE.has(tool)) return none;
  if (FILE_TOOLS.has(tool)) {
    const p = [input.file_path, input.notebook_path, input.path].filter((v) => typeof v === "string");
    return { ...none, paths: p.map((x) => resolve(x, cwd)) };
  }
  if (tool === "Glob" || tool === "Grep") {
    const root = resolve(typeof input.path === "string" ? input.path : ".", cwd);
    const globs = [tool === "Glob" ? input.pattern : input.glob].filter((v) => typeof v === "string");
    return { ...none, paths: globs.map((g) => resolve(g, root)), roots: [root] };
  }
  const text = strings(input);
  const paths = [resolve(".", cwd)];
  const roots = [];
  for (const s of text) {
    paths.push(resolve(s, cwd));
    const bases = [cwd];
    for (const seg of parse(s)) {
      const recursive = RECURSIVE.test(path.win32.basename(seg[0])) || seg.some((w) => RECURSIVE_FLAG.test(w));
      for (const w of seg) {
        // `--file=path`, `>path` and `@path` hide a path behind a prefix.
        for (const part of new Set([w, w.replace(/^[^=]*=/, ""), w.replace(/^[0-9]*[<>@]+/, "")])) {
          for (const b of bases) {
            const r = resolve(part, b);
            paths.push(r);
            if (recursive) roots.push(r);
          }
        }
      }
      if (recursive) bases.forEach((b) => roots.push(resolve(".", b)));
      if (/^(?:cd|pushd|chdir|set-location|push-location|sl)$/i.test(seg[0]) && bases.length < 8) {
        for (const w of seg.slice(1)) bases.push(resolve(w, bases.at(-1)));
      }
    }
  }
  // MCP tools may walk a directory they are given.
  if (tool.startsWith("mcp__")) roots.push(...text.filter((s) => /^(?:[a-z]:|[\\/]|file:)/i.test(s)).map((s) => resolve(s, cwd)));
  return { text, paths, roots };
}

/** True when the call reaches `target`, an absolute path or the start of a file name. */
function touches({ text, paths, roots }, target) {
  if (!path.win32.isAbsolute(target)) {
    const name = target.toLowerCase();
    return paths.some((p) => p.split("/").some((c) => c.startsWith(name)));
  }
  const dir = resolve(target, "");
  if (paths.some((p) => within(p, dir)) || roots.some((r) => within(r, dir) || within(dir, r))) return true;
  // A wildcard below an ancestor of the protected path might match it.
  if (paths.some((p) => /[*?[]/.test(p) && within(dir, p.slice(0, p.search(/[*?[]/)).replace(/[^/]*$/, "").replace(/(?<=[^:])\/$/, "")))) return true;
  // Absolute spellings embedded in scripts: python -c "open('D:/x/y')".
  const tail = dir.slice(2);
  const forms = [dir, `/${dir[0]}${tail}`, `/mnt/${dir[0]}${tail}`];
  return text.some((s) => {
    const t = unescapeUrl(s).toLowerCase().replace(/\\(?=\s)/g, "").replace(/[\\/]+/g, "/");
    return forms.some((f) => {
      for (let i = t.indexOf(f); i >= 0; i = t.indexOf(f, i + 1)) {
        if (!/[a-z0-9_.\-]/.test(t[i + f.length] ?? " ") && !/[a-z0-9_.\-]/.test(t[i - 1] ?? " ")) return true;
      }
      return false;
    });
  });
}

const abbreviates = (arg, option, min) => arg.length >= min && option.startsWith(arg);
const ROOT = /^(?:\/|~|\$home|\$\{home\}|\$env:userprofile|[a-z]:|\/[a-z]|\/mnt\/[a-z]|(?:[a-z]:|\/[a-z]|\/mnt\/[a-z])[\\/]users)[\\/]*\*?$/i;

function gitRule(args) {
  let i = 0;
  for (; i < args.length && args[i].startsWith("-"); i++) {
    if (args[i] === "-c" && /^core\.hookspath\b/i.test(args[i + 1] ?? "")) return ["deny", "changing core.hooksPath disables the quality gate"];
    if (["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"].includes(args[i])) i++;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === "push") {
    const forced = rest.some((a) => /^--(?:for|mi|del)/.test(a) || /^-(?!-)[a-z]*[fd]/.test(a) || /^[+:]./.test(a));
    if (forced) return ["deny", "this push rewrites or deletes shared history"];
  }
  if (["push", "commit", "merge", "rebase", "am", "cherry-pick"].includes(sub) && rest.some((a) => abbreviates(a, "--no-verify", 6))) {
    return ["deny", "--no-verify skips the quality gate"];
  }
  if (sub === "commit" && rest.some((a) => /^-(?!-)[abdehijklopqrsvz]*n/.test(a))) return ["deny", "commit -n skips the quality gate"];
  if (sub === "config") {
    const at = rest.findIndex((a) => /^core\.hookspath$/i.test(a));
    const changes = at >= 0 && (rest.some((a) => /^--(?:unset|remove|rename|replace)/.test(a)) || rest.includes("unset") || (rest[at + 1] ?? ".githooks") !== ".githooks");
    if (changes) return ["deny", "changing core.hooksPath disables the quality gate"];
  }
  if (sub === "reset" && rest.some((a) => abbreviates(a, "--hard", 3))) return ["ask", "git reset --hard discards uncommitted work"];
  if (sub === "clean" && rest.some((a) => /^-(?!-)[a-z]*f/.test(a) || abbreviates(a, "--force", 4))) return ["ask", "git clean deletes untracked files"];
  return null;
}

function commandRule(command) {
  let ask = null;
  for (const seg of parse(command)) {
    for (let i = 0; i < seg.length; i++) {
      const name = path.win32.basename(seg[i]).toLowerCase().replace(/\.exe$/, "");
      const args = seg.slice(i + 1);
      let found = null;
      if (name === "git" && (i === 0 || !seg.slice(0, i).includes("git"))) found = gitRule(args);
      else if (["rm", "remove-item", "ri", "rd", "rmdir", "del"].includes(name)) {
        const recursive = args.some((a) => /^-(?!-)[a-z]*r/i.test(a) || a === "--recursive" || /^\/s$/i.test(a));
        if (recursive && args.some((a) => ROOT.test(a))) found = ["deny", "recursive delete of a root directory"];
      }
      if (found?.[0] === "deny") return found;
      ask ??= found;
    }
    const line = seg.join(" ");
    if (line.includes("guard.local.json") && (line.includes(">") || /^(?:rm|mv|cp|tee|sed|del|set-content|out-file|remove-item|move-item|copy-item)$/i.test(seg[0]))) {
      return ["deny", "the local guard configuration belongs to the owner"];
    }
  }
  return ask;
}

/** @returns {{decision: "allow"|"deny"|"ask", reason?: string}} */
export function decide(call, protectedPaths = []) {
  if (typeof call?.tool_name !== "string" || !call.tool_name) throw new Error("no tool_name");
  const seen = reach(call);
  if (protectedPaths.some((p) => touches(seen, p))) {
    return { decision: "deny", reason: "This call reaches a protected location that this project must never read, run or copy." };
  }
  if (FILE_TOOLS.has(call.tool_name) && call.tool_name !== "Read") {
    if (seen.paths.some((p) => p.endsWith("/guard.local.json"))) return { decision: "deny", reason: "the local guard configuration belongs to the owner" };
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
