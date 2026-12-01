import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { decide, readConfig } from "../../.claude/hooks/guard-rules.mjs";
import { checkFile, isNoReply, MAX_BYTES } from "./check-files.mjs";

const P = ["D:\\Vault\\Private Game"];
const bash = (command, cwd = "/d/work") => ({ tool_name: "Bash", tool_input: { command }, cwd });
const ps = (command, cwd = "D:\\work") => ({ tool_name: "PowerShell", tool_input: { command }, cwd });
const tool = (tool_name, tool_input, cwd = "D:\\work") => ({ tool_name, tool_input, cwd });
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));

test("protected paths are denied however they are spelled", () => {
  for (const call of [
    bash('cat "/d/Vault/Private Game/x.bin"'),
    bash("cat /d/Vault/Private\\ Game/x.bin"),
    bash("ls 'D:/vault/private game'"),
    bash("cat /mnt/d/Vault/Private\\ Game/a"),
    bash("cat /cygdrive/d/Vault/Private\\ Game/a"),
    bash("ls", "D:\\Vault\\Private Game\\sub"),
    bash("ls", "/d/Vault/Private Game"),
    bash("cat 'Private Game/x'", "D:/Vault"),
    bash("cat ../Vault/Private\\ Game/x", "/d/work"),
    bash('cat "D:/Vault/z/../Private Game/a"'),
    ps("Get-Content -LiteralPath 'D:\\Vault\\Private Game\\a'"),
    ps("Get-Content '.\\Private Game\\a'", "D:\\Vault"),
    tool("Read", { file_path: "D:\\Vault\\Private Game\\a.txt" }),
    tool("Read", { file_path: "a.txt" }, "D:\\Vault\\Private Game"),
    tool("Read", { file_path: "D:/Vault/z/../Private Game/a" }),
    tool("Edit", { file_path: "Private Game/a" }, "D:/Vault"),
    tool("Grep", { pattern: "x", path: "d:/VAULT/private game" }),
    tool("Grep", { pattern: "x", path: "." }, "D:\\Vault\\Private Game"),
    tool("Grep", { pattern: "x", path: "D:/Vault" }),
    tool("Grep", { pattern: "x", path: "D:\\" }),
    tool("Grep", { pattern: "x" }, "D:\\Vault"),
    tool("Glob", { pattern: "*" }, "D:\\Vault\\Private Game"),
    tool("Glob", { pattern: "Private Game/**" }, "D:\\Vault"),
    tool("Glob", { pattern: "D:/Vault/Private Game/*" }),
    tool("Glob", { pattern: "../Vault/**" }),
    tool("Glob", { pattern: "D:/Vault/**/*.bin" }),
    tool("Glob", { pattern: "D:/Vault/Priv*/x" }),
    bash("cd /d/Vault && cat 'Private Game/x'"),
    bash("cd /d; cd Vault; cat 'Private Game/x'"),
    bash("cat /d/Vault/Priv*/x"),
    bash("grep -r x /d/Vault"),
    bash("ls -R /d/Vault"),
    bash("cp -r /d/Vault /e/copy"),
    bash("find /d -name '*.bin'"),
    bash("cat <'/d/Vault/Private Game/x'"),
    bash("tool --file='/d/Vault/Private Game/x'"),
    bash("python -c \"print(open('D:/Vault/Private Game/x').read())\""),
    ps("Get-ChildItem -Recurse D:\\Vault"),
    tool("Read", { file_path: "\\\\localhost\\d$\\Vault\\Private Game\\a" }),
    tool("Read", { file_path: "\\\\?\\D:\\Vault\\Private Game\\a" }),
    tool("mcp__fs__read", { url: "file:///D:/Vault/Private%20Game/x" }),
    tool("mcp__fs__list", { root: "D:\\Vault" }),
    tool("mcp__ccd_host__reveal_path", { path: "D:\\Vault\\Private Game" }),
    tool("Monitor", { command: "cat '/d/Vault/Private Game/log'" }),
    tool("SomeFutureTool", { where: { file: "D:/Vault/Private Game/x" } }),
    tool("mcp__rea__open_binary", { path: "D:\\Vault\\Private Game\\a.exe" }),
    tool("mcp__x__y", { nested: [{ p: "d:/vault/private game/z" }] }),
  ]) assert.equal(decide(call, P).decision, "deny", JSON.stringify(call));
});

test("unrelated paths and document bodies are allowed", () => {
  for (const call of [
    bash("cargo test"),
    bash("ls /d/Vault/Other"),
    tool("Read", { file_path: "D:\\work\\a.rs" }),
    tool("Grep", { pattern: "Private Game", path: "D:\\work" }),
    tool("Glob", { pattern: "**/*.rs" }),
    tool("Grep", { pattern: "x", path: "D:\\Va" }),
    tool("Grep", { pattern: "x", path: "D:\\Vaulted" }),
    tool("Read", { file_path: "D:\\Vault\\Private Games List.md" }),
    tool("Read", { file_path: "D:\\work\\Vault\\private game\\x" }),
    bash("cat /d/Vault/notes.txt"),
    bash("grep -r x ."),
    tool("Write", { file_path: "D:\\work\\notes.md", content: "never open D:\\Vault\\Private Game" }),
    tool("Agent", { prompt: "do not touch D:\\Vault\\Private Game" }),
    tool("mcp__ccd_turn__update_plan", { items: [{ content: "avoid D:\\Vault\\Private Game" }] }),
  ]) assert.equal(decide(call, P).decision, "allow", JSON.stringify(call));
});

test("name-only entries match the start of a path component", () => {
  const names = ["secret_build"];
  assert.equal(decide(bash("cat /x/secret_build_v2.bin"), names).decision, "deny");
  assert.equal(decide(tool("Read", { file_path: "E:/a/Secret_Build/b" }), names).decision, "deny");
  assert.equal(decide(tool("Read", { file_path: "E:/a/not_secret_build" }), names).decision, "allow");
  assert.equal(decide(bash('git commit -m "add games list"'), ["D:\\Games"]).decision, "allow");
});

test("long inputs stay fast", () => {
  const start = performance.now();
  for (const unit of ["git commit ", "rm -r ", "a'b\"c ", "../", "* ", "D:/Vault/", "\\ "]) decide(bash(unit.repeat(5000)), P);
  assert.ok(performance.now() - start < 10000, `took ${performance.now() - start} ms`);
});

test("destructive commands", () => {
  const expectations = {
    deny: ["git push --force", "git push -f origin main", "git push origin +main", "git push --force-with-lease", "git -C x push --force",
      "git push --mirror", "git commit --no-verify -m x", "git commit -n -m x", "git commit -anm x", "git -c core.hooksPath=/dev/null commit",
      "git config core.hooksPath /dev/null", "rm -rf /", "rm -rf /*", "rm -rf ~", "rm -rf ~/", "rm -fr C:\\", "rm -rf /c/Users",
      "rm -r -f $HOME", "rm -rf ${HOME}", "rm --recursive --force /", "git commit --no-verif -m x", "git push --forc",
      "git push origin '+main'", "git push origin :main", "git push --delete origin main", "git config --unset core.hooksPath",
      "git config core.hooksPath .githooks/../x", "echo {} > .claude/guard.local.json", "rm .claude/guard.local.json", "cd x && git push -f"],
    ask: ["git reset --hard HEAD~1", "git clean -fdx"],
    allow: ["git push origin main", "git push -u origin feature-f", "rm -rf build", "rm -rf ./target/tmp", "rm -rf /c/work/x/build",
      "git reset HEAD a", "git commit -m 'no verify'", "git commit -m 'explain --no-verify and rm -rf /'", "git push origin fix/force-field",
      "git config core.hooksPath .githooks", "git config core.hooksPath", "git commit --amend -m x", "git log --grep commit -n 5",
      "grep -rn guard.local.json tools", "git commit -F - < guard.local.json.md", "git commit -m main", "git push --follow-tags"],
  };
  for (const [want, list] of Object.entries(expectations)) for (const c of list) assert.equal(decide(bash(c)).decision, want, c);
  assert.equal(decide(ps("Remove-Item -Recurse -Force C:\\")).decision, "deny");
  assert.equal(decide(ps("Remove-Item -Recurse -Force .\\build")).decision, "allow");
  assert.equal(decide(tool("Write", { file_path: "D:\\work\\.claude\\guard.local.json" })).decision, "deny");
  assert.equal(decide(tool("Edit", { file_path: "D:\\work\\.claude\\hooks\\guard-rules.mjs" })).decision, "ask");
  assert.equal(decide(tool("Edit", { file_path: "D:\\work\\.githooks\\pre-push" })).decision, "ask");
});

test("configuration is validated", () => {
  assert.deepEqual(readConfig('{"protectedPaths":["D:\\\\Vault"]}'), ["D:\\Vault"]);
  for (const bad of ["{}", "[]", '"x"', "null", '{"protectedPath":["D:\\\\Vault"]}', '{"protectedPaths":[]}', '{"protectedPaths":[""]}', '{"protectedPaths":"D:"}', "{broken"]) {
    assert.throws(() => readConfig(bad), undefined, bad);
  }
});

test("the hook process speaks the PreToolUse protocol and fails closed", () => {
  const dir = tmp("guard-");
  fs.mkdirSync(path.join(dir, ".claude/hooks"), { recursive: true });
  const source = path.resolve(import.meta.dirname, "../../.claude/hooks");
  for (const f of ["guard.mjs", "guard-rules.mjs"]) fs.copyFileSync(path.join(source, f), path.join(dir, ".claude/hooks", f));
  const config = path.join(dir, ".claude/guard.local.json");
  fs.writeFileSync(config, JSON.stringify({ protectedPaths: P }));
  const run = (stdin) => spawnSync(process.execPath, [path.join(dir, ".claude/hooks/guard.mjs")], { input: stdin, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8" });
  const ok = JSON.stringify(bash("cargo test"));
  const denied = run(JSON.stringify(bash("cat '/d/Vault/Private Game/a'")));
  assert.equal(denied.status, 0);
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.ok(!denied.stdout.includes("Vault"), "the reason must not reveal the path");
  const allowed = run(ok);
  assert.deepEqual([allowed.status, allowed.stdout], [0, ""]);
  for (const bad of ["not json", "", "{}", '{"tool_name":""}', "null"]) assert.equal(run(bad).status, 2, bad);
  for (const bad of ["{broken", "{}", "[]", '{"protectedPath":["x"]}']) {
    fs.writeFileSync(config, bad);
    assert.equal(run(ok).status, 2, bad);
  }
  fs.rmSync(config);
  assert.equal(run(ok).status, 0, "clones have no local configuration");
  fs.writeFileSync(path.join(dir, ".claude/hooks/guard-rules.mjs"), "export const = broken");
  assert.equal(run(ok).status, 2, "a broken rules file must block");
  fs.rmSync(dir, { recursive: true });
});

test("session hook answers SessionStart and writes a PreCompact checkpoint", () => {
  const dir = tmp("session-");
  const hook = path.resolve(import.meta.dirname, "../../.claude/hooks/session.mjs");
  const run = (o) => spawnSync(process.execPath, [hook], { input: JSON.stringify(o), env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8" });
  const start = run({ hook_event_name: "SessionStart", source: "compact" });
  assert.equal(start.status, 0);
  assert.match(JSON.parse(start.stdout).hookSpecificOutput.additionalContext, /compacted/);
  assert.equal(run({ hook_event_name: "PreCompact", trigger: "manual" }).status, 0);
  assert.equal(fs.readdirSync(path.join(dir, "plan&research/23-context-checkpoints")).length, 1);
  fs.rmSync(dir, { recursive: true });
});

const token = "ghp_" + "a".repeat(36);
const home = (s) => Buffer.from(s.replace("@", "Users"));

test("file gate", () => {
  const b = (s) => Buffer.from(s);
  assert.deepEqual(checkFile("src/lib.rs", b("fn main() {}")), []);
  assert.deepEqual(checkFile("docs/a.md", b("C:\\Users\\<name>\\x, C:\\Users\\Public\\x, C:\\Users\\user\\x, /home/runner/x")), []);
  assert.deepEqual(checkFile("api.md", b("GET /users/list and mail x@example.com or 1+x@users.noreply.github.com")), []);
  assert.deepEqual(checkFile("a.png", Buffer.from([0x89, 0x50, 0, 1])), []);
  for (const [name, data] of [
    ["plan&research/x.md", b("x")], ["forks/a/b.c", b("x")], ["a.exe", b("x")], ["tool", Buffer.from([0x4d, 0x5a, 0x90])],
    ["x", Buffer.from([0x7f, 0x45, 0x4c, 0x46])], ["x.txt", Buffer.from([0x64, 0x86, 1, 2])], ["big.txt", Buffer.alloc(MAX_BYTES + 1, 97)],
    ["a.txt", b(token)], ["a.txt", b("sk-ant-" + "a".repeat(24))], ["k", b("-----BEGIN RSA " + "PRIVATE KEY-----")],
    ["a.txt", Buffer.from(token, "utf16le")], [".claude/guard.local.json", b("{}")], [".claude/settings.local.json", b("{}")],
    ["a.md", home("see C:\\@\\somebody\\file")], ["a.md", home("see /c/@/somebody/file")], ["a.md", home("see /@/somebody/file")],
    ["a.md", b("see /home/" + "somebody/file")], ["k", b("-----BEGIN PGP " + "PRIVATE KEY BLOCK-----")], ["a.md", b("mail someone" + "@gmail.com")],
    ["a.json", home("C:\\\\\\\\@\\\\\\\\somebody")], ["a.md", b("wsl\\home\\" + "somebody\\x")], ["a.md", home("C:/@/søren/x")], ["a.md", home("C:%5C@%5Csomebody")], ["a.md", home("C:\\@\\user.smith\\x")], ["a.md", home("C:\\@\\alice-real\\x")],
  ]) assert.notEqual(checkFile(name, data).length, 0, name);
  assert.notEqual(checkFile("a.md", b("Hello SeCret-Thing"), ["secret-thing"]).length, 0);
  assert.notEqual(checkFile("secret-thing.md", b("x"), ["secret-thing"]).length, 0);
  assert.notEqual(checkFile("link", b("target"), [], "120000").length, 0);
  assert.ok(isNoReply("1+x@users.noreply.github.com"));
  assert.ok(!isNoReply("someone@" + "gmail.com"));
  assert.ok(!isNoReply("x@users.noreply.github.com.evil.example"));
});

test("scanning a large hostile file stays fast", () => {
  const start = performance.now();
  for (const unit of ["a", "a.", "/home/", "@", "C:\\", "ghp_"]) checkFile("x.txt", Buffer.from(unit.repeat(Math.floor(MAX_BYTES / unit.length))));
  assert.ok(performance.now() - start < 10000, `took ${performance.now() - start} ms`);
});

test("the gate checks git objects: history, index and the pushed range", () => {
  const dir = tmp("gate-");
  const gate = path.resolve(import.meta.dirname, "check-files.mjs");
  const noreply = "1+x@users.noreply.github.com";
  const git = (...a) => execFileSync("git", ["-c", "core.hooksPath=", "-c", "user.name=x", "-c", `user.email=${noreply}`, ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const check = (args, input = "") => spawnSync(process.execPath, [gate, ...args], { cwd: dir, input, encoding: "utf8" });
  const commit = (name, text, msg = "x") => { fs.writeFileSync(path.join(dir, name), text); git("add", "-A"); git("commit", "-q", "-m", msg); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  const first = commit("a.txt", "clean");
  assert.equal(check(["--all"]).status, 0);
  assert.equal(check(["--history"]).status, 0);

  // A secret that was committed and then removed is still published by a push.
  commit("a.txt", token);
  const tip = commit("a.txt", "clean again");
  assert.equal(check(["--all"]).status, 0);
  assert.equal(check(["--history"]).status, 1);
  const line = `refs/heads/main ${tip} refs/heads/main ${"0".repeat(40)}\n`;
  assert.equal(check(["--pre-push"], line).status, 1);
  assert.equal(check(["--pre-push"], `refs/heads/ok ${first} refs/heads/ok ${"0".repeat(40)}\n`).status, 0);
  assert.equal(check(["--pre-push"], `(delete) ${"0".repeat(40)} refs/heads/x ${tip}\n`).status, 0);

  // The index and HEAD are read, not the working tree.
  git("reset", "-q", "--hard", first);
  fs.writeFileSync(path.join(dir, "b.txt"), token);
  git("add", "b.txt");
  fs.writeFileSync(path.join(dir, "b.txt"), "looks clean");
  assert.equal(check(["--staged"]).status, 1);
  git("reset", "-q", "--hard", first);

  // Author and message of every pushed commit, on any branch.
  git("switch", "-q", "-c", "other");
  fs.writeFileSync(path.join(dir, "c.txt"), "c");
  git("add", "-A");
  git("-c", "user.email=someone@" + "gmail.com", "commit", "-q", "-m", "x");
  const bad = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  assert.equal(check(["--pre-push"], `refs/heads/other ${bad} refs/heads/other ${"0".repeat(40)}\n`).status, 1);
  commit("d.txt", "d", `oops ${token}`);
  assert.equal(check(["--history"]).status, 1);

  // Already published elsewhere is no excuse, and tags and trailers are published too.
  const push = (sha) => check(["--pre-push"], `refs/x ${sha} refs/x ${"0".repeat(40)}\n`).status;
  git("reset", "-q", "--hard", first);
  const bare = tmp("bare-");
  execFileSync("git", ["init", "-q", "--bare", bare]);
  const leaked = commit("e.txt", token);
  git("push", "-q", bare, "HEAD:refs/heads/x");
  git("update-ref", "refs/remotes/backup/x", leaked);
  assert.equal(push(leaked), 1);
  git("reset", "-q", "--hard", first);
  assert.equal(push(first), 0);
  git("tag", "-a", "good", "-m", "fine");
  assert.equal(push(git("rev-parse", "good")), 0);
  git("tag", "-a", "bad", "-m", `x ${token}`);
  assert.equal(push(git("rev-parse", "bad")), 1);
  execFileSync("git", ["-c", "user.name=x", "-c", "user.email=someone@" + "gmail.com", "tag", "-a", "bad2", "-m", "x"], { cwd: dir });
  assert.equal(push(git("rev-parse", "bad2")), 1);
  const trailer = commit("f.txt", "f", "x\n\nCo-Authored-By: X <someone@" + "gmail.com>");
  assert.equal(push(trailer), 1);
  git("reset", "-q", "--hard", first);
  const dirty = commit("g.txt", token);
  const cleanBlob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, input: "clean", encoding: "utf8" }).trim();
  git("replace", git("rev-parse", "HEAD:g.txt"), cleanBlob);
  assert.equal(push(dirty), 1);
  assert.notEqual(check(["--pre-push"], "garbage\n").status, 0);
  fs.rmSync(bare, { recursive: true, force: true });

  // Symbolic links, including a type change of an existing file.
  git("reset", "-q", "--hard", first);
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: dir, input: "target", encoding: "utf8" }).trim();
  git("update-index", "--add", "--cacheinfo", `120000,${blob},a.txt`);
  assert.equal(check(["--staged"]).status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
