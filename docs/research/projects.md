# Reference projects

Read for study only; no code is copied and none of these projects is affiliated with this
one. Cloned shallowly without running anything; commits are the ones read on 2026-12-01.
Licences were read from the licence files in the clones. "Style" means the text matches a
known licence but was not compared word for word.

## Recompilers

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [N64Recomp/N64Recomp](https://github.com/N64Recomp/N64Recomp) | `598ce20` | MIT | Static MIPS to C, one function at a time, very literal; `jr` becomes a switch when a jump table is recognised; indirect calls go through a run-time lookup | Closest in output style; needs symbols and a separate runtime |
| [N64Recomp/N64ModernRuntime](https://github.com/N64Recomp/N64ModernRuntime) | `e4342ae` | GPL-3.0 | Runtime library for recompiled code | Shows how much work sits outside the recompiler |
| [hedge-dev/XenonRecomp](https://github.com/hedge-dev/XenonRecomp) | `ddd128b` | MIT | Static PowerPC to C++; jump tables found by instruction pattern and passed in as configuration; virtual calls through a function table | States plainly: no exceptions, MMIO unfinished, function boundaries sometimes given by hand |
| [rexglue/rexglue-sdk](https://github.com/rexglue/rexglue-sdk) | `880528c` | BSD-3-Clause style, derived from Xenia | Ahead-of-time PowerPC to C++ plus runtime | Calls itself early development |

## Lifters

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [lifting-bits/remill](https://github.com/lifting-bits/remill) | `66c488c` | Apache-2.0 | x86, AArch64 and SPARC instructions to LLVM bitcode; semantics written in C++; memory access left to intrinsics | Tests each instruction form against the native one; a test may list flags to ignore |
| [aengelke/rellume](https://github.com/aengelke/rellume) | `62a32d4` | LGPL-2.1 | x86-64, RV64 and AArch64 to LLVM IR with a fixed register state | Table-driven per-instruction tests |
| [aengelke/instrew](https://github.com/aengelke/instrew) | `15a32b9` | LGPL-2.1 | Dynamic translator built on Rellume | Client and server split; not static |
| [lifting-bits/mcsema](https://github.com/lifting-bits/mcsema) | `2636805` | AGPL-3.0 | Whole-program lifter on Remill, control flow from a disassembler | Archived; evaluated in [B1] |
| [avast/retdec](https://github.com/avast/retdec) | `9450585` | MIT | LLVM-based decompiler | In limited maintenance mode |
| [revng/revng](https://github.com/revng/revng) | `25cfbd9` | GPL-2.0, parts MIT | QEMU front end to LLVM IR, architecture-independent analyses | Method in [B6] |
| [angr/pypcode](https://github.com/angr/pypcode) | `8a856d4` | BSD-2-Clause, SLEIGH Apache-2.0 | Ghidra SLEIGH from Python | Possible second opinion on semantics |

## Translators

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [ptitSeb/box64](https://github.com/ptitSeb/box64) | `50da984` | MIT | x86-64 user-space emulator, interpreter and dynamic recompiler | Flag and memory-order behaviour are tuning options |
| [FEX-Emu/FEX](https://github.com/FEX-Emu/FEX) | `324f17b` | MIT | x86 on AArch64, JIT | Memory ordering is a first-class concern |
| [qemu/qemu](https://github.com/qemu/qemu) | `fae8865` | GPL-2.0 as a whole | TCG dynamic translation, block chaining, invalidation on self-modifying code | The reference for why dynamic translation handles what static cannot |
| [unicorn-engine/unicorn](https://github.com/unicorn-engine/unicorn) | `7c5db94` | GPL-2.0 | CPU emulator framework derived from QEMU | Possible oracle, weaker than hardware |
| [xenia-project/xenia](https://github.com/xenia-project/xenia) | `95a5c3e` | BSD-3-Clause style | Emulator: JIT plus reimplemented kernel calls | Read for architecture only |

## Compat

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [wine-mirror/wine](https://github.com/wine-mirror/wine) | `23d161d` | LGPL-2.1-or-later | Loader plus a reimplementation of the Windows API; same instruction set, no translation | The clearest example of a compatibility layer |
| [ValveSoftware/Proton](https://github.com/ValveSoftware/Proton) | `e78e123` | BSD-3-Clause style top level, many parts | Wine, DXVK and vkd3d-proton as one distribution | Integration and regression practice |
| [doitsujin/dxvk](https://github.com/doitsujin/dxvk) | `626ca91` | Zlib | Direct3D 8 to 11 on Vulkan | API translation, not CPU translation |
| [HansKristian-Work/vkd3d-proton](https://github.com/HansKristian-Work/vkd3d-proton) | `55a2e43` | LGPL-2.1 | Direct3D 12 on Vulkan | Needs DXGI from elsewhere |

## Graphics

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [HansKristian-Work/dxil-spirv](https://github.com/HansKristian-Work/dxil-spirv) | `93ab44c` | MIT | DXIL to SPIR-V | Shader translation with a regression corpus |
| [microsoft/DirectXShaderCompiler](https://github.com/microsoft/DirectXShaderCompiler) | `8857120` | NCSA | HLSL compiler on LLVM | Produces test shaders |
| [KhronosGroup/SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross) | `13096d4` | Apache-2.0 | SPIR-V to other shading languages | Cross-check for shader experiments |
| [baldurk/renderdoc](https://github.com/baldurk/renderdoc) | `a87d67d` | MIT | Frame capture and inspection | Evidence for graphics experiments |

## Decoders

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [icedland/iced](https://github.com/icedland/iced) | `7245442` | MIT | x86 decoder, encoder, formatter | Used by liftlab |
| [zyantific/zydis](https://github.com/zyantific/zydis) | `4b31c34` | MIT | x86 decoder | Candidate for decoder differential tests |
| [capstone-engine/capstone](https://github.com/capstone-engine/capstone) | `1c22fc0` | BSD-3-Clause, parts LLVM | Multi-architecture disassembler | Candidate for decoder differential tests |

## Analysis

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [NationalSecurityAgency/ghidra](https://github.com/NationalSecurityAgency/ghidra) | `30c3db6` | Apache-2.0 | SRE suite; SLEIGH specifications | Used through REA for cross-checks |
| [llvm/llvm-project](https://github.com/llvm/llvm-project) | `5da3f35` | Apache-2.0 with LLVM exceptions | Compiler infrastructure | Compiles fixtures and lifted code |
| [angr/angr](https://github.com/angr/angr) | `fc41b50` | BSD-2-Clause | Symbolic execution on VEX | Possible future equivalence checks |
| [lief-project/LIEF](https://github.com/lief-project/LIEF) | `69377bc` | Apache-2.0 | Executable formats | Builds unusual object files for tests |

## Matching

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [encounter/objdiff](https://github.com/encounter/objdiff) | `9aeec9c` | MIT or Apache-2.0 | Object diffing | Comparing generated code |
| [encounter/decomp-toolkit](https://github.com/encounter/decomp-toolkit) | `3eb7314` | MIT or Apache-2.0 | PowerPC decompilation toolkit | Workflow reference |
| [isledecomp/reccmp](https://github.com/isledecomp/reccmp) | `1644d88` | AGPL-3.0 | Compares recompiled 32-bit MSVC code | Workflow reference |
| [ethteck/splat](https://github.com/ethteck/splat) | `b35a441` | MIT | Binary splitting | Workflow reference |

## Emulators

| Project | Commit | Licence | What it is | Why it matters here |
|---|---|---|---|---|
| [xemu-project/xemu](https://github.com/xemu-project/xemu) | `bf45c03` | GPL-2.0 as a whole | System emulator on QEMU | Read for architecture only |

