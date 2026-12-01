// Repository gate used by the git hooks and CI. It always reads git objects, never the
// working tree, so what is checked is what would be published.
//   --staged             every file in the index
//   --all                every file in HEAD
//   --history [tips]     every file version and author reachable (default HEAD)
//   --pre-push           the commits described on stdin by git's pre-push hook
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const MAX_BYTES = 1024 * 1024;
const FORBIDDEN_DIRS = ["plan&research", "forks"]; // at any depth
const GENERATED = ["target/", "build/"];
const FORBIDDEN_EXT = new Set(
  "exe dll sys obj o lib a pdb so dylib xex xvc xsp msixvc pkg pup elf prx sprx rpf iso bin img dmp mdmp rar zip 7z pem pfx key"
    .split(" ").map((e) => `.${e}`),
);
const BINARY_OK = { ".png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ".ico": [0, 0, 1, 0] };
const MAGIC = [
  ["PE/COFF image", [0x4d, 0x5a]], ["x86-64 COFF object", [0x64, 0x86]], ["ELF image", [0x7f, 0x45, 0x4c, 0x46]],
  ["XEX image", [0x58, 0x45, 0x58, 0x32]], ["zip archive", [0x50, 0x4b, 0x03, 0x04]],
];
const SECRETS = [
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/],
  ["AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Google key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/],
  ["personal email address", /(?<![\w.+-])[\w.+-]{1,64}@(?:gmail|googlemail|outlook|hotmail|live|icloud|me|yahoo|proton|protonmail|gmx|libero)\.[a-z]{2,}/i],
];
// A real user profile path. Placeholders such as C:\Users\<name> are fine.
const PLACEHOLDER = String.raw`(?!(?:public|name|user|username|example|runner|runneradmin)(?![\w.-])|[<$%{@])`;
const NAME = String.raw`[^\s\\/"'<>|:*?]+`;
const HOME_PATHS = [
  new RegExp(String.raw`(?:[a-z]:|\/[a-z]|\/mnt\/[a-z])[\\/]{1,4}users[\\/]{1,4}${PLACEHOLDER}${NAME}`, "i"),
  new RegExp(String.raw`(?<![\w.\-])[\\/]home[\\/]{1,4}${PLACEHOLDER}${NAME}`),
  new RegExp(String.raw`(?<![\w.\-\/])\/Users\/${PLACEHOLDER}${NAME}`),
  new RegExp(String.raw`\w[\\]home[\\]{1,4}${PLACEHOLDER}${NAME}`),
];
const decoded = (s) => s.replace(/%(5c|2f|3a|20)/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));

/** @returns {string[]} problems found in one file */
export function checkFile(name, data, privateStrings = [], mode = "100644") {
  const problems = [];
  const lower = name.replaceAll("\\", "/").toLowerCase();
  const ext = path.posix.extname(lower);
  if (mode === "120000") problems.push("is a symbolic link");
  if (mode === "160000") problems.push("is a submodule");
  const components = lower.split("/");
  if (components.some((c) => FORBIDDEN_DIRS.includes(c)) || GENERATED.some((d) => lower.startsWith(d))) problems.push("belongs to a private or generated directory");
  if (components.some((c) => /~\d/.test(c))) problems.push("looks like an 8.3 short name");
  if (FORBIDDEN_EXT.has(ext)) problems.push(`forbidden file type ${ext}`);
  if (/(?:^|\/)(?:guard\.local|settings\.local)\.json$/.test(lower)) problems.push("is local configuration");
  if (data.length > MAX_BYTES) problems.push(`larger than ${MAX_BYTES} bytes`);
  for (const [label, magic] of MAGIC) {
    if (data.length >= magic.length && magic.every((b, i) => data[i] === b)) problems.push(`content is a ${label}`);
  }
  const signature = BINARY_OK[ext];
  if (signature ? !signature.every((b, i) => data[i] === b) : data.includes(0)) problems.push("is binary, UTF-16 or not what its extension says");
  if (data.subarray(0, 40).toString("latin1").startsWith("version https://git-lfs")) problems.push("is a Git LFS pointer");
  if (data.length > MAX_BYTES) return problems; // already refused; do not scan it
  const text = `${name}\n${data.toString("utf8")}\n${data.includes(0) ? data.toString("utf16le") : ""}`;
  for (const [label, re] of SECRETS) if (re.test(text)) problems.push(`contains what looks like a ${label}`);
  const plain = decoded(text);
  if (HOME_PATHS.some((re) => re.test(plain))) problems.push("contains a personal home directory path");
  const folded = text.toLowerCase();
  if (privateStrings.some((s) => folded.includes(s.toLowerCase()))) problems.push("contains a private string");
  return problems;
}

export const isNoReply = (email) => /@users\.noreply\.github\.com$|^noreply@(?:github|anthropic)\.com$/i.test(email);

// --no-replace-objects: look at what a push would send, not at local substitutes.
const git = (args, input) => execFileSync("git", ["--no-replace-objects", ...args], { maxBuffer: 1024 * 1024 * 1024, input });

/** Reads many blobs in one git process. */
function* blobs(entries) {
  if (!entries.length) return;
  const out = git(["cat-file", "--batch"], entries.map((e) => e.sha).join("\n") + "\n");
  let at = 0;
  for (const e of entries) {
    const end = out.indexOf(10, at);
    const header = out.subarray(at, end).toString();
    const size = Number(header.split(" ")[2]);
    if (!Number.isInteger(size)) throw new Error(`cannot read ${e.name}: ${header}`);
    yield [e, out.subarray(end + 1, end + 1 + size)];
    at = end + 1 + size + 1;
  }
}

const parseLines = (buffer, re) => buffer.toString("utf8").split("\0").filter(Boolean).map((l) => {
  const m = re.exec(l);
  if (!m) throw new Error(`unexpected git output: ${l}`);
  return m.groups;
});
const index = () => parseLines(git(["ls-files", "-s", "-z"]), /^(?<mode>\d+) (?<sha>[0-9a-f]+) \d\t(?<name>[\s\S]*)$/);
const tree = (rev) => parseLines(git(["ls-tree", "-r", "-z", rev]), /^(?<mode>\d+) \w+ (?<sha>[0-9a-f]+)\t(?<name>[\s\S]*)$/);

const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g;
/** Problems in the parts of a commit or tag that are not files. */
function metadata(label, text, priv) {
  const problems = checkFile(label, Buffer.from(text), priv).map((p) => `${label}: ${p}`);
  for (const m of text.match(EMAIL) ?? []) if (!isNoReply(m)) problems.push(`${label}: contains an email that is not a noreply address`);
  return problems;
}

/** Author, committer and tagger must be noreply addresses, dotted or not. */
function identities(label, raw) {
  const header = raw.slice(0, raw.indexOf("\n\n"));
  return [...header.matchAll(/^(author|committer|tagger) (.*)$/gm)]
    .filter(([, , who]) => !isNoReply(/<([^>]*)>/.exec(who)?.[1] ?? ""))
    .map(([, role]) => `${label}: ${role} email is not a noreply address`);
}

/** Follows a pushed object through any number of tags to commits, trees or blobs. */
function peel(sha, found, problems, priv, depth = 0) {
  const type = git(["cat-file", "-t", sha]).toString().trim();
  if (type === "commit") found.commits.push(sha);
  else if (type === "tree") found.entries.push(...tree(sha));
  else if (type === "blob") found.entries.push({ mode: "100644", sha, name: "tagged blob" });
  else if (type === "tag" && depth < 16) {
    const raw = git(["cat-file", "tag", sha]).toString();
    const label = `tag ${sha.slice(0, 10)}`;
    problems.push(...metadata(label, raw, priv), ...identities(label, raw));
    peel(/^object ([0-9a-f]+)$/m.exec(raw)[1], found, problems, priv, depth + 1);
  } else throw new Error(`cannot inspect ${type} ${sha}`);
}

/** Every distinct (path, blob) reachable from the tips, plus metadata problems. */
function history(tips, priv) {
  const problems = [];
  const found = { commits: [], entries: [] };
  for (const t of tips) peel(git(["rev-parse", "--verify", t]).toString().trim(), found, problems, priv);
  const entries = new Map(found.entries.map((e) => [`${e.sha} ${e.mode} ${e.name}`, e]));
  const commits = found.commits.length ? git(["rev-list", ...found.commits]).toString().split("\n").filter(Boolean) : [];
  for (const c of commits) {
    // Raw object: author, committer and the whole message, trailers included.
    const raw = git(["cat-file", "commit", c]).toString();
    const label = `commit ${c.slice(0, 10)}`;
    problems.push(...metadata(label, raw, priv), ...identities(label, raw));
    for (const e of tree(c)) entries.set(`${e.sha} ${e.mode} ${e.name}`, e);
  }
  return { problems, entries: [...entries.values()], commits: commits.length };
}

const ZERO = /^0+$/;
/** Whole history of every pushed tip: being on another remote already is no excuse. */
function pushed(stdin, priv) {
  const lines = stdin.split("\n").filter((l) => l.trim()).map((l) => l.trim().split(/\s+/));
  for (const f of lines) if (f.length !== 4 || !/^[0-9a-f]{40,64}$/.test(f[1])) throw new Error("unexpected pre-push input");
  const live = lines.filter((f) => !ZERO.test(f[1]));
  const h = live.length ? history(live.map((f) => f[1]), priv) : { problems: [], entries: [], commits: 0 };
  for (const f of live) for (const p of checkFile(f[2].replace(/^refs\/(?:heads|tags)\//, ""), Buffer.from(""), priv)) h.problems.push(`ref ${f[2]}: ${p}`);
  return h;
}

function main([mode, ...rest]) {
  process.chdir(git(["rev-parse", "--show-toplevel"]).toString().trim());
  // Linked worktrees share the untracked configuration of the main checkout.
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim();
  const local = path.join(path.basename(common) === ".git" ? path.dirname(common) : ".", ".claude/guard.local.json");
  const priv = fs.existsSync(local) ? JSON.parse(fs.readFileSync(local, "utf8")).privateStrings : [];
  if (!Array.isArray(priv) || !priv.every((s) => typeof s === "string" && s)) throw new Error(`${local}: privateStrings must be an array of strings`);
  let entries, failures = [], commits = 0;
  if (mode === "--staged") entries = index();
  else if (mode === "--all") entries = tree("HEAD");
  else if (mode === "--history" || mode === "--pre-push") {
    const h = mode === "--pre-push" ? pushed(fs.readFileSync(0, "utf8"), priv) : history(rest.length ? rest : ["HEAD"], priv);
    ({ entries, commits } = h);
    failures = h.problems;
  } else {
    console.error("usage: check-files.mjs --staged | --all | --history [range] | --pre-push");
    process.exit(64);
  }
  const links = entries.filter((e) => e.mode === "160000");
  for (const e of links) for (const p of checkFile(e.name, Buffer.alloc(0), priv, e.mode)) failures.push(`${e.name}: ${p}`);
  for (const [e, data] of blobs(entries.filter((x) => x.mode !== "160000"))) {
    for (const p of checkFile(e.name, data, priv, e.mode)) failures.push(`${e.name} (${e.sha.slice(0, 8)}): ${p}`);
  }
  console.log(`guard: ${entries.length} file version(s)${commits ? ` in ${commits} commit(s)` : ""} checked`);
  for (const f of failures) console.error(`guard: ${f}`);
  if (failures.length) process.exit(1);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) main(process.argv.slice(2));
