<p align="center">
  <img src="assets/brand/banner.svg" alt="Grand Theft Decomp VI" width="100%">
</p>

<p align="center">
  <a href="https://github.com/iCosiSenpai/grand-theft-decomp-vi/actions/workflows/ci.yml"><img src="https://github.com/iCosiSenpai/grand-theft-decomp-vi/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-37c9d9" alt="Apache-2.0"></a>
</p>

A research laboratory for **static recompilation, binary analysis and compatibility
engineering**, founded by [@iCosiSenpai](https://github.com/iCosiSenpai).

> **Unofficial, and not a game.** This project is not affiliated with or endorsed by
> Rockstar Games, Take-Two Interactive or any console manufacturer. It contains no code,
> assets or data from any commercial game, does not decompile or run one, and does not
> accept such material. Experiments use original programs written for this repository.

## What exists today

**liftlab** translates a subset of 64-bit x86 object code into C, and refuses the rest
with a reason. It is small on purpose: the interesting part is how it is checked.

```mermaid
flowchart LR
  A[Original C fixtures] -->|clang, 4 opt levels| B[Object file]
  B -->|liftlab| C[Lifted C]
  B --> D[Native code]
  C --> E[Lifted code]
  D --> F{Same results,<br>memory and saved registers?}
  E --> F
  G[lift_rt.h semantics] --> C
  G --> H{Same as the CPU,<br>flags included?}
  I[Planted bugs] -. must be caught .-> F
  I -. must be caught .-> H
```

| Check | What it does |
|---|---|
| Hardware oracle | Compares arithmetic, shift, multiply, divide and register helpers with the host CPU, results and flags |
| Differential driver | Runs each fixture natively and lifted on the same inputs; every lifted basic block must execute |
| Refusal tests | Unsupported instructions, relocations, symbols and files must be rejected for the right reason |
| Mutation test | Plants semantic bugs; a survivor fails the build. It shows those bugs are caught, not that none exist |

Results, tool versions and limitations: [EXP-001](experiments/exp-001-x86-64-lift/README.md).

### Not supported

SIMD and floating point, indirect calls and jumps, jump tables, atomics, exceptions,
self-modifying code, stripped binaries, multithreading. liftlab is not an emulator, a
compatibility layer or a general decompiler, and speed has not been a goal.

## Build

Windows, Rust stable, Clang, Node.js 22+:

```
git config core.hooksPath .githooks
cargo test
cargo run -- lift path/to/your.obj function_name
```

## Documents

[Methodology and terms](docs/methodology.md) · [Decisions](docs/adr) ·
[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) ·
[Credits](CREDITS.md) · [Changelog](CHANGELOG.md)

## Licence and attribution

Apache-2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). As a community convention beyond
the licence, please link this repository and mention @iCosiSenpai when you build on it or
present it.
