// Original test programs for liftlab. Every function has the same shape so one
// driver can call all of them, natively and lifted.
#include <stdint.h>

typedef uint64_t u64;
typedef uint32_t u32;
typedef uint16_t u16;
typedef uint8_t u8;
typedef int64_t i64;
typedef int32_t i32;

#define FX __attribute__((noinline, ms_abi)) u64

FX fx_gcd(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    while (b) { u64 t = a % b; a = b; b = t; }
    return a;
}

FX fx_fib(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    u64 x = b, y = 1;
    for (u32 i = (u32)a & 127; i; --i) { u64 t = x + y; x = y; y = t; }
    return x;
}

FX fx_collatz(u64 a, u64 b, u64 c, u64 d) {
    (void)b; (void)c; (void)d;
    u64 n = (a & 0xFFFF) + 1;
    u32 steps = 0;
    while (n != 1 && steps < 400) { n = (n & 1) ? 3 * n + 1 : n >> 1; ++steps; }
    return steps;
}

FX fx_mix(u64 a, u64 b, u64 c, u64 d) {
    a ^= a << 13; a ^= b >> 7; b += a * 0x9E3779B97F4A7C15ull;
    c = (c << 31 | c >> 33) ^ b;
    d -= ~c;
    return (a ^ d) + (b | c) - (d & a);
}

FX fx_isqrt(u64 a, u64 b, u64 c, u64 d) {
    (void)b; (void)c; (void)d;
    u64 rem = a, res = 0, bit = 1ull << 62;
    while (bit > rem) bit >>= 2;
    while (bit) {
        if (rem >= res + bit) { rem -= res + bit; res = (res >> 1) + bit; }
        else res >>= 1;
        bit >>= 2;
    }
    return res;
}

FX fx_mulhi(u64 a, u64 b, u64 c, u64 d) {
    (void)c;
    unsigned __int128 p = (unsigned __int128)a * b;
    __int128 s = (__int128)(i64)a * (i64)d;
    return (u64)(p >> 64) ^ (u64)(s >> 64) ^ (u64)(p >> 17);
}

FX fx_sat_add(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    i32 r;
    if (__builtin_add_overflow((i32)a, (i32)b, &r)) r = (i32)a < 0 ? INT32_MIN : INT32_MAX;
    return (u32)r;
}

FX fx_add128(u64 a, u64 b, u64 c, u64 d) {
    unsigned __int128 x = ((unsigned __int128)b << 64) | a, y = ((unsigned __int128)d << 64) | c;
    unsigned __int128 s = x + y, t = x - y;
    return (u64)(s >> 64) ^ (u64)t ^ (u64)(t >> 64);
}

FX fx_sdiv(u64 a, u64 b, u64 c, u64 d) {
    (void)d;
    i64 n = (i64)a, m = (i64)(b | 2);
    if (m == -1) m = 3; // INT64_MIN / -1 faults
    i32 p = (i32)c, q = (i32)(b & 0xFF) + 3;
    return (u64)(n / m) ^ (u64)(n % m) ^ (u64)(i64)(p / q) ^ ((u64)(u32)(p % q) << 32);
}

FX fx_shifts(u64 a, u64 b, u64 c, u64 d) {
    u32 k = (u32)b & 31;
    u64 r = (u64)((i64)a >> (b & 63)) ^ (c << (d & 63)) ^ (a >> (c & 63));
    r ^= (u32)((u32)a << k | (u32)a >> ((32 - k) & 31));
    r ^= (u64)(u16)((u16)c >> (d & 15)) << 40;
    r ^= (u64)(u8)((int8_t)d >> (a & 7)) << 8;
    return r;
}

FX fx_narrow(u64 a, u64 b, u64 c, u64 d) {
    u8 x = (u8)a, y = (u8)b;
    u16 z = (u16)c, w = (u16)d;
    x = (u8)(x + y); y = (u8)(y - z);
    z = (u16)(z * w + x); w = (u16)(w ^ (u16)(z << 3));
    int lt = (int8_t)x < (int8_t)y, be = z <= w;
    return (u64)x | (u64)y << 8 | (u64)z << 16 | (u64)w << 32 | (u64)lt << 48 | (u64)be << 49;
}

FX fx_ackermann(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    u64 m = a & 1, n = b & 63;
    if (c & 0xFF) m = 0;
    if (m == 0) return n + 1;
    if (n == 0) return fx_ackermann(m - 1, 1, 0, 0);
    return fx_ackermann(m - 1, fx_ackermann(m, n - 1, 0, 0), 0, 0);
}

FX fx_calls(u64 a, u64 b, u64 c, u64 d) {
    return fx_gcd(a | 1, b | 1, 0, 0) * fx_mix(c, d, a, b) + fx_isqrt(fx_mulhi(a, b, c, d), 0, 0, 0);
}

const u32 fx_table[16] = {
    0x243F6A88, 0x85A308D3, 0x13198A2E, 0x03707344, 0xA4093822, 0x299F31D0, 0x082EFA98, 0xEC4E6C89,
    0x452821E6, 0x38D01377, 0xBE5466CF, 0x34E90C6C, 0xC0AC29B7, 0xC97C50DD, 0x3F84D5B5, 0xB5470917,
};

FX fx_lookup(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    u32 h = (u32)b;
    for (int i = 0; i < 16; ++i) { h = (h << 5 | h >> 27) ^ fx_table[(a >> (4 * i)) & 15]; }
    return h;
}

FX fx_cmp_chain(u64 a, u64 b, u64 c, u64 d) {
    u64 r = 0;
    if (a < b) r |= 1;
    if ((i64)a < (i64)b) r |= 2;
    if ((i32)c >= (i32)d) r |= 4;
    if ((u32)c > (u32)d) r |= 8;
    if ((int8_t)a <= (int8_t)c) r |= 16;
    if ((u16)b != (u16)d) r |= 32;
    if ((i64)(a ^ c) < 0) r |= 64;
    if (!(b & d & 0xF0)) r |= 128;
    return r + (a < c ? b : d);
}

// Buffer fixtures: a = pointer to 64 bytes the callee may modify.

FX fx_buf_crc32(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    const u8 *p = (const u8 *)a;
    u32 crc = (u32)b;
    for (u32 i = 0; i < 64; ++i) {
        crc ^= p[i];
        for (int k = 0; k < 8; ++k) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1)));
    }
    return ~crc;
}

FX fx_buf_sort(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    i32 *v = (i32 *)a;
    u32 n = (u32)b & 15;
    for (u32 i = 1; i < n; ++i) {
        i32 x = v[i];
        u32 j = i;
        for (; j && v[j - 1] > x; --j) v[j] = v[j - 1];
        v[j] = x;
    }
    return n ? (u32)v[0] : 0;
}

FX fx_buf_rle(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    u8 *p = (u8 *)a;
    u32 out = 0, i = 0;
    u8 key = (u8)(b & 3);
    while (i < 32) {
        u8 run = 1, v = p[i] & 3;
        while (i + run < 32 && (p[i + run] & 3) == v) ++run;
        p[32 + (out++ & 31)] = (u8)(run << 2 | (v ^ key));
        i += run;
    }
    return out;
}

FX fx_buf_swap16(u64 a, u64 b, u64 c, u64 d) {
    (void)c; (void)d;
    u16 *p = (u16 *)a;
    u64 acc = __builtin_bswap64(b);
    for (int i = 0; i < 32; ++i) { p[i] = (u16)(p[i] << 8 | p[i] >> 8); acc += (i64)(int16_t)p[i]; }
    return acc ^ __builtin_bswap32((u32)b);
}

// Expected to be REFUSED: uses a jump table when built with -DWITH_JUMP_TABLE.
#ifdef WITH_JUMP_TABLE
FX fx_refuse_switch(u64 a, u64 b, u64 c, u64 d) {
    switch (a & 7) {
    case 0: return b + c; case 1: return b - c; case 2: return b * d; case 3: return b ^ d;
    case 4: return c | d; case 5: return ~b; case 6: return fx_gcd(b, c, 0, 0); default: return d << 3;
    }
}
double fx_refuse_float(double x) { return x * 1.5 + 2.0; }
u64 fx_refuse_atomic(u64 *p) { return __atomic_fetch_add(p, 3, __ATOMIC_SEQ_CST); }
u64 (*fx_fnptr)(u64);
u64 fx_refuse_indirect(u64 x) { return fx_fnptr(x) + 1; }
#endif
