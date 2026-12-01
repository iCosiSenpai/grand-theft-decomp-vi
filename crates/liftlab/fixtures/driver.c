// Differential driver: runs each fixture natively and lifted on the same inputs.
#include "../runtime/lift_rt.h"

#define FIXTURES(S, B)                                                                             \
    S(fx_gcd) S(fx_fib) S(fx_collatz) S(fx_mix) S(fx_isqrt) S(fx_mulhi) S(fx_sat_add)              \
    S(fx_add128) S(fx_sdiv) S(fx_shifts) S(fx_narrow) S(fx_ackermann) S(fx_calls) S(fx_lookup)     \
    S(fx_cmp_chain) B(fx_buf_crc32) B(fx_buf_sort) B(fx_buf_rle) B(fx_buf_swap16)                 \
    S(fx_asm_leave) S(fx_asm_extend) S(fx_asm_signfill) S(fx_asm_rotate) S(fx_asm_xchg)            \
    S(fx_asm_parity) S(fx_asm_negnot) S(fx_asm_setall) S(fx_asm_jccall) S(fx_asm_highbytes)        \
    S(fx_asm_stack) S(fx_asm_dshift) S(fx_asm_memory) S(fx_asm_muldiv) S(fx_asm_rip) S(fx_asm_lea) \
    S(fx_asm_selfcall) S(fx_asm_tailcall)

#define DECL(n)                                                                                    \
    extern __attribute__((ms_abi)) uint64_t n(uint64_t, uint64_t, uint64_t, uint64_t);             \
    extern void lifted_##n(LiftCpu *);
FIXTURES(DECL, DECL)

typedef struct {
    const char *name;
    __attribute__((ms_abi)) uint64_t (*native)(uint64_t, uint64_t, uint64_t, uint64_t);
    void (*lifted)(LiftCpu *);
    int buffer;
} Fixture;

#define ROW_S(n) {#n, n, lifted_##n, 0},
#define ROW_B(n) {#n, n, lifted_##n, 1},
static const Fixture fixtures[] = {FIXTURES(ROW_S, ROW_B)};

extern const unsigned lift_cov_len;
extern uint64_t lift_cov[];
extern const char *const lift_cov_name[];

static uint64_t rng_state = 0x6C69667474657374ull;
static uint64_t rnd(void) { // splitmix64
    uint64_t z = (rng_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}
static const uint64_t edges[] = {0, 1, 2, 3, 7, 0x7F, 0x80, 0xFF, 0x7FFF, 0x8000, 0xFFFF, 0x7FFFFFFF, 0x80000000,
                                 0xFFFFFFFF, 0x7FFFFFFFFFFFFFFF, 0x8000000000000000, 0xFFFFFFFFFFFFFFFF};
static uint64_t operand(void) {
    uint64_t s = rnd();
    switch (s & 3) {
    case 0: return edges[(s >> 8) % (sizeof edges / sizeof *edges)];
    case 1: return rnd() >> ((s >> 8) & 63);
    default: return rnd();
    }
}

#define STACK_WORDS 65536
static uint64_t stack[STACK_WORDS];

static int run_one(const Fixture *f, unsigned iterations) {
    static const int saved[] = {3, 5, 6, 7, 12, 13, 14, 15}; // Win64 callee-saved
    uint64_t first = 0;
    unsigned varied = 0;
    for (unsigned i = 0; i < iterations; ++i) {
        uint64_t arg[4], seed[8], bn[8], bl[8], want, got;
        for (int k = 0; k < 4; ++k) arg[k] = operand();
        for (int k = 0; k < 8; ++k) seed[k] = (rnd() & 1) ? operand() : rnd() & 0x0303030303030303ull;
        memcpy(bn, seed, sizeof bn);
        memcpy(bl, seed, sizeof bl);

        want = f->native(f->buffer ? (uint64_t)(uintptr_t)bn : arg[0], arg[1], arg[2], arg[3]);

        // A fixture that reads uninitialised registers is broken; changing the volatile
        // registers between two native runs exposes it.
        uint64_t again, junk = rnd();
        __asm__ volatile("movq %0, %%rax\n\tmovq %0, %%r10\n\tmovq %0, %%r11" : : "c"(junk) : "rax", "r10", "r11");
        memcpy(bl, seed, sizeof bl);
        again = f->native(f->buffer ? (uint64_t)(uintptr_t)bl : arg[0], arg[1], arg[2], arg[3]);
        if (again != want) {
            printf("FAIL %s i=%u native code is not deterministic\n", f->name, i);
            return 1;
        }
        memcpy(bl, seed, sizeof bl);

        LiftCpu cpu, before;
        memset(&cpu, 0, sizeof cpu);
        for (int k = 0; k < 16; ++k) cpu.r[k] = rnd();
        cpu.undef = U_ALL;
        cpu.fuel = 2000000;
        cpu.r[1] = f->buffer ? (uint64_t)(uintptr_t)bl : arg[0];
        cpu.r[2] = arg[1];
        cpu.r[8] = arg[2];
        cpu.r[9] = arg[3];
        uint64_t sp = ((uint64_t)(uintptr_t)&stack[STACK_WORDS - 64] & ~15ull);
        cpu.r[4] = sp;
        before = cpu;
        lift_call(&cpu, f->lifted, 0xC0DE0000ull + i);
        got = cpu.r[0];

        if (got != want || memcmp(bn, bl, sizeof bn)) {
            printf("FAIL %s i=%u args=%llx,%llx,%llx,%llx native=%llx lifted=%llx mem=%s\n", f->name, i,
                   (unsigned long long)arg[0], (unsigned long long)arg[1], (unsigned long long)arg[2],
                   (unsigned long long)arg[3], (unsigned long long)want, (unsigned long long)got,
                   memcmp(bn, bl, sizeof bn) ? "differs" : "same");
            return 1;
        }
        for (int k = 0; k < 8; ++k) {
            if (cpu.r[saved[k]] != before.r[saved[k]]) {
                printf("FAIL %s i=%u callee-saved r%d not preserved\n", f->name, i, saved[k]);
                return 1;
            }
        }
        if (i == 0) first = want;
        varied += want != first;
    }
    if (varied == 0) {
        printf("FAIL %s vacuous: every input gave the same result\n", f->name);
        return 1;
    }
    printf("PASS %s n=%u\n", f->name, iterations);
    return 0;
}

int main(int argc, char **argv) {
    unsigned n = argc > 1 ? (unsigned)strtoul(argv[1], NULL, 10) : 20000, failed = 0, missed = 0;
    unsigned count = sizeof fixtures / sizeof *fixtures;
    setvbuf(stdout, NULL, _IONBF, 0); // a crash must not swallow earlier results
    for (unsigned i = 0; i < count; ++i) failed += (unsigned)run_one(&fixtures[i], n);
    for (unsigned i = 0; i < lift_cov_len; ++i) {
        if (!lift_cov[i]) { ++missed; printf("UNCOVERED %s\n", lift_cov_name[i]); }
    }
    printf("SUMMARY fixtures=%u failed=%u blocks=%u uncovered=%u\n", count, failed, lift_cov_len, missed);
    return failed != 0;
}
