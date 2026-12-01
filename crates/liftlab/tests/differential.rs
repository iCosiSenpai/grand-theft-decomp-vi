//! Lifted code must behave like the native code it came from.
mod common;
use common::*;
use std::time::Duration;

const FIXTURES: usize = 37;

fn differential(opt: &str) {
    let dir = work_dir(&format!("diff{opt}"));
    let objs = fixture_objects(&dir, opt);
    let (c, lifted) = lift_fixtures(&objs);
    assert_eq!(lifted.len(), FIXTURES, "fixture list changed: update driver.c and FIXTURES");
    let exe = build_driver(&dir, &c, &runtime_h(), &objs);
    let out = run(&exe, &["20000"], Duration::from_secs(120)).expect("driver timed out");
    let text = String::from_utf8_lossy(&out.stdout);
    println!("{opt}: {}", text.lines().last().unwrap_or("(no output)"));
    assert!(out.status.success(), "{text}\n{}", String::from_utf8_lossy(&out.stderr));
    assert!(text.contains(&format!("SUMMARY fixtures={FIXTURES} failed=0 ")), "{text}");
    // Every lifted basic block must have run, or the comparison says nothing about it.
    assert!(text.contains(" uncovered=0"), "{text}");
}

#[test]
fn o0() {
    differential("-O0");
}
#[test]
fn o1() {
    differential("-O1");
}
#[test]
fn o2() {
    differential("-O2");
}
#[test]
fn os() {
    differential("-Os");
}

#[test]
fn output_is_deterministic() {
    let dir = work_dir("determinism");
    let objs = fixture_objects(&dir, "-O2");
    assert_eq!(lift_fixtures(&objs).0, lift_fixtures(&objs).0);
}
