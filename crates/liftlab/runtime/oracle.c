// Hardware oracle: compares each helper in lift_rt.h with the host CPU,
// result and flags, at every operand width the lifter accepts.
#include "lift_rt.h"

static uint64_t rng_state = 0x6F7261636C653031ull;
static uint64_t rnd(void) {
    uint64_t z = (rng_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}
static const uint64_t edges[] = {0, 1, 2, 0x7F, 0x80, 0xFF, 0x7FFF, 0x8000, 0xFFFF, 0x7FFFFFFF, 0x80000000,
                                 0xFFFFFFFF, 0x7FFFFFFFFFFFFFFF, 0x8000000000000000, 0xFFFFFFFFFFFFFFFF};
static uint64_t operand(void) {
    uint64_t s = rnd();
    if ((s & 3) == 0) return edges[(s >> 8) % (sizeof edges / sizeof *edges)];
    if ((s & 3) == 1) return rnd() >> ((s >> 8) & 63);
    return rnd();
}

static unsigned failures, checks;

// RFLAGS bits of CF, PF, ZF, SF, OF.
static uint64_t flags_in(const LiftCpu *c) {
    return 2 | (uint64_t)c->cf | (uint64_t)c->pf << 2 | (uint64_t)c->zf << 6 | (uint64_t)c->sf << 7 | (uint64_t)c->of << 11;
}
static LiftCpu frame;        // registers before the helper ran
static unsigned frame_free;  // registers it may write, as a bit set
static void seed_flags(LiftCpu *c) {
    uint64_t s = rnd();
    memset(c, 0, sizeof *c);
    for (int i = 0; i < 16; ++i) c->r[i] = rnd();
    frame = *c;
    frame_free = 0;
    if (s >> 32 & 1) c->undef = (uint8_t)(s >> 33 & U_ALL); // some flags already undefined
    c->cf = s & 1; c->pf = s >> 1 & 1; c->zf = s >> 2 & 1; c->sf = s >> 3 & 1; c->of = s >> 4 & 1;
}
static void expect(const char *op, unsigned w, uint64_t a, uint64_t b, uint64_t model, uint64_t hw, const LiftCpu *c,
                   uint64_t hwf, unsigned undef) {
    unsigned bad = model != hw;
    if (!(c->undef & U_CF)) bad |= c->cf != (hwf & 1);
    if (!(c->undef & U_PF)) bad |= c->pf != (hwf >> 2 & 1);
    if (!(c->undef & U_ZF)) bad |= c->zf != (hwf >> 6 & 1);
    if (!(c->undef & U_SF)) bad |= c->sf != (hwf >> 7 & 1);
    if (!(c->undef & U_OF)) bad |= c->of != (hwf >> 11 & 1);
    for (int i = 0; i < 16; ++i)
        if (!(frame_free >> i & 1)) bad |= c->r[i] != frame.r[i];
    bad |= c->undef != undef; // exact: neither hiding behind "undefined" nor inventing a value
    ++checks;
    if (bad && failures++ < 20)
        printf("FAIL %s/%u a=%llx b=%llx model=%llx hw=%llx undef=%x hwflags=%llx\n", op, w, (unsigned long long)a,
               (unsigned long long)b, (unsigned long long)model, (unsigned long long)hw, c->undef, (unsigned long long)hwf);
}

#define SETF "pushq %[fi]\n\tpopfq\n\t"
#define GETF "\n\tpushfq\n\tpopq %[fo]"

#define BIN(OP, W, T, CALL, UNDEF)                                                                 \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t x = operand(), y = operand(), fi = flags_in(c), fo, m;                            \
        unsigned cin = c->cf;                                                                      \
        (void)cin;                                                                                 \
        T a = (T)x, b = (T)y;                                                                      \
        __asm__ volatile(SETF #OP " %[b], %[a]" GETF : [a] "+r"(a), [fo] "=&r"(fo)                 \
                         : [b] "r"(b), [fi] "r"(fi) : "cc", "memory");                             \
        m = CALL;                                                                                  \
        expect(#OP, W, x, y, m, a, c, fo, UNDEF);                                                  \
    } while (0)

#define UN(OP, W, T, CALL, UNDEF)                                                                         \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t x = operand(), fi = flags_in(c), fo, m;                                           \
        T a = (T)x;                                                                                \
        __asm__ volatile(SETF #OP " %[a]" GETF : [a] "+r"(a), [fo] "=&r"(fo) : [fi] "r"(fi)        \
                         : "cc", "memory");                                                        \
        m = CALL;                                                                                  \
        expect(#OP, W, x, 0, m, a, c, fo, UNDEF);                                                      \
    } while (0)

#define SHIFT(OP, W, T, CALL, UNDEF)                                                               \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t x = operand(), y = (rnd() & 3) ? rnd() & 0xFF : rnd() & 1, fi = flags_in(c), fo, m; \
        unsigned k = (unsigned)y & (W == 64 ? 63 : 31);                                            \
        T a = (T)x;                                                                                \
        __asm__ volatile(SETF #OP " %%cl, %[a]" GETF : [a] "+r"(a), [fo] "=&r"(fo)                 \
                         : "c"(y), [fi] "r"(fi) : "cc", "memory");                                 \
        m = CALL;                                                                                  \
        expect(#OP, W, x, y, m, a, c, fo, UNDEF);                                                  \
    } while (0)

#define DSHIFT(OP, W, T, CALL)                                                                     \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t x = operand(), z = operand(), y = (rnd() & 3) ? rnd() & 0xFF : rnd() & 1;         \
        uint64_t fi = flags_in(c), fo, m;                                                          \
        unsigned k = (unsigned)y & (W == 64 ? 63 : 31);                                            \
        T a = (T)x, b = (T)z;                                                                      \
        __asm__ volatile(SETF #OP " %%cl, %[b], %[a]" GETF : [a] "+r"(a), [fo] "=&r"(fo)           \
                         : [b] "r"(b), "c"(y), [fi] "r"(fi) : "cc", "memory");                     \
        m = CALL;                                                                                  \
        expect(#OP, W, x, y, m, a, c, fo, !k ? was : k == 1 ? 0 : U_OF);                                                   \
    } while (0)

#define MUL1(OP, W, T, SIGNED)                                                                     \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t x = operand(), y = operand(), d = rnd(), ax = x, dx = d, fi = flags_in(c), fo;    \
        T s = (T)y;                                                                                \
        c->r[0] = x; c->r[2] = d; frame_free = 5;                                                                  \
        __asm__ volatile(SETF #OP " %[s]" GETF : "+a"(ax), "+d"(dx), [fo] "=&r"(fo)                \
                         : [s] "r"(s), [fi] "r"(fi) : "cc", "memory");                             \
        lift_mul1(c, y, W, SIGNED);                                                                \
        expect(#OP ".rax", W, x, y, c->r[0], ax, c, fo, U_SF | U_ZF | U_PF);                       \
        expect(#OP ".rdx", W, x, y, c->r[2], dx, c, fo, U_SF | U_ZF | U_PF);                       \
    } while (0)

// Dividends are built as q*s+r so the hardware cannot fault.
#define DIV1(OP, W, T, ST, SIGNED)                                                                 \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                             \
        (void)was;                                                                             \
        uint64_t mask = lift_mask(W), ax, dx, fi = flags_in(c), fo;                                \
        T s = (T)operand(), q = (T)operand();                                                      \
        if (!s) s = 5;                                                                             \
        unsigned __int128 n;                                                                       \
        if (SIGNED) {                                                                              \
            __int128 sn = (__int128)(ST)q * (ST)s, mag = (ST)s < 0 ? -(__int128)(ST)s : (ST)s;     \
            __int128 t = (__int128)(operand() % (uint64_t)mag);                                    \
            sn += sn < 0 ? -t : t;                                                                 \
            n = (unsigned __int128)sn;                                                             \
        } else {                                                                                   \
            n = (unsigned __int128)q * s + (s > 1 ? (T)(operand() % s) : 0);                       \
        }                                                                                          \
        ax = (uint64_t)n & mask; dx = (uint64_t)(n >> W) & mask;                                   \
        if (W != 32 && W != 64) { ax |= rnd() & ~mask; dx |= rnd() & ~mask; }                      \
        c->r[0] = ax; c->r[2] = dx; frame_free = 5;                                                                \
        __asm__ volatile(SETF #OP " %[s]" GETF : "+a"(ax), "+d"(dx), [fo] "=&r"(fo)                \
                         : [s] "r"(s), [fi] "r"(fi) : "cc", "memory");                             \
        lift_div(c, s, W, SIGNED);                                                                 \
        expect(#OP ".rax", W, q, s, c->r[0], ax, c, fo, U_ALL);                                    \
        expect(#OP ".rdx", W, q, s, c->r[2], dx, c, fo, U_ALL);                                    \
    } while (0)

// Partial register writes: RAX starts with random contents.
#define PARTIAL(INSN, REG, W, T, WRITE)                                                            \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                   \
        uint64_t x = rnd(), y = operand(), ax = x, fi = flags_in(c), fo;                           \
        T s = (T)y;                                                                                \
        c->r[0] = x; frame_free = 1;                                                               \
        __asm__ volatile(SETF INSN " %[s], %%" REG GETF : "+a"(ax), [fo] "=&r"(fo)                 \
                         : [s] "c"(s), [fi] "r"(fi) : "cc", "memory");                             \
        WRITE(0, y);                                                                               \
        expect("write." REG, W, x, y, c->r[0], ax, c, fo, was);                                    \
    } while (0)

// Reads that extend: the source register holds random contents.
#define EXTEND(INSN, REG, W, MODEL)                                                                \
    do {                                                                                           \
        LiftCpu cpu, *c = &cpu;                                                                    \
        seed_flags(c);                                                                             \
        unsigned was = c->undef;                                                                   \
        uint64_t x = rnd(), out, fi = flags_in(c), fo;                                             \
        c->r[0] = x; frame_free = 1;                                                               \
        __asm__ volatile(SETF INSN " %%" REG ", %q[o]" GETF : [o] "=&c"(out), [fo] "=&r"(fo)       \
                         : "a"(x), [fi] "r"(fi) : "cc", "memory");                                 \
        expect("read." REG, W, x, 0, MODEL, out, c, fo, was);                                      \
    } while (0)

#define ALU(W, T, S)                                                                               \
    BIN(add##S, W, T, lift_add(c, x, y, 0, W), 0);                                                 \
    BIN(adc##S, W, T, lift_add(c, x, y, cin, W), 0);                                               \
    BIN(sub##S, W, T, lift_sub(c, x, y, 0, W), 0);                                                 \
    BIN(sbb##S, W, T, lift_sub(c, x, y, cin, W), 0);                                               \
    BIN(and##S, W, T, lift_logic(c, x & y, W), 0);                                                 \
    BIN(or##S, W, T, lift_logic(c, x | y, W), 0);                                                  \
    BIN(xor##S, W, T, lift_logic(c, x ^ y, W), 0);                                                 \
    UN(inc##S, W, T, lift_inc(c, x, W), was & U_CF);                                                           \
    UN(dec##S, W, T, lift_dec(c, x, W), was & U_CF);                                                           \
    UN(neg##S, W, T, lift_neg(c, x, W), 0);                                                           \
    SHIFT(shl##S, W, T, lift_shl(c, x, y, W), !k ? was : k >= W ? U_CF | U_OF : k == 1 ? 0 : U_OF);                                        \
    SHIFT(shr##S, W, T, lift_shr(c, x, y, W), !k ? was : k >= W ? U_CF | U_OF : k == 1 ? 0 : U_OF);                                        \
    SHIFT(sar##S, W, T, lift_sar(c, x, y, W), !k ? was : k == 1 ? 0 : U_OF);                                               \
    SHIFT(rol##S, W, T, lift_rol(c, x, y, W), !k ? was : (was & (U_SF | U_ZF | U_PF)) | (k == 1 ? 0 : U_OF));                                               \
    SHIFT(ror##S, W, T, lift_ror(c, x, y, W), !k ? was : (was & (U_SF | U_ZF | U_PF)) | (k == 1 ? 0 : U_OF));                                               \
    MUL1(mul##S, W, T, 0);                                                                         \
    MUL1(imul##S, W, T, 1)

#define WIDE(W, T, ST, S)                                                                          \
    BIN(imul##S, W, T, lift_imul(c, x, y, W), U_SF | U_ZF | U_PF);                                 \
    DIV1(div##S, W, T, ST, 0);                                                                     \
    DIV1(idiv##S, W, T, ST, 1)

int main(int argc, char **argv) {
    unsigned n = argc > 1 ? (unsigned)strtoul(argv[1], NULL, 10) : 200000;
    for (unsigned i = 0; i < n; ++i) {
        ALU(8, uint8_t, b);
        ALU(16, uint16_t, w);
        ALU(32, uint32_t, l);
        ALU(64, uint64_t, q);
        WIDE(16, uint16_t, int16_t, w);
        WIDE(32, uint32_t, int32_t, l);
        WIDE(64, uint64_t, int64_t, q);
        PARTIAL("movb", "al", 8, uint8_t, WR8);
        PARTIAL("movb", "ah", 8, uint8_t, WR8H);
        PARTIAL("movw", "ax", 16, uint16_t, WR16);
        PARTIAL("movl", "eax", 32, uint32_t, WR32);
        EXTEND("movsbq", "al", 8, lift_sext(RD8(0), 8));
        EXTEND("movswq", "ax", 16, lift_sext(RD16(0), 16));
        EXTEND("movslq", "eax", 32, lift_sext(RD32(0), 32));
        EXTEND("movzwq", "ax", 16, RD16(0));
        // AH is not encodable with a REX prefix, hence the fixed registers.
        {
            LiftCpu cpu, *c = &cpu;
            seed_flags(c);
            uint64_t x = rnd(), out;
            c->r[0] = x;
            frame_free = 1;
            uint64_t fi = flags_in(c);
            unsigned was = c->undef;
            __asm__ volatile("movzbl %%ah, %%ecx" : "=c"(out) : "a"(x));
            expect("read.ah", 8, x, 0, RD8H(0), out, c, fi, was);
        }
        DSHIFT(shldl, 32, uint32_t, lift_shld(c, x, z, y, 32));
        DSHIFT(shldq, 64, uint64_t, lift_shld(c, x, z, y, 64));
        DSHIFT(shrdl, 32, uint32_t, lift_shrd(c, x, z, y, 32));
        DSHIFT(shrdq, 64, uint64_t, lift_shrd(c, x, z, y, 64));
    }
    printf("ORACLE checks=%u failures=%u\n", checks, failures);
    return failures != 0;
}
