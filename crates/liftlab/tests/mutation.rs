//! Do the other tests prove anything? Each entry plants one semantic bug; the
//! oracle or the differential driver must notice it.
mod common;
use common::*;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

/// (name, text in lift_rt.h, replacement)
const RUNTIME: &[(&str, &str, &str)] = &[
    ("add-drops-carry-in", "r = (a + b + cin) & m;", "r = (a + b) & m; (void)cin;"),
    ("add-carry-wrong", "lift_msb((a & b) | ((a | b) & ~r), w)", "lift_msb(a & b, w)"),
    ("add-overflow-wrong", "lift_msb((a ^ r) & (b ^ r), w)", "lift_msb(a ^ r, w)"),
    ("sub-borrow-wrong", "lift_msb((~a & b) | (~(a ^ b) & r), w)", "lift_msb(~a & b, w)"),
    ("sub-overflow-wrong", "lift_msb((a ^ b) & (a ^ r), w)", "0"),
    ("zf-inverted", "c->zf = r == 0;", "c->zf = r != 0;"),
    ("parity-inverted", "c->pf = !__builtin_parity", "c->pf = __builtin_parity"),
    (
        "write32-keeps-upper",
        "#define WR32(n, v) (c->r[n] = (uint32_t)(v))",
        "#define WR32(n, v) (c->r[n] = (c->r[n] & ~0xFFFFFFFFull) | (uint32_t)(v))",
    ),
    (
        "write8-clears-upper",
        "#define WR8(n, v) (c->r[n] = (c->r[n] & ~0xFFull) | (uint8_t)(v))",
        "#define WR8(n, v) (c->r[n] = (uint8_t)(v))",
    ),
    (
        "write8h-wrong-byte",
        "#define WR8H(n, v) (c->r[n] = (c->r[n] & ~0xFF00ull) | ((uint64_t)(uint8_t)(v) << 8))",
        "#define WR8H(n, v) WR8(n, v)",
    ),
    (
        "write16-clears-upper",
        "#define WR16(n, v) (c->r[n] = (c->r[n] & ~0xFFFFull) | (uint16_t)(v))",
        "#define WR16(n, v) (c->r[n] = (uint16_t)(v))",
    ),
    ("read8h-reads-low", "#define RD8H(n) ((uint64_t)(uint8_t)(c->r[n] >> 8))", "#define RD8H(n) RD8(n)"),
    (
        "logic-keeps-carry",
        "    lift_co(c, 0, 0);\n    lift_szp(c, r, w);",
        "    c->of = 0; c->undef &= (uint8_t)~(U_CF | U_OF);\n    lift_szp(c, r, w);",
    ),
    (
        "inc-dec-clobber-carry",
        "    uint64_t r = lift_sub(c, a, 1, 0, w);\n    c->cf = cf; c->undef |= u;",
        "    uint64_t r = lift_sub(c, a, 1, 0, w);\n    (void)cf; (void)u;",
    ),
    (
        "sar-is-shr",
        "int64_t s = (int64_t)lift_sext(a, w);",
        "int64_t s = (int64_t)(a & (lift_mask(w) >> 1));",
    ),
    ("shift-count-mask", "(w == 64 ? 63 : 31)", "(w == 64 ? 31 : 31)"),
    ("rol-is-ror", "((a << q) | (a >> (w - q)))", "((a >> q) | (a << (w - q)))"),
    ("shld-swapped", "((a << k) | (b >> (w - k)))", "((b << k) | (a >> (w - k)))"),
    (
        "imul-lost-inverted",
        "    unsigned lost = p != (__int128)(int64_t)lift_sext(r, w);",
        "    unsigned lost = p == (__int128)(int64_t)lift_sext(r, w);",
    ),
    ("mul-high-zero", "hi = (uint64_t)(p >> w);", "hi = 0;"),
    ("div-remainder", "rem = n % d;", "rem = (n % d) ^ 1;"),
    ("sdiv-unsigned", "neg_n = lift_msb(hi, w);", "neg_n = 0;"),
    (
        "sext-is-zext",
        "(uint64_t)((int64_t)(v << (64 - from)) >> (64 - from))",
        "(v << (64 - from)) >> (64 - from)",
    ),
    (
        "flags-hidden-as-undef",
        "    lift_co(c, 0, 0);\n    lift_szp(c, r, w);\n    return r;",
        "    lift_co(c, 0, 0);\n    lift_szp(c, r, w);\n    c->undef |= U_PF;\n    return r;",
    ),
];

/// (name, text in lift_rt.h, replacement); found missing by review.
const RUNTIME_REVIEW: &[(&str, &str, &str)] = &[
    (
        "shift-of-always-undefined",
        "    if (k != 1) c->undef |= U_OF;\n    return r;\n}\nstatic inline uint64_t lift_shr",
        "    c->undef |= U_OF;\n    return r;\n}\nstatic inline uint64_t lift_shr",
    ),
    (
        "shl-cf-always-undefined",
        "    c->of = (uint8_t)(lift_msb(r, w) ^ c->cf);\n    if (k != 1) c->undef |= U_OF;\n    return r;\n}\nstatic inline uint64_t lift_shr",
        "    c->of = (uint8_t)(lift_msb(r, w) ^ c->cf);\n    c->undef |= U_CF;\n    if (k != 1) c->undef |= U_OF;\n    return r;\n}\nstatic inline uint64_t lift_shr",
    ),
    (
        "count-zero-clears-undef",
        "    a &= lift_mask(w);\n    if (!k) return a;\n    r = k >= w ? 0 : a >> k;",
        "    a &= lift_mask(w);\n    if (!k) { c->undef = 0; return a; }\n    r = k >= w ? 0 : a >> k;",
    ),
    ("idiv-remainder-sign", "if (neg_n) rem = (0 - rem) & m;", "if (neg_d) rem = (0 - rem) & m;"),
    ("idiv-quotient-sign", "if (neg_n != neg_d) q = (0 - q) & m;", "(void)0;"),
    ("idiv-negate-carry", "hi = (~hi + (lo == 0)) & m;", "hi = ~hi & m;"),
    ("udiv-carry-lost", "if (carry || hi >= d)", "if (hi >= d)"),
    ("div-flags-kept", "    c->undef = U_ALL;\n}", "}"),
    ("szp-leaves-undef", "c->undef &= (uint8_t)~(U_ZF | U_SF | U_PF);", "(void)0;"),
    (
        "push-after-store",
        "    c->r[4] -= 8;\n    ST64(c->r[4], v);",
        "    ST64(c->r[4], v);\n    c->r[4] -= 8;",
    ),
    ("cf-trap-removed", "#define CF lift_rf(c, c->cf, U_CF)", "#define CF (c->cf)"),
    ("pf-trap-removed", "#define PF lift_rf(c, c->pf, U_PF)", "#define PF (c->pf)"),
    ("sf-trap-removed", "#define SF lift_rf(c, c->sf, U_SF)", "#define SF (c->sf)"),
    ("idiv16-limit", "if (q > limit) lift_trap", "if (w != 16 && q > limit) lift_trap"),
    ("idiv64-limit", "if (q > limit) lift_trap", "if (w != 64 && q > limit) lift_trap"),
    ("idiv-negative-limit", "- 1 + (neg_n != neg_d)", "- 1 + (neg_n == neg_d)"),
    ("div16-range", "if (hi >= d) lift_trap", "if (w != 16 && hi >= d) lift_trap"),
    ("div64-range", "if (hi >= d) lift_trap", "if (w != 64 && hi >= d) lift_trap"),
    (
        "shl-clobbers-rbx",
        "    r = k >= w ? 0 : (a << k) & lift_mask(w);",
        "    r = k >= w ? 0 : (a << k) & lift_mask(w); c->r[3] ^= 1;",
    ),
    (
        "mul-clobbers-rcx",
        "    lift_co(c, lost, lost);\n    c->undef |= U_SF | U_ZF | U_PF;\n}",
        "    lift_co(c, lost, lost); c->r[1] = 0;\n    c->undef |= U_SF | U_ZF | U_PF;\n}",
    ),
    ("idiv-by-minus-one", "if (neg_d) d = (0 - d) & m;", "if (neg_d && d != m) d = (0 - d) & m;"),
    ("ret-check-removed", "if (c->ret_to != ret_to || c->r[4] != sp)", "if (0 && sp)"),
];

/// (name, text in the generated C, replacement); every occurrence is replaced.
const EMITTER: &[(&str, &str, &str)] = &[
    ("jl-is-jge", "(SF != OF)", "(SF == OF)"),
    ("jb-inverted", "if (CF)", "if (!CF)"),
    ("jbe-is-jb", "(CF | ZF)", "(CF)"),
    ("jne-is-je", "if (!ZF)", "if (ZF)"),
    ("cmov-never", "? b : a)", "? a : a)"),
    ("rsp-is-rbp", "RD64(4)", "RD64(5)"),
    ("add-is-sub", "lift_add(", "lift_sub("),
    ("sbb-no-borrow", ", CF, 64)", ", 0, 64)"),
    ("xor-is-or", " ^ ", " | "),
    ("table-off-by-one", "lift_data_fx_table + 0ull", "lift_data_fx_table + 4ull"),
    ("call-wrong-return", "lift_call(c, lifted_fx_gcd,", "lifted_fx_gcd(c); (void)("),
    ("jp-inverted", "if (PF)", "if (!PF)"),
    ("jnp-inverted", "if (!PF)", "if (PF)"),
    ("jo-inverted", "if (OF)", "if (!OF)"),
    ("js-inverted", "if (SF)", "if (!SF)"),
    ("ja-is-jae", "!(CF | ZF)", "!(CF)"),
    ("jle-is-jl", "(ZF | (SF != OF))", "(SF != OF)"),
    ("jge-is-jl", "(SF == OF)", "(SF != OF)"),
    ("leave-keeps-rsp", "c->r[4] = c->r[5]; c->r[5] = lift_pop(c);", "c->r[5] = lift_pop(c);"),
    ("cbw-zero", "WR16(0, lift_sext(RD8(0), 8));", "WR16(0, RD8(0));"),
    ("cwde-zero", "WR32(0, lift_sext(RD16(0), 16));", "WR32(0, RD16(0));"),
    ("cdqe-zero", "WR64(0, lift_sext(RD32(0), 32));", "WR64(0, RD32(0));"),
    ("cwd-zero", "WR16(2, lift_msb(RD16(0), 16) ? ~0ull : 0);", "WR16(2, 0);"),
    ("cdq-zero", "WR32(2, lift_msb(RD32(0), 32) ? ~0ull : 0);", "WR32(2, 0);"),
    ("cqo-zero", "WR64(2, lift_msb(RD64(0), 64) ? ~0ull : 0);", "WR64(2, 0);"),
    ("xchg-half", "WR64(2, b); WR64(1, a);", "WR64(2, b);"),
    ("ror-is-rol", "lift_ror(", "lift_rol("),
    ("neg-is-inc", "lift_neg(", "lift_inc("),
    ("inc-is-dec", "lift_inc(", "lift_dec("),
    ("shld-is-shrd", "lift_shld(", "lift_shrd("),
    ("emit-sar-as-shr", "lift_sar(", "lift_shr("),
    ("mul8-signed", ", 8, 0);", ", 8, 1);"),
    ("imul1-unsigned", ", 64, 1);", ", 64, 0);"),
    ("bswap-dropped", "__builtin_bswap64(", "("),
    ("push-value-late", "{ uint64_t v = RD64(4); lift_push(c, v); }", "{ lift_push(c, RD64(4) - 8); }"),
    ("high-byte-read", "RD8H(", "RD8("),
    ("high-byte-write", "WR8H(", "WR8("),
    ("not-dropped", "= ~", "= "),
    ("data-offset", "lift_data_fx_asm_data + 4ull", "lift_data_fx_asm_data + 8ull"),
    ("tail-call-dropped", "lifted_fx_asm_leave(c); return;", "return;"),
    ("tail-return-dropped", "lifted_fx_asm_leave(c); return;", "lifted_fx_asm_leave(c);"),
];

fn killed_by_oracle(dir: &Path, h: &str) -> bool {
    let exe = build_oracle(dir, h);
    run(&exe, &["20000"], Duration::from_secs(30)).is_none_or(|o| !o.status.success())
}

fn killed_by_driver(dir: &Path, c: &str, h: &str, objs: &[PathBuf]) -> bool {
    let exe = build_driver(dir, c, h, objs);
    run(&exe, &["3000"], Duration::from_secs(30)).is_none_or(|o| !o.status.success())
}

struct Mutant {
    name: &'static str,
    from: &'static str,
    to: &'static str,
    runtime: bool,
}

#[test]
fn every_planted_bug_is_detected() {
    let base = work_dir("mutation");
    let levels: Vec<(&str, Vec<PathBuf>, String)> = OPT_LEVELS
        .iter()
        .map(|o| {
            let objs = fixture_objects(&base, o);
            let c = lift_fixtures(&objs).0;
            (*o, objs, c)
        })
        .collect();
    let clean = runtime_h();
    // The baseline must survive, otherwise "killed" means nothing.
    assert!(!killed_by_oracle(&base, &clean), "oracle rejects the unmodified runtime");
    for (o, objs, c) in &levels {
        assert!(!killed_by_driver(&base, c, &clean, objs), "driver rejects the unmodified code at {o}");
    }

    let mutants: Vec<Mutant> = [(RUNTIME, true), (RUNTIME_REVIEW, true), (EMITTER, false)]
        .iter()
        .flat_map(|(list, runtime)| {
            list.iter().map(|&(name, from, to)| Mutant { name, from, to, runtime: *runtime })
        })
        .collect();
    for (i, m) in mutants.iter().enumerate() {
        assert!(!mutants[..i].iter().any(|o| o.name == m.name), "duplicate mutant name {}", m.name);
    }
    let next = AtomicUsize::new(0);
    let survivors = Mutex::new(Vec::new());
    let workers = std::thread::available_parallelism().map_or(2, |n| n.get().div_ceil(2));
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                while let Some(m) = mutants.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let dir = base.join(m.name);
                    std::fs::create_dir_all(&dir).unwrap();
                    let (oracle, hit) = try_mutant(m, &dir, &clean, &levels);
                    println!("{:26} oracle={oracle} driver={hit:?}", m.name);
                    if !oracle && hit.is_empty() {
                        survivors.lock().unwrap().push(m.name);
                    }
                    let _ = std::fs::remove_dir_all(&dir);
                }
            });
        }
    });
    println!("MUTANTS {}", mutants.len());
    let survivors = survivors.into_inner().unwrap();
    assert!(survivors.is_empty(), "undetected bugs: {survivors:?}");
}

/// Returns whether the oracle or a trap case caught it, and the levels whose driver did.
fn try_mutant<'a>(
    m: &Mutant,
    dir: &Path,
    clean: &str,
    levels: &'a [(&'a str, Vec<PathBuf>, String)],
) -> (bool, Vec<&'a str>) {
    if m.runtime {
        assert!(clean.contains(m.from), "{}: pattern no longer in lift_rt.h", m.name);
        let h = if m.name == "flags-hidden-as-undef" {
            clean.replacen(m.from, m.to, 1)
        } else {
            clean.replace(m.from, m.to)
        };
        let hit = levels.iter().filter(|(_, objs, c)| killed_by_driver(dir, c, &h, objs)).map(|x| x.0);
        (killed_by_oracle(dir, &h) || check_traps(dir, &h).is_err(), hit.collect())
    } else {
        assert!(levels.iter().any(|(_, _, c)| c.contains(m.from)), "{}: pattern never generated", m.name);
        let hit = levels
            .iter()
            .filter(|(_, _, c)| c.contains(m.from))
            .filter(|(_, objs, c)| killed_by_driver(dir, &c.replace(m.from, m.to), clean, objs))
            .map(|x| x.0);
        (false, hit.collect())
    }
}
