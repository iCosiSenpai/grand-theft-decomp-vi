#![allow(dead_code)]
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

pub const FIXTURE_FLAGS: &[&str] =
    &["-std=c11", "-mno-sse", "-fno-vectorize", "-fno-slp-vectorize", "-fno-jump-tables"];
pub const OPT_LEVELS: &[&str] = &["-O0", "-O1", "-O2", "-Os"];

pub fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// A fresh directory for one test, inside cargo's target directory.
pub fn work_dir(name: &str) -> PathBuf {
    let d = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).expect("create work dir");
    d
}

pub fn clang(args: &[&str], paths: &[&Path]) {
    let exe = std::env::var("LIFTLAB_CLANG").unwrap_or_else(|_| "clang".into());
    let out = Command::new(&exe)
        .args(args)
        .args(paths)
        .output()
        .unwrap_or_else(|e| panic!("cannot run `{exe}` (set LIFTLAB_CLANG): {e}"));
    assert!(out.status.success(), "clang failed:\n{}", String::from_utf8_lossy(&out.stderr));
}

/// Runs a program, killing it after `limit` so a broken mutant cannot hang the suite.
pub fn run(exe: &Path, args: &[&str], limit: Duration) -> Option<Output> {
    let mut child = Command::new(exe)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn test program");
    let start = Instant::now();
    while child.try_wait().expect("wait").is_none() {
        if start.elapsed() > limit {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Some(child.wait_with_output().expect("collect output"))
}

/// The C fixtures at one optimisation level plus the assembly fixtures.
pub fn fixture_objects(dir: &Path, opt: &str) -> Vec<PathBuf> {
    let asm = dir.join("asm_fixtures.obj");
    clang(&["-c", "-o", asm.to_str().unwrap()], &[&crate_dir().join("fixtures/asm_fixtures.s")]);
    vec![fixture_object(dir, opt, &[]), asm]
}

pub fn fixture_object(dir: &Path, opt: &str, extra: &[&str]) -> PathBuf {
    let obj = dir.join(format!("fixtures{opt}.obj"));
    let mut args: Vec<&str> = FIXTURE_FLAGS.to_vec();
    args.extend(extra);
    args.extend([opt, "-c", "-o", obj.to_str().unwrap()]);
    clang(&args, &[&crate_dir().join("fixtures/fixtures.c")]);
    obj
}

/// Names of the fixtures the driver exercises.
pub fn fixture_names(module: &liftlab::Module) -> Vec<String> {
    module
        .function_names()
        .filter(|n| n.starts_with("fx_") && !n.starts_with("fx_refuse_"))
        .map(str::to_owned)
        .collect()
}

pub fn lift_fixtures(objs: &[PathBuf]) -> (String, Vec<liftlab::Lifted>) {
    let mut lifted = Vec::new();
    for obj in objs {
        let module = liftlab::Module::parse(&std::fs::read(obj).unwrap()).expect("parse");
        let names = fixture_names(&module);
        assert!(!names.is_empty(), "no fixtures in {}", obj.display());
        lifted.extend(module.lift_all(names.iter().map(String::as_str)).unwrap_or_else(|e| panic!("{e}")));
    }
    (liftlab::emit_module(&lifted), lifted)
}

/// Builds the differential driver from lifted C and a (possibly mutated) runtime header.
pub fn build_driver(dir: &Path, lifted_c: &str, runtime_h: &str, objs: &[PathBuf]) -> PathBuf {
    let root = dir.join("gen");
    std::fs::create_dir_all(root.join("runtime")).unwrap();
    std::fs::create_dir_all(root.join("fixtures")).unwrap();
    std::fs::write(root.join("runtime/lift_rt.h"), runtime_h).unwrap();
    std::fs::write(root.join("lifted.c"), lifted_c).unwrap();
    std::fs::copy(crate_dir().join("fixtures/driver.c"), root.join("fixtures/driver.c")).unwrap();
    let exe = dir.join("driver.exe");
    let sources = [root.join("lifted.c"), root.join("fixtures/driver.c")];
    let inputs: Vec<&Path> = sources.iter().chain(objs).map(PathBuf::as_path).collect();
    let include = format!("-I{}", root.join("runtime").display());
    // UBSan in trap mode: undefined behaviour in generated code or the runtime aborts the run.
    clang(
        &[
            "-std=gnu11",
            "-O1",
            "-Wall",
            "-Wno-unused-label",
            "-fsanitize=undefined",
            "-fsanitize-trap=undefined",
            &include,
            "-o",
            exe.to_str().unwrap(),
        ],
        &inputs,
    );
    exe
}

pub fn build_oracle(dir: &Path, runtime_h: &str) -> PathBuf {
    std::fs::write(dir.join("lift_rt.h"), runtime_h).unwrap();
    std::fs::copy(crate_dir().join("runtime/oracle.c"), dir.join("oracle.c")).unwrap();
    let exe = dir.join("oracle.exe");
    clang(
        &[
            "-std=gnu11",
            "-O1",
            "-w",
            "-fsanitize=undefined",
            "-fsanitize-trap=undefined",
            "-o",
            exe.to_str().unwrap(),
        ],
        &[&dir.join("oracle.c")],
    );
    exe
}

pub fn runtime_h() -> String {
    std::fs::read_to_string(crate_dir().join("runtime/lift_rt.h")).unwrap()
}

/// Statements that must end in a trap, with the expected message.
pub const TRAPS: &[(&str, &str)] = &[
    ("cpu.r[0] = 5; lift_div(c, 0, 64, 0);", "divide by zero"),
    ("cpu.r[2] = 1; lift_div(c, 1, 32, 0);", "divide overflow"),
    ("cpu.r[2] = 1ull << 63; lift_div(c, ~0ull, 64, 1);", "divide overflow"),
    ("cpu.r[0] = 0x80000000; cpu.r[2] = 0xFFFFFFFF; lift_div(c, 0xFFFFFFFF, 32, 1);", "divide overflow"),
    ("lift_shl(c, 1, 2, 32); return OF;", "undefined flag"),
    ("lift_imul(c, 3, 4, 64); return ZF;", "undefined flag"),
    ("lift_shl(c, 1, 40, 8); return CF;", "undefined flag"),
    ("lift_imul(c, 3, 4, 64); return PF;", "undefined flag"),
    ("lift_imul(c, 3, 4, 64); return SF;", "undefined flag"),
    // First faulting quotient at each width: unsigned hi == d, signed one past each limit.
    ("cpu.r[2] = 7; lift_div(c, 7, 16, 0);", "divide overflow"),
    ("cpu.r[2] = 7; lift_div(c, 7, 32, 0);", "divide overflow"),
    ("cpu.r[2] = 7; lift_div(c, 7, 64, 0);", "divide overflow"),
    ("cpu.r[0] = 0x8000; lift_div(c, 1, 16, 1);", "divide overflow"),
    ("cpu.r[0] = 0x80000000; lift_div(c, 1, 32, 1);", "divide overflow"),
    ("cpu.r[0] = 1ull << 63; lift_div(c, 1, 64, 1);", "divide overflow"),
    ("cpu.r[0] = 0x7FFF; cpu.r[2] = 0xFFFF; lift_div(c, 1, 16, 1);", "divide overflow"),
    ("cpu.r[0] = 0x7FFFFFFF; cpu.r[2] = 0xFFFFFFFF; lift_div(c, 1, 32, 1);", "divide overflow"),
    ("cpu.r[0] = ~0ull >> 1; cpu.r[2] = ~0ull; lift_div(c, 1, 64, 1);", "divide overflow"),
    ("for (;;) lift_tick(c);", "out of fuel"),
    ("cpu.r[4] = (uint64_t)&mem[8]; lift_call(c, wrong_address, 7);", "wrong place"),
    ("cpu.r[4] = (uint64_t)&mem[8]; lift_call(c, wrong_stack, 7);", "wrong place"),
];

const TRAP_PROLOGUE: &str = r#"#include "lift_rt.h"
static uint64_t mem[16];
static void wrong_address(LiftCpu *c) { lift_pop(c); c->ret_to = 8; }
static void wrong_stack(LiftCpu *c) { c->ret_to = lift_pop(c); c->r[4] -= 8; }
int main(void) {
    LiftCpu cpu, *c = &cpu;
    memset(c, 0, sizeof cpu);
    cpu.fuel = 100;
"#;

/// Runs every trap case against a runtime header.
pub fn check_traps(dir: &Path, runtime_h: &str) -> Result<(), String> {
    std::fs::write(dir.join("lift_rt.h"), runtime_h).unwrap();
    for (i, (body, want)) in TRAPS.iter().enumerate() {
        let src = dir.join(format!("t{i}.c"));
        let exe = dir.join(format!("t{i}.exe"));
        std::fs::write(&src, format!("{TRAP_PROLOGUE}    {body}\n    return 0;\n}}\n")).unwrap();
        clang(&["-std=gnu11", "-O1", "-w", "-o", exe.to_str().unwrap()], &[&src]);
        let out = run(&exe, &[], Duration::from_secs(10)).ok_or(format!("case {i}: timeout"))?;
        let err = String::from_utf8_lossy(&out.stderr);
        if out.status.code() != Some(99) || !err.contains(want) {
            return Err(format!("case {i} `{body}`: {:?} {err}", out.status.code()));
        }
    }
    Ok(())
}
