//! Runtime helpers must agree with the host CPU.
mod common;
use common::*;
use std::time::Duration;

#[test]
fn helpers_match_hardware() {
    let exe = build_oracle(&work_dir("oracle"), &runtime_h());
    let out = run(&exe, &["200000"], Duration::from_secs(120)).expect("oracle timed out");
    let text = String::from_utf8_lossy(&out.stdout);
    println!("{text}");
    assert!(out.status.success(), "{text}");
    assert!(text.contains("ORACLE checks=20800000 failures=0"), "{text}");
}

/// Faults and undefined-flag reads must stop the program, never yield a value.
#[test]
fn traps_are_not_silent() {
    if let Err(e) = check_traps(&work_dir("traps"), &runtime_h()) {
        panic!("{e}");
    }
}
