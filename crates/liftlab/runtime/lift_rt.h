// Runtime semantics used by lifted code. Arithmetic, shifts, multiplication, division
// and register access are checked against the host CPU by runtime/oracle.c; memory,
// stack and call helpers only by the differential driver.
//
// Architecturally undefined flags are not given a convenient value: they are
// marked in `undef`, and reading one traps. AF is not modelled.
#ifndef LIFT_RT_H
#define LIFT_RT_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { U_CF = 1, U_PF = 2, U_ZF = 4, U_SF = 8, U_OF = 16, U_ALL = 31 };

typedef struct {
    uint64_t r[16]; // rax rcx rdx rbx rsp rbp rsi rdi r8..r15
    uint8_t cf, pf, zf, sf, of;
    uint8_t undef;
    uint64_t ret_to; // return address popped by the last `ret`
    uint64_t fuel;   // bounds runaway loops
} LiftCpu;

static inline void lift_trap(const char *why) {
    fprintf(stderr, "LIFT TRAP: %s\n", why);
    fflush(stderr);
    _Exit(99);
}

static inline void lift_tick(LiftCpu *c) {
    if (c->fuel-- == 0) lift_trap("out of fuel");
}

#define RD64(n) (c->r[n])
#define RD32(n) ((uint64_t)(uint32_t)c->r[n])
#define RD16(n) ((uint64_t)(uint16_t)c->r[n])
#define RD8(n) ((uint64_t)(uint8_t)c->r[n])
#define RD8H(n) ((uint64_t)(uint8_t)(c->r[n] >> 8))
#define WR64(n, v) (c->r[n] = (uint64_t)(v))
#define WR32(n, v) (c->r[n] = (uint32_t)(v))
#define WR16(n, v) (c->r[n] = (c->r[n] & ~0xFFFFull) | (uint16_t)(v))
#define WR8(n, v) (c->r[n] = (c->r[n] & ~0xFFull) | (uint8_t)(v))
#define WR8H(n, v) (c->r[n] = (c->r[n] & ~0xFF00ull) | ((uint64_t)(uint8_t)(v) << 8))

#define LIFT_MEM(W, T)                                                        \
    static inline uint64_t LD##W(uint64_t p) {                                \
        T v;                                                                  \
        memcpy(&v, (const void *)(uintptr_t)p, sizeof v);                     \
        return v;                                                             \
    }                                                                         \
    static inline void ST##W(uint64_t p, uint64_t x) {                        \
        T v = (T)x;                                                           \
        memcpy((void *)(uintptr_t)p, &v, sizeof v);                           \
    }
LIFT_MEM(8, uint8_t)
LIFT_MEM(16, uint16_t)
LIFT_MEM(32, uint32_t)
LIFT_MEM(64, uint64_t)

static inline uint64_t lift_mask(unsigned w) { return w == 64 ? ~0ull : (1ull << w) - 1; }
static inline unsigned lift_msb(uint64_t v, unsigned w) { return (unsigned)(v >> (w - 1)) & 1; }
static inline uint64_t lift_sext(uint64_t v, unsigned from) {
    return from == 64 ? v : (uint64_t)((int64_t)(v << (64 - from)) >> (64 - from));
}

static inline uint8_t lift_rf(LiftCpu *c, uint8_t value, unsigned bit) {
    if (c->undef & bit) lift_trap("read of an undefined flag");
    return value;
}
#define CF lift_rf(c, c->cf, U_CF)
#define PF lift_rf(c, c->pf, U_PF)
#define ZF lift_rf(c, c->zf, U_ZF)
#define SF lift_rf(c, c->sf, U_SF)
#define OF lift_rf(c, c->of, U_OF)

static inline void lift_szp(LiftCpu *c, uint64_t r, unsigned w) {
    c->zf = r == 0;
    c->sf = (uint8_t)lift_msb(r, w);
    c->pf = !__builtin_parity((unsigned)(r & 0xFF));
    c->undef &= (uint8_t)~(U_ZF | U_SF | U_PF);
}
static inline void lift_co(LiftCpu *c, unsigned cf, unsigned of) {
    c->cf = (uint8_t)cf;
    c->of = (uint8_t)of;
    c->undef &= (uint8_t)~(U_CF | U_OF);
}

static inline uint64_t lift_add(LiftCpu *c, uint64_t a, uint64_t b, unsigned cin, unsigned w) {
    uint64_t m = lift_mask(w), r;
    a &= m; b &= m;
    r = (a + b + cin) & m;
    lift_co(c, lift_msb((a & b) | ((a | b) & ~r), w), lift_msb((a ^ r) & (b ^ r), w));
    lift_szp(c, r, w);
    return r;
}
static inline uint64_t lift_sub(LiftCpu *c, uint64_t a, uint64_t b, unsigned bin, unsigned w) {
    uint64_t m = lift_mask(w), r;
    a &= m; b &= m;
    r = (a - b - bin) & m;
    lift_co(c, lift_msb((~a & b) | (~(a ^ b) & r), w), lift_msb((a ^ b) & (a ^ r), w));
    lift_szp(c, r, w);
    return r;
}
static inline uint64_t lift_logic(LiftCpu *c, uint64_t r, unsigned w) {
    r &= lift_mask(w);
    lift_co(c, 0, 0);
    lift_szp(c, r, w);
    return r;
}
static inline uint64_t lift_inc(LiftCpu *c, uint64_t a, unsigned w) {
    uint8_t cf = c->cf, u = c->undef & U_CF;
    uint64_t r = lift_add(c, a, 1, 0, w);
    c->cf = cf; c->undef |= u;
    return r;
}
static inline uint64_t lift_dec(LiftCpu *c, uint64_t a, unsigned w) {
    uint8_t cf = c->cf, u = c->undef & U_CF;
    uint64_t r = lift_sub(c, a, 1, 0, w);
    c->cf = cf; c->undef |= u;
    return r;
}
static inline uint64_t lift_neg(LiftCpu *c, uint64_t a, unsigned w) { return lift_sub(c, 0, a, 0, w); }

static inline unsigned lift_count(uint64_t n, unsigned w) { return (unsigned)n & (w == 64 ? 63 : 31); }

static inline uint64_t lift_shl(LiftCpu *c, uint64_t a, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w);
    uint64_t r;
    a &= lift_mask(w);
    if (!k) return a;
    r = k >= w ? 0 : (a << k) & lift_mask(w);
    lift_szp(c, r, w);
    if (k >= w) { c->undef |= U_CF | U_OF; return r; }
    lift_co(c, (unsigned)(a >> (w - k)) & 1, 0);
    c->of = (uint8_t)(lift_msb(r, w) ^ c->cf);
    if (k != 1) c->undef |= U_OF;
    return r;
}
static inline uint64_t lift_shr(LiftCpu *c, uint64_t a, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w);
    uint64_t r;
    a &= lift_mask(w);
    if (!k) return a;
    r = k >= w ? 0 : a >> k;
    lift_szp(c, r, w);
    if (k >= w) { c->undef |= U_CF | U_OF; return r; }
    lift_co(c, (unsigned)(a >> (k - 1)) & 1, lift_msb(a, w));
    if (k != 1) c->undef |= U_OF;
    return r;
}
static inline uint64_t lift_sar(LiftCpu *c, uint64_t a, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w);
    int64_t s = (int64_t)lift_sext(a, w);
    uint64_t r;
    if (!k) return a & lift_mask(w);
    r = (uint64_t)(s >> k) & lift_mask(w);
    lift_szp(c, r, w);
    lift_co(c, (unsigned)(s >> (k - 1)) & 1, 0);
    if (k != 1) c->undef |= U_OF;
    return r;
}
static inline uint64_t lift_rol(LiftCpu *c, uint64_t a, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w), q = k % w;
    uint64_t r;
    a &= lift_mask(w);
    if (!k) return a;
    r = q ? ((a << q) | (a >> (w - q))) & lift_mask(w) : a;
    lift_co(c, (unsigned)r & 1, 0);
    c->of = (uint8_t)(lift_msb(r, w) ^ c->cf);
    if (k != 1) c->undef |= U_OF;
    return r;
}
static inline uint64_t lift_ror(LiftCpu *c, uint64_t a, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w), q = k % w;
    uint64_t r;
    a &= lift_mask(w);
    if (!k) return a;
    r = q ? ((a >> q) | (a << (w - q))) & lift_mask(w) : a;
    lift_co(c, lift_msb(r, w), lift_msb(r, w) ^ ((unsigned)(r >> (w - 2)) & 1));
    if (k != 1) c->undef |= U_OF;
    return r;
}
// SHLD/SHRD are only lifted for 32- and 64-bit operands, where count < width.
static inline uint64_t lift_shld(LiftCpu *c, uint64_t a, uint64_t b, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w);
    uint64_t r;
    a &= lift_mask(w); b &= lift_mask(w);
    if (!k) return a;
    r = ((a << k) | (b >> (w - k))) & lift_mask(w);
    lift_co(c, (unsigned)(a >> (w - k)) & 1, lift_msb(a ^ r, w));
    if (k != 1) c->undef |= U_OF;
    lift_szp(c, r, w);
    return r;
}
static inline uint64_t lift_shrd(LiftCpu *c, uint64_t a, uint64_t b, uint64_t n, unsigned w) {
    unsigned k = lift_count(n, w);
    uint64_t r;
    a &= lift_mask(w); b &= lift_mask(w);
    if (!k) return a;
    r = ((a >> k) | (b << (w - k))) & lift_mask(w);
    lift_co(c, (unsigned)(a >> (k - 1)) & 1, lift_msb(a ^ r, w));
    if (k != 1) c->undef |= U_OF;
    lift_szp(c, r, w);
    return r;
}

// Two/three-operand IMUL: truncated product.
static inline uint64_t lift_imul(LiftCpu *c, uint64_t a, uint64_t b, unsigned w) {
    __int128 p = (__int128)(int64_t)lift_sext(a, w) * (int64_t)lift_sext(b, w);
    uint64_t r = (uint64_t)p & lift_mask(w);
    unsigned lost = p != (__int128)(int64_t)lift_sext(r, w);
    lift_co(c, lost, lost);
    c->undef |= U_SF | U_ZF | U_PF;
    return r;
}
// One-operand MUL/IMUL: full product in (r)DX:(r)AX, or AX for 8-bit.
static inline void lift_mul1(LiftCpu *c, uint64_t src, unsigned w, int is_signed) {
    uint64_t lo, hi;
    unsigned lost;
    if (is_signed) {
        __int128 p = (__int128)(int64_t)lift_sext(c->r[0], w) * (int64_t)lift_sext(src, w);
        lo = (uint64_t)p & lift_mask(w);
        hi = (uint64_t)(p >> w) & lift_mask(w);
        lost = p != (__int128)(int64_t)lift_sext(lo, w);
    } else {
        unsigned __int128 p = (unsigned __int128)(c->r[0] & lift_mask(w)) * (src & lift_mask(w));
        lo = (uint64_t)p & lift_mask(w);
        hi = (uint64_t)(p >> w);
        lost = hi != 0;
    }
    switch (w) {
    case 8: WR16(0, lo | hi << 8); break;
    case 16: WR16(0, lo); WR16(2, hi); break;
    case 32: WR32(0, lo); WR32(2, hi); break;
    default: WR64(0, lo); WR64(2, hi); break;
    }
    lift_co(c, lost, lost);
    c->undef |= U_SF | U_ZF | U_PF;
}
// hi:lo / d by shift-subtract; needs hi < d so the quotient fits. No library calls.
static inline uint64_t lift_udiv(uint64_t hi, uint64_t lo, uint64_t d, uint64_t *rem) {
    uint64_t q = 0;
    for (int i = 63; i >= 0; --i) {
        unsigned carry = (unsigned)(hi >> 63);
        hi = (hi << 1) | ((lo >> i) & 1);
        if (carry || hi >= d) { hi -= d; q |= 1ull << i; }
    }
    *rem = hi;
    return q;
}
// 16/32/64-bit DIV/IDIV. The hardware #DE becomes a trap.
static inline void lift_div(LiftCpu *c, uint64_t src, unsigned w, int is_signed) {
    uint64_t m = lift_mask(w), hi = c->r[2] & m, lo = c->r[0] & m, d = src & m, q, rem;
    unsigned neg_n = 0, neg_d = 0;
    if (!d) lift_trap("divide by zero");
    if (is_signed) { // work on magnitudes
        neg_n = lift_msb(hi, w);
        neg_d = lift_msb(d, w);
        if (neg_n) { lo = (0 - lo) & m; hi = (~hi + (lo == 0)) & m; }
        if (neg_d) d = (0 - d) & m;
    }
    if (hi >= d) lift_trap("divide overflow");
    if (w == 64) {
        q = lift_udiv(hi, lo, d, &rem);
    } else {
        uint64_t n = hi << w | lo;
        q = n / d;
        rem = n % d;
    }
    if (is_signed) {
        uint64_t limit = (1ull << (w - 1)) - 1 + (neg_n != neg_d);
        if (q > limit) lift_trap("divide overflow");
        if (neg_n != neg_d) q = (0 - q) & m;
        if (neg_n) rem = (0 - rem) & m;
    }
    switch (w) {
    case 16: WR16(0, q); WR16(2, rem); break;
    case 32: WR32(0, q); WR32(2, rem); break;
    default: WR64(0, q); WR64(2, rem); break;
    }
    c->undef = U_ALL;
}

static inline void lift_push(LiftCpu *c, uint64_t v) {
    c->r[4] -= 8;
    ST64(c->r[4], v);
}
static inline uint64_t lift_pop(LiftCpu *c) {
    uint64_t v = LD64(c->r[4]);
    c->r[4] += 8;
    return v;
}
static inline void lift_call(LiftCpu *c, void (*f)(LiftCpu *), uint64_t ret_to) {
    uint64_t sp = c->r[4];
    lift_push(c, ret_to);
    f(c);
    if (c->ret_to != ret_to || c->r[4] != sp) lift_trap("callee returned to the wrong place");
}

#endif
