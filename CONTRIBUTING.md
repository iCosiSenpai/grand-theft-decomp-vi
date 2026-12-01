# Contributing

Before anything else: **no game files.** Issues, attachments and pull requests must not
contain or link to commercial game code, assets, dumps, keys, leaked material or ways
around protection. They will be removed.

1. `git config core.hooksPath .githooks`
2. Install Rust (stable), Clang and Node.js 22 or newer. Tests currently target Windows.
3. `cargo test` and `node --test tools/guard/guard.test.mjs`
4. Use Conventional Commits and a GitHub noreply address; the push hook checks it.

Changes to lifting semantics need an oracle check, a fixture that reaches them, and a
planted mutant that the tests kill. Unsupported code must stay a hard error.

Please be respectful and technical. Maintainers may remove content or block accounts
that are not.

**Attribution.** The licence terms are Apache-2.0 and `NOTICE`. As a community
convention, beyond the licence, please also link this repository and mention
@iCosiSenpai when you present or build on it.
