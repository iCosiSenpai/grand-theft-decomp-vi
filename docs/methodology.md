# Terms and method

| Term | Here it means | Label |
|---|---|---|
| Decompilation | Recovering higher-level source from machine code, for reading or rebuilding | INFERRED |
| Binary translation | Converting machine code for one environment into code for another | DOCUMENTED [1] |
| Static recompilation | Translating ahead of time, without running the program | DOCUMENTED [1] |
| Dynamic recompilation | Translating at run time, block by block, with a cache | DOCUMENTED [1] |
| Emulation | Reproducing a whole machine's behaviour, by interpretation or recompilation | INFERRED |
| Virtualization | Running same-architecture guests with hardware assistance | INFERRED |
| Native execution | Running the original instructions directly on the host CPU | INFERRED |
| Compatibility layer | Loading a program and reimplementing the APIs it calls (Wine, DXVK) | DOCUMENTED for those projects [2][3] |
| Clean-room reimplementation | A process: one group specifies, a separate group implements | INFERRED |

liftlab is a static recompiler for a subset of x86-64. It is **not** clean-room work,
an emulator or a compatibility layer.

Known limits of static recompilation, as stated by others: no generic solution for jump
tables and no exception support (XenonRecomp [4]); indirect calls need run-time lookup
(N64Recomp [5]); self-modifying code needs invalidation at run time (QEMU [6]).

Labels are defined in `AGENTS.md`. The sources were consulted on 2026-12-01 through
automated fetches, not all of them in full; [1] is a secondary source.

1. https://en.wikipedia.org/wiki/Binary_translation
2. https://github.com/wine-mirror/wine
3. https://github.com/doitsujin/dxvk
4. https://github.com/hedge-dev/XenonRecomp
5. https://github.com/N64Recomp/N64Recomp
6. https://github.com/qemu/qemu/blob/master/docs/devel/tcg.rst
