//! Code outside the subset must be refused with the right reason, never approximated.
//! Each case is matched on the reason given; a few accept one of two reasons.
mod common;
use common::*;
use liftlab::Module;
use std::path::{Path, PathBuf};

fn expect_refusal(obj: &Path, name: &str, why: &str) {
    match Module::parse(&std::fs::read(obj).unwrap()).and_then(|m| m.lift_all([name]).map(|_| ())) {
        Ok(()) => panic!("{name} in {} was lifted; expected refusal: {why}", obj.display()),
        Err(e) => {
            assert!(
                why.split('|').any(|r| e.to_string().contains(r)),
                "{name} in {}: expected `{why}`, got: {e}",
                obj.display()
            )
        }
    }
}

fn assemble(dir: &Path, name: &str, target: &str, source: &str) -> PathBuf {
    let src = dir.join(format!("{name}.s"));
    let obj = dir.join(format!("{name}.o"));
    std::fs::write(&src, format!(".intel_syntax noprefix\n{source}\n")).unwrap();
    clang(&["-c", target, "-o", obj.to_str().unwrap()], &[&src]);
    obj
}

const COFF: &str = "--target=x86_64-w64-windows-gnu";
const ELF: &str = "--target=x86_64-unknown-linux-gnu";
const COFF_FN: &str = ".def f\n.scl 2\n.type 32\n.endef\n.globl f\nf:\n";
const ELF_FN: &str = ".globl f\n.type f,@function\nf:\n";

#[test]
fn from_c() {
    let dir = work_dir("refuse_c");
    let obj = dir.join("o.obj");
    clang(
        &["-std=c11", "-O2", "-DWITH_JUMP_TABLE", "-c", "-o", obj.to_str().unwrap()],
        &[&crate_dir().join("fixtures/fixtures.c")],
    );
    for (name, why) in [
        ("fx_refuse_switch", "IndirectBranch"),
        ("fx_refuse_float", "outside the supported subset"),
        ("fx_refuse_atomic", "LOCK prefix"),
        ("fx_refuse_indirect", "IndirectCall"),
        ("fx_no_such_function", "no function named"),
    ] {
        expect_refusal(&obj, name, why);
    }
}

/// (case, instructions of `f`, expected reason)
const CASES: &[(&str, &str, &str)] = &[
    ("segment", "mov rax, gs:[rcx]\nret", "segment override"),
    ("rep", "rep movsb\nret", "REP prefix"),
    ("repret", "rep ret", "prefixed control-flow"),
    ("lock", "lock add [rcx], rax\nret", "LOCK prefix"),
    ("div8", "div cl\nret", "8-bit division"),
    ("push16", "push cx\nret", "push is not 64-bit"),
    ("pop16", "pop cx\nret", "only `pop r64`"),
    ("popmem", "pop qword ptr [rcx]\nret", "only `pop r64`"),
    ("leavew", ".byte 0x66, 0xC9\nret", "outside the supported subset"),
    ("retw", ".byte 0x66, 0xC3", "prefixed control-flow"),
    ("jmpw", ".byte 0x66, 0xEB, 0x00\nret", "prefixed control-flow"),
    ("rexjmpw", ".byte 0x48, 0x66, 0xEB, 0x00\nret", "prefixed control-flow"),
    ("rexhint", ".byte 0x40, 0x2E, 0x74, 0x00\nret", "prefixed control-flow"),
    ("jcchint", ".byte 0x2E, 0x74, 0x00\nret", "prefixed control-flow"),
    ("retimm", "ret 8", "outside the supported subset"),
    ("bswap16", ".byte 0x66, 0x0F, 0xC8\nret", "16-bit BSWAP"),
    ("shld16", "shld cx, dx, 3\nret", "16-bit double shift"),
    ("bt", "bt rcx, rdx\nret", "outside the supported subset"),
    ("bsf", "bsf rax, rcx\nret", "outside the supported subset"),
    ("xchgmem", "xchg [rcx], rdx\nret", "outside the supported subset"),
    ("rcl", "rcl rax, 1\nret", "outside the supported subset"),
    ("sse", "movaps xmm0, xmm1\nret", "outside the supported subset"),
    ("addr32", "mov rax, [ecx]\nret", "address uses ECX"),
    ("absolute", "mov eax, [0x1000]\nret", "absolute memory address"),
    ("syscall", "syscall\nret", "outside the supported subset"),
    ("int3", "int3", "Interrupt is not supported"),
    ("indirect", "jmp rcx", "IndirectBranch"),
    ("ud2", "ud2", "Exception is not supported"),
    (
        "overlap",
        "test ecx, ecx\nje 1f\n.byte 0xB8\n1: .byte 0x90, 0x90, 0x90, 0x90\nret",
        "overlaps another instruction",
    ),
    ("leaves", "nop", "control leaves the section"),
    ("invalid", ".byte 0x06", "undecodable"),
    (
        "badcall",
        "call 1f\nret\n1: ret",
        "PC-relative reference without a relocation|call target is not a known function",
    ),
];

#[test]
fn instructions() {
    let dir = work_dir("refuse_asm");
    for (name, body, why) in CASES {
        let obj = assemble(&dir, name, COFF, &format!(".text\n{COFF_FN}{body}"));
        expect_refusal(&obj, "f", why);
    }
}

/// Found by review: each of these used to be lifted to wrong code.
#[test]
fn relocations_and_symbols() {
    let dir = work_dir("refuse_reloc");
    let data = ".data\n.globl x\nx: .long 7\n.globl y\ny: .long 8\n.text\n";
    let coff = |name: &str, pre: &str, body: &str, why: &str| {
        expect_refusal(&assemble(&dir, name, COFF, &format!("{pre}{COFF_FN}{body}")), "f", why)
    };
    let elf = |name: &str, pre: &str, body: &str, why: &str| {
        expect_refusal(&assemble(&dir, name, ELF, &format!("{pre}{ELF_FN}{body}")), "f", why)
    };
    coff("imgrel", data, "mov dword ptr [rip + x], offset y@IMGREL\nret", "relocated immediate");
    coff("movabs", data, "movabs rax, offset x\nret", "relocated immediate or displacement");
    coff("table", data, "mov eax, [rcx + x@IMGREL]\nret", "relocated immediate or displacement");
    coff("eip", data, "lea rax, [eip + x]\nret", "32-bit RIP-relative address");
    coff(
        "localdata",
        ".data\nx: .long 7\n.text\n",
        "mov eax, [rip + x]\nret",
        "unnamed data of|is local data",
    );
    coff("undefined", ".text\n", "call g\nret", "not defined in this object");
    coff(
        "oddname",
        ".data\n.globl \"a.b\"\n\"a.b\": .long 1\n.text\n",
        "mov eax, [rip + \"a.b\"]\nret",
        "not a plain identifier",
    );
    coff(
        "before",
        ".text\n1: mov eax, 1\nret\n",
        "test ecx, ecx\nje 1b\nret",
        "code before the function entry",
    );
    coff("codeaddr", ".text\n", "lea rax, [rip + f]\nret", "address of code taken");
    coff(
        "into_next",
        ".text\n",
        "nop\n.def g\n.scl 2\n.type 32\n.endef\n.globl g\ng: ret",
        "falls through into another function",
    );
    coff(
        "weakdata",
        ".data\n.weak x\nx: .long 1\n.text\n",
        "mov eax, [rip + x]\nret",
        "is weak|not defined in this object",
    );
    elf(
        "rel8",
        ".text\n",
        ".byte 0xEB\n.reloc ., R_X86_64_PC8, g-1\n.byte 0\nret",
        "relocated branch is not rel32",
    );
    elf("notype", ".text\n.globl g\ng: ret\n", "lea rax, [rip + g]\nret", "is a Unknown symbol");
    elf("elf_local", ".data\nx: .long 7\n.text\n", "mov eax, [rip + x]\nret", "unnamed data of");
    elf(
        "absrel",
        data,
        ".byte 0x8B, 0x05\n.reloc ., R_X86_64_32, x\n.long 0\nret",
        "not a 32-bit PC-relative one",
    );
    elf(
        "elfweak",
        ".data\n.weak x\n.type x,@object\nx: .long 1\n.text\n",
        "mov eax, [rip + x]\nret",
        "is weak",
    );
    elf(
        "tls",
        ".section .tdata,\"awT\",@progbits\n.globl x\n.type x,@tls_object\nx: .long 1\n.text\n",
        "mov eax, [rip + x]\nret",
        "is a Tls symbol",
    );
    elf(
        "twice",
        data,
        ".byte 0x8B, 0x05\n.reloc ., R_X86_64_PC32, x-4\n.reloc ., R_X86_64_PC32, y-4\n.long 0\nret",
        "two relocations at offset",
    );
    elf(
        "straddle",
        ".data\n.globl x\n.type x,@object\nx: .long 7\n.text\nnop\n",
        "mov eax, 0x11223344\nret\n.reloc f-1, R_X86_64_PC32, x",
        "relocated immediate or displacement",
    );
    elf(
        "ifunc",
        ".text\n.type res,@function\nres: xor eax, eax\nret\n.globl g\n.type g,@gnu_indirect_function\n.set g, res\n",
        "call g@PLT\nret",
        "is an IFUNC",
    );
    elf(
        "comdat",
        ".section .text.g,\"axG\",@progbits,g,comdat\n.globl g\n.type g,@function\ng: ret\n.text\n",
        "call g@PLT\nret",
        "is in a COMDAT section",
    );
    // Found by a Codex review: the relocation rewrites the opcode of a NOP.
    elf(
        "nop",
        ".text\n",
        ".reloc f, R_X86_64_PC32, f+0x03ebc031\n.byte 0x0f,0x1f,0x05,0x90,0x90,0x90,0x90\nret",
        "relocated immediate or displacement",
    );
}

/// ELF RELA ignores the stored field; only the addend counts.
#[test]
fn rela_addend_replaces_stored_bytes() {
    let dir = work_dir("rela");
    let obj = assemble(
        &dir,
        "rela",
        ELF,
        &format!(
            ".data\n.globl x\n.type x,@object\n.size x,128\nx: .zero 128\n.text\n{ELF_FN}\
             .byte 0x8B, 0x05\n.reloc ., R_X86_64_PC32, x-4\n.long 64\nret"
        ),
    );
    let module = Module::parse(&std::fs::read(&obj).unwrap()).unwrap();
    let c = liftlab::emit_module(&module.lift_all(["f"]).unwrap());
    assert!(c.contains("lift_data_x + 0ull"), "{c}");
}

#[test]
fn ambiguous_functions_and_wrong_files() {
    let dir = work_dir("refuse_files");
    // Two local functions with one name, as objcopy or a partial link can produce.
    let obj = assemble(
        &dir,
        "dup",
        ELF,
        &format!(
            ".text\n.type h1,@function\nh1: mov eax, 1\nret\n.type h2,@function\nh2: mov eax, 2\nret\n{ELF_FN}ret"
        ),
    );
    let bytes = std::fs::read(&obj).unwrap();
    let patched: Vec<u8> = {
        let mut b = bytes.clone();
        let at = b.windows(4).position(|w| w == b"\0h2\0").expect("symbol name");
        b[at + 2] = b'1';
        b
    };
    let module = Module::parse(&patched).unwrap();
    assert!(!module.function_names().any(|n| n == "h1"), "an ambiguous name must not be offered");
    assert!(module.lift("h1").err().unwrap().to_string().contains("several functions are named"));
    assert!(Module::parse(&bytes).unwrap().lift("h1").is_ok());

    let image = dir.join("linked.exe");
    let src = dir.join("main.c");
    std::fs::write(&src, "int main(void) { return 0; }").unwrap();
    clang(&["-o", image.to_str().unwrap()], &[&src]);
    let e = Module::parse(&std::fs::read(&image).unwrap()).err().expect("linked images are refused");
    assert!(e.to_string().contains("not a relocatable object"), "{e}");

    let macho = dir.join("macho.o");
    std::fs::write(dir.join("macho.s"), ".globl _f\n_f: ret\n").unwrap();
    clang(&["--target=x86_64-apple-macos13", "-c", "-o", macho.to_str().unwrap()], &[&dir.join("macho.s")]);
    let e = Module::parse(&std::fs::read(&macho).unwrap()).err().expect("Mach-O is refused");
    assert!(e.to_string().contains("MachO objects are not supported"), "{e}");

    let arm = dir.join("arm.o");
    std::fs::write(dir.join("arm.s"), ".text\nnop\n").unwrap();
    clang(&["--target=aarch64-unknown-linux-gnu", "-c", "-o", arm.to_str().unwrap()], &[&dir.join("arm.s")]);
    assert!(
        Module::parse(&std::fs::read(&arm).unwrap()).err().unwrap().to_string().contains("is not x86-64")
    );
    assert!(Module::parse(b"not an object file").is_err());
    assert!(Module::parse(b"").is_err());
}

/// A COFF section with an address would shift every symbol in it.
#[test]
fn section_addresses_are_refused() {
    let dir = work_dir("section_address");
    let mut b = std::fs::read(assemble(&dir, "a", COFF, &format!(".text\n{COFF_FN}ret"))).unwrap();
    assert!(Module::parse(&b).is_ok());
    // First section header follows the 20-byte file header; VirtualAddress is at +12.
    b[20 + 12] = 8;
    let e = Module::parse(&b).err().expect("refused").to_string();
    assert!(e.contains("nonzero address"), "{e}");
}

/// Truncated or corrupted objects must produce errors, never panics.
#[test]
fn corrupt_objects_do_not_panic() {
    let dir = work_dir("corrupt");
    let bytes = std::fs::read(fixture_object(&dir, "-O1", &[])).unwrap();
    let mut seed = 0x9E37_79B9_7F4A_7C15u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for round in 0..3000 {
        let mut b = bytes.clone();
        if round % 4 == 0 {
            b.truncate(next() as usize % b.len());
        }
        for _ in 0..1 + next() % 8 {
            if b.is_empty() {
                break;
            }
            let i = next() as usize % b.len();
            b[i] = next() as u8;
        }
        if let Ok(m) = Module::parse(&b) {
            let names: Vec<String> = m.function_names().map(str::to_owned).collect();
            for n in names {
                let _ = m.lift_all([n.as_str()]);
            }
        }
    }
}

/// Regressions for panics found by review: a short jump at offset 0 is fine.
#[test]
fn short_jump_at_section_start() {
    let dir = work_dir("shortjmp");
    let obj = assemble(&dir, "s", COFF, &format!(".text\n{COFF_FN}jmp 1f\nnop\n1: ret"));
    assert!(Module::parse(&std::fs::read(&obj).unwrap()).unwrap().lift("f").is_ok());
}
