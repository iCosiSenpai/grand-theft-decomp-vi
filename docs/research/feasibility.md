# Feasibility

Scope: original programs written for this project (ADR-0001). Nothing here is a statement
about any commercial software or console.

| Component | Judgement | Basis |
|---|---|---|
| Integer x86-64 subset to C, validated | Feasible; done in part | EXP-001 |
| Object files from other compilers and ELF, executed | Feasible | Parser exists; needs EXP-003 |
| Jump tables with a proven bound | Likely feasible for compiler output | B7; hypothesis H-001, needs EXP-002 |
| Scalar SSE2 | Feasible with care for NaN, rounding and MXCSR | B1 and B4 exclude parts of it; needs EXP-004 |
| Indirect calls | Feasible only with a run-time table and a defined miss | N64Recomp, XenonRecomp, B5 |
| Vector code (AVX and later) | Open | No evidence yet |
| Exceptions and unwinding | Open, expensive | XenonRecomp leaves them out |
| Threads and memory ordering | Open; same-architecture only at first | Box64 and FEX documentation |
| Whole linked programs without symbols | Not planned | B5, B6: boundary recovery is imperfect |
| Self-modifying or generated code | Not feasible statically | QEMU documentation, B5 |
| A minimal loader and API layer for our own test programs | Feasible | Wine's structure; needs its own ADR |
| Shader translation on our own shaders | Feasible to study with existing compilers as references | dxil-spirv, DXC, SPIRV-Cross |
| Faster than native | Not expected | Eager flags; needs EXP-005 to quantify |

Limits that no amount of work here removes: results cover the inputs tested, on the CPUs
tested, for code that is not refused.
