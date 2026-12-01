# Comparison of approaches

How the surveyed projects deal with the hard parts. Claims come from the README and
documentation in the commits listed in [projects.md](projects.md), or from the papers in
[papers.md](papers.md); anything else is marked INFERRED.

| Problem | Static recompilers | Dynamic translators | Compatibility layers | liftlab today |
|---|---|---|---|---|
| Finding code | From symbols or given by hand (N64Recomp, XenonRecomp) | Found when executed (QEMU) | Not needed: the CPU runs it | Function symbols, recursive traversal |
| Jump tables | Pattern matching, then a real switch | Resolved at run time | Not needed | Refused |
| Indirect calls | Run-time function lookup | Run-time lookup and chaining | Not needed | Refused |
| Self-modifying code | No answer in the READMEs read | Page protection and invalidation (QEMU) | Not needed | Refused by scope |
| Exceptions, unwinding | Unsupported in XenonRecomp | Handled by the translator (INFERRED) | Reimplemented API | Out of scope |
| Flags | Not applicable to MIPS; condition registers on PowerPC | Lazy (QEMU), tunable (Box64) | Not needed | Eager, undefined flags trap |
| Memory ordering | Not discussed in the READMEs read | Explicit option (Box64, FEX) | Native | Single thread only |
| System calls and libraries | Separate runtime per platform | Reimplemented or passed through | The whole job (Wine) | None |
| Validation | None documented in the READMEs read | Project test suites | Conformance tests (INFERRED) | Oracle, differential, refusal, mutation |

## What follows

1. Same instruction set on both sides means translation is usually unnecessary: a loader
   plus reimplemented APIs is the established answer (Wine). Translation earns its cost
   when instruction sets differ or when the result must be inspected or changed.
2. Every static recompiler read leaves a runtime to be written by someone else. A lifter
   alone does not make a program run.
3. Validation is the least documented part of the recompilers surveyed, and the part this
   project can contribute to with original programs only.
4. Contrary evidence: BinRec [B5] argues that static discovery of indirect targets cannot
   be complete, and reports failures of static lifters on ordinary binaries. Our answer is
   refusal, which is safe but limits coverage.
5. Contrary evidence: differential testing misses shared errors [B3]. The oracle is the
   CPU for that reason, yet a single CPU vendor cannot reveal vendor differences.
