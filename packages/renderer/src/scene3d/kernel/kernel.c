/*
 * The inner loops of the 3D scene, compiled to WebAssembly with SIMD. The same bytes run in Node and in every browser, so
 * preview and export cannot differ. Rebuild kernel.wasm.ts with `node build.mjs` after changing this file (needs clang with
 * the wasm32 target; nobody else needs it).
 *
 * Pixels are 32-bit RGBA with colour multiplied by alpha. Sizes and positions arrive as doubles in one block, in the order
 * written in ../fill.ts.
 */
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned short u16; typedef short i16; typedef unsigned int u32; typedef int i32; typedef unsigned long long u64;
#define API(name) __attribute__((export_name(#name)))
#define RUN 16
static inline double fmin2(double a, double b) { return a < b ? a : b; }
static inline double fmax2(double a, double b) { return a > b ? a : b; }
static inline double absd(double a) { return __builtin_fabs(a); }
static inline double root(double a) { return __builtin_sqrt(a); }
static inline double hyp(double a, double b) { return root(a * a + b * b); }
static inline i32 imin(i32 a, i32 b) { return a < b ? a : b; }
static inline i32 imax(i32 a, i32 b) { return a > b ? a : b; }
static inline i32 round32(double v) { return (i32)__builtin_floor(v + 0.5); }
static inline double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/* ───────────── preparing pictures ───────────── */

/* Multiplies colour by alpha in place. Returns 1 when every pixel is solid. */
API(premultiply) i32 premultiply(u32 *px, i32 n) {
  i32 solid = 1;
  for (i32 i = 0; i < n; i++) {
    u32 c = px[i], a = c >> 24;
    if (a == 255) continue;
    solid = 0;
    if (!a) { px[i] = 0; continue; }
    u32 k = a * 0x101 + 1; /* a / 255 in 16 bits, exact at both ends */
    px[i] = (((c & 255) * k + 0x8000) >> 16) | ((((c >> 8) & 255) * k + 0x8000) >> 16) << 8 | ((((c >> 16) & 255) * k + 0x8000) >> 16) << 16 | a << 24;
  }
  return solid;
}
API(unmultiply) void unmultiply(u32 *px, i32 n) {
  for (i32 i = 0; i < n; i++) {
    u32 c = px[i], a = c >> 24;
    if (!a || a == 255) continue;
    u32 h = a >> 1, r = ((c & 255) * 255 + h) / a, g = (((c >> 8) & 255) * 255 + h) / a, b = (((c >> 16) & 255) * 255 + h) / a;
    px[i] = (r > 255 ? 255 : r) | (g > 255 ? 255 : g) << 8 | (b > 255 ? 255 : b) << 16 | a << 24;
  }
}
/* Half size, each pixel the average of four. */
API(halve) void halve(const u32 *s, i32 w, i32 h, u32 *d, i32 nw, i32 nh) {
  const v128_t two = wasm_i16x8_splat(2);
  for (i32 y = 0; y < nh; y++) {
    const u32 *a = s + imin(h - 1, y * 2) * w, *b = s + imin(h - 1, y * 2 + 1) * w;
    for (i32 x = 0; x < nw; x++) {
      i32 x0 = imin(w - 1, x * 2), x1 = imin(w - 1, x * 2 + 1);
      v128_t p = x1 == x0 + 1 ? wasm_i16x8_add(wasm_u16x8_load8x8(a + x0), wasm_u16x8_load8x8(b + x0)) : wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(wasm_i32x4_make(a[x0], a[x1], 0, 0)), wasm_u16x8_extend_low_u8x16(wasm_i32x4_make(b[x0], b[x1], 0, 0)));
      p = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(p, wasm_i64x2_shuffle(p, p, 1, 0)), two), 2);
      d[y * nw + x] = wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(p, p), 0);
    }
  }
}

/* ───────────── one flat rectangle in perspective ───────────── */

typedef struct { const u32 *px; i32 w, h; } Level;
typedef struct { double x, y, z, power; } Lamp;
typedef struct {
  u32 *out; i32 W, H;
  double zx, zy, z0, au, ux, uy, u0, av, vx, vy, v0; /* screen -> plane */
  double w, h, r, ox, oy, sx, sy, opacity, blur, focus, soft;
  i32 probes; u32 color, tint;
  /* light */
  i32 lit; double dim, sheen, o[3], u[3], v[3], n[3], eye[3];
  const float *shadow; i32 snx, sny; double cell, dx, dy;
  double fadeA, fadeB, fadeC, fade; /* height over the floor, and where it has faded out; 0 = no fading */
  i32 lamps; Lamp lamp[8];
  i32 cuts; double cut[6][3];
  i32 corners; double poly[24][2];
  i32 levels; Level level[14];
} Fill;

typedef struct { double m, s, a; } Shade;
static double lightLeft(const float *a, i32 nx, i32 ny, double cell, double x, double y) {
  double u = fmin2(nx - 1.001, fmax2(0, x / cell)), v = fmin2(ny - 1.001, fmax2(0, y / cell));
  i32 i = (i32)u, j = (i32)v; double fx = u - i, fy = v - j; const float *p = a + j * nx + i;
  return (p[0] * (1 - fx) + p[1] * fx) * (1 - fy) + (p[nx] * (1 - fx) + p[nx + 1] * fx) * fy;
}
static Shade shadeAt(const Fill *f, double x, double y) {
  Shade out = { f->dim, 0, 1 };
  if (f->shadow) out.m *= lightLeft(f->shadow, f->snx, f->sny, f->cell, x + f->dx, y + f->dy);
  if (f->fade > 0) { double q = fmax2(0, 1 - (f->fadeA * x + f->fadeB * y + f->fadeC) / f->fade); out.a = q * q; }
  if (!f->lamps) return out;
  double p[3], v[3], s = 0;
  for (i32 i = 0; i < 3; i++) { p[i] = f->o[i] + f->u[i] * x + f->v[i] * y; v[i] = f->eye[i] - p[i]; }
  double vl = 1 / root(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  for (i32 i = 0; i < f->lamps; i++) {
    const Lamp *l = f->lamp + i;
    double d[3] = { l->x - p[0], l->y - p[1], l->z - p[2] }, dl = 1 / root(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]), h[3], hh = 0, c = 0;
    for (i32 k = 0; k < 3; k++) { h[k] = v[k] * vl + d[k] * dl; hh += h[k] * h[k]; c += h[k] * f->n[k]; }
    if (c <= 0) continue;
    double c2 = c * c / hh, c4 = c2 * c2, c8 = c4 * c4, c16 = c8 * c8, c64 = c16 * c16 * c16 * c16;
    s += l->power * (0.16 * c8 * c4 + 0.5 * c64 * c8);
  }
  out.s = fmin2(0.6, s * f->sheen);
  return out;
}

/* Evenly spread points in a disc of radius 1. */
static double disc[17][16][2]; static v128_t weight[257]; static u8 dither[4096]; static i16 grain[1024][4];
API(setup) u8 *setup(void) {
  for (i32 n = 4; n <= 16; n *= 2) {
    double c = 1, s = 0;
    for (i32 i = 0; i < n; i++) {
      double r = root((i + 0.5) / n); disc[n][i][0] = r * c; disc[n][i][1] = r * s;
      double nc = c * -0.7373688780783197 - s * 0.6754902942615238; s = c * 0.6754902942615238 + s * -0.7373688780783197; c = nc; /* 137.5 degrees on */
    }
  }
  for (i32 i = 0; i <= 256; i++) weight[i] = wasm_i16x8_make(256 - i, 256 - i, 256 - i, 256 - i, i, i, i, i);
  for (i32 y = 0; y < 64; y++) for (i32 x = 0; x < 64; x++) { double a = 0.06711056 * x + 0.00583715 * y, b = 52.9829189 * (a - __builtin_floor(a)); dither[y * 64 + x] = (u8)((b - __builtin_floor(b)) * 256); }
  /* A fine texture for walls and floors, two levels either way and slightly different in each colour: a video encoder smooths anything fainter into visible steps. */
  u32 seed = 20261;
  for (i32 i = 0; i < 1024; i++) for (i32 c = 0; c < 4; c++) { i32 sum = -255; for (i32 k = 0; k < 2; k++) { seed = seed * 1664525u + 1013904223u; sum += seed >> 24; } grain[i][c] = c < 3 ? 128 + sum * 2 : 128; }
  return dither;
}

/* Adds `n` filtered reads to each pixel of a run. Positions are 16.16 fixed point; `off` holds the reads' offsets. */
static void gather(const Level *l, double u0, double v0, double du, double dv, i32 n, const double (*off)[2], i32 from, i32 to, v128_t *acc) {
  const i32 W = l->w, xm = W - 2, ym = l->h - 2, iu = round32(du), iv = round32(dv);
  const double ue = u0 + du * (RUN - 1), ve = v0 + dv * (RUN - 1), ulo = fmin2(u0, ue), uhi = fmax2(u0, ue), vlo = fmin2(v0, ve), vhi = fmax2(v0, ve);
  const v128_t half = wasm_i16x8_splat(128);
  for (i32 p = 0; p < n; p++) {
    const double ou = off[p][0], ov = off[p][1];
    const i32 inside = ulo + ou >= 0 && vlo + ov >= 0 && uhi + ou < (W - 1.01) * 65536 && vhi + ov < (l->h - 1.01) * 65536;
    i32 u = round32(u0 + ou) + 128 + iu * from, v = round32(v0 + ov) + 128 + iv * from;
    for (i32 i = from; i < to; i++, u += iu, v += iv) {
      i32 x = u >> 16, y = v >> 16, fx = (u >> 8) & 255, fy = (v >> 8) & 255;
      if (!inside) {
        if (x < 0) { x = 0; fx = 0; } else if (x > xm) { x = xm; fx = 256; }
        if (y < 0) { y = 0; fy = 0; } else if (y > ym) { y = ym; fy = 256; }
      }
      const u32 *q = l->px + y * W + x;
      v128_t a = wasm_i16x8_mul(wasm_u16x8_load8x8(q), weight[fx]), b = wasm_i16x8_mul(wasm_u16x8_load8x8(q + W), weight[fx]);
      v128_t s = wasm_i16x8_mul(wasm_u16x8_shr(wasm_i16x8_add(wasm_i64x2_shuffle(a, b, 0, 2), wasm_i64x2_shuffle(a, b, 1, 3)), 8), weight[fy]);
      acc[i] = wasm_i16x8_add(acc[i], wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(s, wasm_i64x2_shuffle(s, s, 1, 0)), half), 8));
    }
  }
}

/* The smallest spread, in pixels of the chosen picture size, that the reads are meant to cover. Lower is softer. */
#define SHARP 1.42
static inline v128_t scale(v128_t c, v128_t k) { return wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_mul(c, k), wasm_i16x8_splat(128)), 8); }

static double sdRound(double x, double y, double w, double h, double r) {
  double qx = absd(x - w / 2) - w / 2 + r, qy = absd(y - h / 2) - h / 2 + r, a = fmax2(qx, 0), b = fmax2(qy, 0);
  return fmin2(fmax2(qx, qy), 0) + (a > 0 && b > 0 ? hyp(a, b) : a + b) - r;
}

static Fill F;
API(fill) void fill(const double *p) {
  Fill *f = &F;
  { /* same order as in fill.ts */
    f->out = (u32 *)(u32)*p++; f->W = *p++; f->H = *p++;
    double *m = &f->zx; for (i32 i = 0; i < 22; i++) m[i] = *p++;
    f->probes = *p++; f->color = (u32)*p++; f->tint = (u32)*p++; f->lit = *p++;
    m = &f->dim; for (i32 i = 0; i < 17; i++) m[i] = *p++;
    f->shadow = (const float *)(u32)*p++; f->snx = *p++; f->sny = *p++; f->cell = *p++; f->dx = *p++; f->dy = *p++;
    f->fadeA = *p++; f->fadeB = *p++; f->fadeC = *p++; f->fade = *p++;
    f->lamps = *p++; for (i32 i = 0; i < f->lamps; i++) { f->lamp[i].x = *p++; f->lamp[i].y = *p++; f->lamp[i].z = *p++; f->lamp[i].power = *p++; }
    f->cuts = *p++; for (i32 i = 0; i < f->cuts; i++) for (i32 k = 0; k < 3; k++) f->cut[i][k] = *p++;
    f->corners = *p++; for (i32 i = 0; i < f->corners; i++) { f->poly[i][0] = *p++; f->poly[i][1] = *p++; }
    f->levels = *p++; for (i32 i = 0; i < f->levels; i++) { f->level[i].px = (const u32 *)(u32)*p++; f->level[i].w = *p++; f->level[i].h = *p++; }
  }
  const i32 n = f->corners, whole = f->opacity >= 0.999 ? 256 : round32(f->opacity * 256);
  double top = 1e18, bottom = -1e18;
  for (i32 i = 0; i < n; i++) { top = fmin2(top, f->poly[i][1]); bottom = fmax2(bottom, f->poly[i][1]); }
  const double w = f->w, h = f->h, r = f->r, sx = f->sx, sy = f->sy;
  const i32 y0 = (i32)fmax2(0, __builtin_floor(top)), y1 = (i32)fmin2(f->H - 1, __builtin_ceil(bottom));
  const v128_t flat = wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(f->color)), tint = wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(f->tint & 0xffffff));
  v128_t acc[RUN], far[RUN]; i32 cov[RUN]; double off[32][2];

  for (i32 y = y0; y <= y1; y++) {
    /* Where the outline covers this row of pixels. */
    double xa = 1e18, xb = -1e18;
    for (i32 i = 0; i < n; i++) {
      const double *a = f->poly[i], *b = f->poly[i + 1 == n ? 0 : i + 1], *lo = a[1] < b[1] ? a : b, *hi = a[1] < b[1] ? b : a, tall = hi[1] - lo[1];
      if (hi[1] < y || lo[1] > y + 1) continue;
      if (tall < 1e-9) { xa = fmin2(xa, fmin2(lo[0], hi[0])); xb = fmax2(xb, fmax2(lo[0], hi[0])); continue; }
      double k = (hi[0] - lo[0]) / tall, p0 = lo[0] + k * (fmax2(y, lo[1]) - lo[1]), p1 = lo[0] + k * (fmin2(y + 1, hi[1]) - lo[1]);
      xa = fmin2(xa, fmin2(p0, p1)); xb = fmax2(xb, fmax2(p0, p1));
    }
    if (xb < 0 || xa > f->W || xa > xb) continue;
    const i32 x0 = (i32)fmax2(0, __builtin_floor(xa)), x1 = (i32)fmin2(f->W - 1, __builtin_ceil(xb));
    const double Y = y + 0.5, izr = f->zy * Y + f->z0, ur = f->uy * Y + f->u0, vr = f->vy * Y + f->v0;
    i32 run = x0 & ~(RUN - 1), ready = 0;
    double X = run + 0.5, iz = f->zx * X + izr, ax = f->au + (f->ux * X + ur) / iz, ay = f->av + (f->vx * X + vr) / iz;
    Shade near = { 1, 0, 1 }, next = { 1, 0, 1 };
    u32 *line = f->out + y * f->W; const u8 *noise = dither + ((y & 63) << 6);

    for (; run <= x1; run += RUN) {
      const double Xe = run + RUN + 0.5, ize = f->zx * Xe + izr, re = 1 / ize, bx = f->au + (f->ux * Xe + ur) * re, by = f->av + (f->vx * Xe + vr) * re;
      const double iz0 = iz, px0 = ax, py0 = ay, dxr = (bx - ax) / RUN, dyr = (by - ay) / RUN;
      iz = ize; ax = bx; ay = by;
      if (iz0 <= 0 || ize <= 0) { ready = 0; continue; }
      const i32 from = imax(0, x0 - run), to = imin(RUN, x1 - run + 1);

      /* How far a step right and a step down move across the plane. */
      const double izm = (iz0 + ize) * 0.5, rm = 1 / izm, Xm = run + RUN / 2 + 0.5, gu = (f->ux * Xm + ur) * rm, gv = (f->vx * Xm + vr) * rm;
      const double uxx = (f->ux - gu * f->zx) * rm, vxx = (f->vx - gv * f->zx) * rm, uyy = (f->uy - gu * f->zy) * rm, vyy = (f->vy - gv * f->zy) * rm;
      const double coc = f->blur * absd(1 - f->focus * izm) + f->soft;

      /* Edge coverage. */
      const double e = root(fmax2(uxx * uxx + uyy * uyy, vxx * vxx + vyy * vyy)) * (1 + coc) + 1e-4, qx1 = bx - dxr, qy1 = by - dyr;
      const double lx = fmin2(px0, qx1), hx = fmax2(px0, qx1), ly = fmin2(py0, qy1), hy = fmax2(py0, qy1);
      if (hx < -e || lx > w + e || hy < -e || ly > h + e) { ready = 0; continue; }
      const i32 solid = (lx >= e && hx <= w - e && ly >= r + e && hy <= h - r - e) || (lx >= r + e && hx <= w - r - e && ly >= e && hy <= h - e);
      i32 any = solid, full = solid && !f->cuts;
      if (!solid) for (i32 i = from; i < to; i++) {
        const double x = px0 + dxr * i, yy = py0 + dyr * i, d = sdRound(x, yy, w, h, r);
        i32 c;
        if (d < -e) c = 256; else if (d > e) c = 0; else {
          /* Direction of the nearest edge, to measure the distance in pixels along it. */
          double qx = absd(x - w / 2) - w / 2 + r, qy = absd(yy - h / 2) - h / 2 + r, nx = 0, ny = 0, v;
          if (coc < 0.6 || (qx > 0 && qy > 0 && r > e)) {
            if (qx > 0 && qy > 0) { double l = hyp(qx, qy); nx = qx / l; ny = qy / l; } else if (qx > qy) nx = 1; else ny = 1;
            if (x < w / 2) nx = -nx;
            if (yy < h / 2) ny = -ny;
            v = clamp01(0.5 - d / fmax2(1e-9, hyp(nx * uxx + ny * vxx, nx * uyy + ny * vyy)) / (coc < 0.6 ? 1 : 2 * coc + 1));
            if (coc >= 0.6) v = v * v * (3 - 2 * v);
          } else { /* Out of focus, both edges near a corner count. */
            double a = clamp01(0.5 - (qx - r) / hyp(uxx, uyy) / (2 * coc + 1)), b = clamp01(0.5 - (qy - r) / hyp(vxx, vyy) / (2 * coc + 1));
            v = a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
          }
          c = round32(v * 256);
        }
        cov[i] = c; any |= c;
      }
      if (!any) { ready = 0; continue; }
      if (f->cuts) {
        any = 0;
        for (i32 i = from; i < to; i++) {
          const double x = px0 + dxr * i, yy = py0 + dyr * i;
          if (solid) cov[i] = 256;
          for (i32 c = 0; c < f->cuts; c++) if (f->cut[c][0] * x + f->cut[c][1] * yy + f->cut[c][2] < 0) { cov[i] = 0; break; }
          any |= cov[i];
        }
        if (!any) { ready = 0; continue; }
      }
      /* The next run starts where this one ends, so its light is worked out only once. */
      if (f->lit) { near = ready ? next : shadeAt(f, px0, py0); next = shadeAt(f, bx, by); ready = 1; }

      /* Picture. */
      if (f->levels) {
        const double aU = uxx * sx, aV = vxx * sy, bU = uyy * sx, bV = vyy * sy, la = hyp(aU, aV), lb = hyp(bU, bV), small = fmin2(la, lb), large = fmax2(la, lb), radius = coc > 0 ? coc * root(la * lb) : 0;
        i32 count = 4, level = 0, round = 0; double reach;
        /* One picture size serves spreads from SHARP to twice that; near the end of the range the next one is mixed in. */
        if (radius > large * 0.9) { round = 1; count = imin(f->probes * 4, radius > large * 2 ? 16 : 8); reach = radius * (count == 16 ? 1.05 : 1.4); }
        else reach = fmax2(small, large / 3);
        double q = reach / SHARP;
        while (q >= 2 && level < f->levels - 1) { q /= 2; level++; }
        const i32 mix = q > 1.6 && level < f->levels - 1 ? round32(fmin2(1, (q - 1.6) / 0.4) * 256) : 0;
        for (i32 pass = 0; pass < (mix ? 2 : 1); pass++) {
          const double k = 1.0 / (1 << (level + pass)), U = ((f->ox + px0 * sx) * k - 0.5) * 65536, V = ((f->oy + py0 * sy) * k - 0.5) * 65536, K = k * 65536;
          v128_t *into = pass ? far : acc; i32 c = 0;
          if (round) for (; c < count; c++) { double dx = disc[count][c][0] * coc, dy = disc[count][c][1] * coc; off[c][0] = (aU * dx + bU * dy) * K; off[c][1] = (aV * dx + bV * dy) * K; }
          else {
            /* Reads along each side of the pixel. n even reads over a width of 1 spread by sqrt((n*n-1)/12)/n; they are placed so that the total equals the pixel's own spread. */
            const double ta = (radius > 0 ? root(la * la + 4 * radius * radius) : la) * k, tb = (radius > 0 ? root(lb * lb + 4 * radius * radius) : lb) * k;
            const i32 na = ta <= 1.01 || f->probes < 2 ? 1 : ta < 2.9 || f->probes < 4 ? 2 : 4, nb = tb <= 1.01 || f->probes < 2 ? 1 : tb < 2.9 || f->probes < 4 ? 2 : 4;
            const double wa = na > 1 ? root(ta * ta - 1) / la * 65536 * (na == 2 ? 1.1547 : 1.0328) : 0, wb = nb > 1 ? root(tb * tb - 1) / lb * 65536 * (nb == 2 ? 1.1547 : 1.0328) : 0;
            for (i32 j = 0; j < nb; j++) for (i32 i = 0; i < na; i++, c++) { double a = ((i + 0.5) / na - 0.5) * wa, b = ((j + 0.5) / nb - 0.5) * wb; off[c][0] = aU * a + bU * b; off[c][1] = aV * a + bV * b; }
          }
          for (i32 i = from; i < to; i++) into[i] = wasm_i64x2_splat(0);
          gather(f->level + level + pass, U, V, dxr * sx * K, dyr * sy * K, c, (const double(*)[2])off, from, to, into);
          if (c > 1) { const i32 shift = __builtin_ctz(c); const v128_t half = wasm_i16x8_splat(1 << (shift - 1)); for (i32 i = from; i < to; i++) into[i] = wasm_u16x8_shr(wasm_i16x8_add(into[i], half), shift); }
        }
        if (mix) { const v128_t ka = wasm_i16x8_splat(256 - mix), kb = wasm_i16x8_splat(mix), half = wasm_i16x8_splat(128); for (i32 i = from; i < to; i++) acc[i] = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(wasm_i16x8_mul(acc[i], ka), wasm_i16x8_mul(far[i], kb)), half), 8); }
      } else for (i32 i = from; i < to; i++) acc[i] = flat;

      /* Light and compositing. */
      const i32 plain = !f->lit || (near.m >= 0.9999 && next.m >= 0.9999 && near.s <= 0.0005 && next.s <= 0.0005), faded = f->lit && (near.a < 0.999 || next.a < 0.999);
      const double m0 = near.m * 65536, dm = (next.m - near.m) * 65536 / RUN, s0 = near.s * 65536, ds = (next.s - near.s) * 65536 / RUN, da = (next.a - near.a) / RUN;
      for (i32 i = from; i < to; i++) {
        v128_t c = acc[i];
        if (!plain) {
          const i32 d = noise[(run + i) & 63], M = imin(256, (i32)(m0 + dm * i + d) >> 8), S = imax(0, (i32)(s0 + ds * i + d) >> 8);
          if (M < 256) c = scale(c, wasm_i16x8_make(M, M, M, 256, 0, 0, 0, 0));
          if (S > 0) { const i32 al = wasm_u16x8_extract_lane(c, 3), sa = (S * (al + (al >> 7))) >> 8, g = 256 - S; c = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_add(wasm_i16x8_mul(c, wasm_i16x8_make(g, g, g, 256, 0, 0, 0, 0)), wasm_i16x8_mul(tint, wasm_i16x8_splat(sa))), wasm_i16x8_splat(128)), 8); }
        }
        i32 k = full ? whole : (cov[i] * whole) >> 8;
        if (faded) k = (i32)(k * fmax2(0, near.a + da * i));
        if (k <= 0) continue;
        /* Rounding up or down by the noise pattern keeps faint, wide gradients from showing steps. */
        const v128_t up = wasm_i16x8_splat(noise[(run + i) & 63]);
        if (k < 256) c = wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_mul(c, wasm_i16x8_splat(k)), up), 8);
        const i32 al = wasm_u16x8_extract_lane(c, 3);
        if (!al) continue;
        u32 *o = line + run + i;
        if (al < 255) c = wasm_i16x8_add(c, wasm_u16x8_shr(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(o)), wasm_i16x8_splat(256 - (al + (al >> 7)))), up), 8));
        wasm_v128_store32_lane(o, wasm_u8x16_narrow_i16x8(c, c), 0);
      }
    }
  }
}

/* ───────────── shadows ───────────── */

typedef struct { const float *a; i32 nx, ny; double cell, pad; } Soft;
static double readSoft(const Soft *l, double x, double y) {
  const double u = (x + l->pad) / l->cell, v = (y + l->pad) / l->cell;
  if (!(u > 0 && v > 0 && u < l->nx - 1.001 && v < l->ny - 1.001)) return 0;
  const i32 i = (i32)u, j = (i32)v; const double fx = u - i, fy = v - j; const float *a = l->a + j * l->nx + i;
  return (a[0] * (1 - fx) + a[1] * fx) * (1 - fy) + (a[l->nx] * (1 - fx) + a[l->nx + 1] * fx) * fy;
}
/* Softness doubles from one copy to the next; between two, both are read. */
static double cover(const Soft *l, i32 n, double ratio, double x, double y) {
  i32 i = 0;
  while (ratio >= 2 && i < n - 1) { ratio *= 0.5; i++; }
  const double t = i < n - 1 ? fmax2(0, ratio - 1) : 0, a = readSoft(l + i, x, y);
  return t > 0.01 ? a * (1 - t) + readSoft(l + i + 1, x, y) * t : a;
}
/*
 * Takes one caster's share of light away from a grid over a surface. With `sun` the line of sight runs to the lamp, and
 * distance along it sets the softness; without, it runs straight up from the surface and the effect fades with height.
 */
API(shadow) void shadow(const double *p) {
  float *grid = (float *)(u32)p[0]; const i32 nx = p[1], x0 = p[2], y0 = p[3], x1 = p[4], y1 = p[5], sun = p[6]; const double cell = p[7], *o = p + 8, *u = p + 11, *v = p + 14, *on = p + 17, *lamp = p + 20;
  const double *fo = p + 23, *fu = p + 26, *fv = p + 29, *fn = p + 32, size = p[35], sigma = p[36], opacity = p[37], fall = p[38]; const i32 levels = p[39]; Soft soft[16];
  for (i32 i = 0; i < levels; i++) { const double *q = p + 40 + i * 5; soft[i].a = (const float *)(u32)q[0]; soft[i].nx = q[1]; soft[i].ny = q[2]; soft[i].cell = q[3]; soft[i].pad = q[4]; }
  const double ramp = 1 / (sigma * 5 + 3);
  for (i32 j = y0; j <= y1; j++) for (i32 i = x0; i <= x1; i++) {
    double q[3], d[3], den = 0, num = 0, l2 = 0;
    for (i32 k = 0; k < 3; k++) { q[k] = o[k] + u[k] * i * cell + v[k] * j * cell; d[k] = sun ? lamp[k] - q[k] : on[k]; den += d[k] * fn[k]; num += (fo[k] - q[k]) * fn[k]; l2 += d[k] * d[k]; }
    if (absd(den) < 1e-6) continue;
    const double t = num / den;
    if (t <= 0 || (sun && t >= 1)) continue;
    const double far = t * root(l2); double x = 0, y = 0;
    for (i32 k = 0; k < 3; k++) { const double h = q[k] + d[k] * t - fo[k]; x += h * fu[k]; y += h * fv[k]; }
    const double a = cover(soft, levels, (far * size + sigma) / sigma, x, y);
    if (a <= 0.002) continue;
    const double r = fmin2(1, far * ramp);
    grid[j * nx + i] *= 1 - a * opacity * r * r * (3 - 2 * r) / (sun ? 1 : 1 + far * fall);
  }
}

/* ───────────── the room ───────────── */

/* Linear light 0-1 to sRGB 0-255; the table has 4096 steps along the square root. */
static double toSrgb(const float *t, double v) { double x = root(clamp01(v)) * 4096; i32 i = (i32)x; return t[i] + (t[i + 1] - t[i]) * (x - i); }
/* Lamp light arriving at a point of the room: 1 in the middle of the set for a lamp of power 1. Bends over instead of clipping. */
static void pool(const double *lamp, i32 n, const double *p, const double *nrm, double *out) {
  out[0] = out[1] = out[2] = 0;
  for (i32 i = 0; i < n; i++, lamp += 8) {
    double d[3] = { lamp[0] - p[0], lamp[1] - p[1], lamp[2] - p[2] }, q = fmax2(1, d[0] * d[0] + d[1] * d[1] + d[2] * d[2]), c = d[0] * nrm[0] + d[1] * nrm[1] + d[2] * nrm[2];
    if (c <= 0) continue;
    double g = lamp[3] * c / root(q) * lamp[4] / q; g = g / (1 + g * 0.22);
    out[0] += g * lamp[5]; out[1] += g * lamp[6]; out[2] += g * lamp[7];
  }
}

/* ───────────── sides of solid bodies ───────────── */

/* The dim studio that shiny edges reflect: darker below, a soft strip overhead, two at the sides, and the lamps themselves. */
static void studio(double ambient, const double *lamp, i32 n, const double *d, double *out) {
  const double up = d[1] * 0.5 + 0.5, a = clamp01(1 - absd(d[1] - 0.62) / 0.3), b = clamp01(1 - absd(absd(d[0]) - 0.86) / 0.2);
  const double base = ambient * (0.1 + 0.4 * up * up) + (a * a * (3 - 2 * a) * 0.5 + b * b * (3 - 2 * b) * 0.32) * fmin2(1, ambient + 0.4);
  out[0] = out[1] = out[2] = base;
  for (i32 i = 0; i < n; i++, lamp += 8) {
    const double l = root(lamp[4]), c = fmax2(0, (d[0] * lamp[0] + d[1] * lamp[1] + d[2] * lamp[2]) / l), c2 = c * c, c4 = c2 * c2, g = lamp[3] * (0.9 * c4 * c4 * c4 + 0.12 * c);
    for (i32 k = 0; k < 3; k++) out[k] += g * lamp[5 + k];
  }
}
/* Light arriving on a dull surface. */
static void wash(double ambient, const double *lamp, i32 n, const double *nrm, double *out) {
  out[0] = out[1] = out[2] = ambient * (0.7 + 0.3 * nrm[1]);
  for (i32 i = 0; i < n; i++, lamp += 8) { const double g = lamp[3] * fmax2(0, (nrm[0] * lamp[0] + nrm[1] * lamp[1] + nrm[2] * lamp[2]) / root(lamp[4])); for (i32 k = 0; k < 3; k++) out[k] += g * lamp[5 + k]; }
}
/* Mean of (1 - t / rim)^2, zero beyond the rim, for depths t from a to b. */
static double rimShare(double a, double b, double rim) {
  const double p = fmax2(0, 1 - a / rim), q = fmax2(0, 1 - b / rim);
  return b - a < rim * 1e-3 ? p * p : rim / 3 * (p * p * p - q * q * q) / (b - a);
}
/*
 * The visible edge of a rounded slab (and its back, seen from behind). Each line of sight is cut off by the slab's front and
 * back planes; between the two it is a straight line over the outline, which it either misses or enters somewhere.
 */
API(sides) void sides(const double *p) {
  u32 *out = (u32 *)(u32)p[0]; const i32 W = p[1], H = p[2]; const double *a = p + 3, *b = p + 14; /* front and back maps */
  const double w = p[25], h = p[26], r = p[27], thick = p[28], sign = p[29], opacity = p[30], focal = p[31], metal = p[32], ambient = p[33], *base = p + 34, *o = p + 37, *u = p + 40, *v = p + 43, *nz3 = p + 46, *d0 = p + 49, *dx3 = p + 52, *dy3 = p + 55;
  const double floorY = p[58], fade = p[59]; const float *srgb = (const float *)(u32)p[60]; const i32 lamps = p[61]; const double *lamp = p + 62, *rest = lamp + lamps * 8;
  const i32 hull = rest[0]; const double *pts = rest + 1; const i32 inner = pts[hull * 2]; const double *in = pts + hull * 2 + 1;
  double top = 1e18, bottom = -1e18;
  for (i32 i = 0; i < hull; i++) { top = fmin2(top, pts[i * 2 + 1]); bottom = fmax2(bottom, pts[i * 2 + 1]); }
  for (i32 y = (i32)fmax2(0, __builtin_floor(top) - 1), ye = (i32)fmin2(H - 1, __builtin_ceil(bottom) + 1); y <= ye; y++) {
    double xa = 1e18, xb = -1e18, sa = 1e18, sb = -1e18; const double Y = y + 0.5;
    for (i32 i = 0; i < hull; i++) {
      const double *q = pts + i * 2, *s = pts + (i + 1 == hull ? 0 : i + 1) * 2, lo = fmax2(fmin2(q[1], s[1]), y - 1), hi = fmin2(fmax2(q[1], s[1]), y + 2);
      if (hi < lo) continue;
      const double k = absd(s[1] - q[1]) < 1e-9 ? 0 : (s[0] - q[0]) / (s[1] - q[1]), e0 = q[0] + k * (lo - q[1]), e1 = k ? q[0] + k * (hi - q[1]) : s[0];
      xa = fmin2(xa, fmin2(e0, e1)); xb = fmax2(xb, fmax2(e0, e1));
    }
    /* The middle of the front face covers its own part of the body: no need to look there. */
    for (i32 i = 0; i < inner; i++) { const double *q = in + i * 2, *s = in + (i + 1 == inner ? 0 : i + 1) * 2; if ((q[1] > Y) != (s[1] > Y)) { const double x = q[0] + (s[0] - q[0]) * (Y - q[1]) / (s[1] - q[1]); sa = fmin2(sa, x); sb = fmax2(sb, x); } }
    if (xa > xb) continue;
    for (i32 x = (i32)fmax2(0, __builtin_floor(xa) - 1), xe = (i32)fmin2(W - 1, __builtin_ceil(xb) + 1); x <= xe; x++) {
      if (x > sa + 1 && x < sb - 1) x = (i32)sb;
      const double X = x + 0.5, ia = a[0] * X + a[1] * Y + a[2], ib = b[0] * X + b[1] * Y + b[2];
      if (ia <= 0 || ib <= 0) continue;
      const double ax = a[3] + (a[4] * X + a[5] * Y + a[6]) / ia, ay = a[7] + (a[8] * X + a[9] * Y + a[10]) / ia, bx = b[3] + (b[4] * X + b[5] * Y + b[6]) / ib, by = b[7] + (b[8] * X + b[9] * Y + b[10]) / ib;
      const double da = sdRound(ax, ay, w, h, r), per = 1 / (ia * focal);
      double c = 1, at = 0;
      if (da < -per * 2.5) { if (sign > 0) continue; }
      else {
        double lo = 0, hi = 1;
        for (i32 i = 0; i < 9; i++) { const double q = lo + (hi - lo) / 3, s = hi - (hi - lo) / 3; if (sdRound(ax + (bx - ax) * q, ay + (by - ay) * q, w, h, r) < sdRound(ax + (bx - ax) * s, ay + (by - ay) * s, w, h, r)) hi = s; else lo = q; }
        double t = (lo + hi) / 2; const double db = sdRound(bx, by, w, h, r), dt = sdRound(ax + (bx - ax) * t, ay + (by - ay) * t, w, h, r), least = fmin2(da, fmin2(db, dt));
        if (db <= dt) t = 1;
        c = clamp01(0.5 - least / per);
        if (c <= 0) continue;
        double from = 0; at = da <= 0 ? 0 : t;
        if (da > 0 && least < 0) for (i32 i = 0; i < 9; i++) { const double q = (from + at) / 2; if (sdRound(ax + (bx - ax) * q, ay + (by - ay) * q, w, h, r) > 0) from = q; else at = q; }
      }
      const double px = ax + (bx - ax) * at, py = ay + (by - ay) * at, deep = at * thick, behindFront = sign > 0 ? deep : thick - deep;
      double k = c * opacity;
      if (fade > 0) { const double under = floorY - (o[1] + u[1] * px + v[1] * py - nz3[1] * behindFront); if (under < 0) continue; const double q = fmax2(0, 1 - under / fade); k *= q * q; }
      if (k <= 0.003) continue;
      /* Which way the edge faces here, rolling over towards the faces at both rims. */
      const double qx = absd(px - w / 2) - w / 2 + r, qy = absd(py - h / 2) - h / 2 + r; double nx = 0, ny = 0;
      if (qx > 0 && qy > 0) { const double l = fmax2(1e-9, hyp(qx, qy)); nx = qx / l; ny = qy / l; } else if (qx > qy) nx = 1; else ny = 1;
      if (px < w / 2) nx = -nx;
      if (py < h / 2) ny = -ny;
      /* Averaged over the depth this pixel covers: the rim is often thinner than a pixel and would sparkle. */
      const double rim = fmin2(thick * 0.32, 7), span = fmin2(thick, thick * per / fmax2(1e-6, absd((bx - ax) * nx + (by - ay) * ny))), z0 = fmax2(0, deep - span / 2), z1 = fmin2(thick, deep + span / 2);
      const double z = da < -per ? 1 : (rimShare(z0, z1, rim) - rimShare(thick - z1, thick - z0, rim)) * 0.85, flat = root(fmax2(0, 1 - z * z));
      double n[3], d[3], ref[3], la[3], lb[3], dn = 0;
      for (i32 i = 0; i < 3; i++) { n[i] = (u[i] * nx + v[i] * ny) * flat + nz3[i] * z * sign; d[i] = d0[i] + dx3[i] * X + dy3[i] * Y; }
      const double dl = 1 / root(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
      for (i32 i = 0; i < 3; i++) { d[i] *= dl; dn += d[i] * n[i]; }
      for (i32 i = 0; i < 3; i++) ref[i] = d[i] - 2 * dn * n[i];
      studio(ambient, lamp, lamps, ref, la);
      wash(ambient, lamp, lamps, n, lb);
      double g = 1 - fmin2(1, absd(dn)); g *= g; g *= g;
      const double noise = dither[((y & 63) << 6) | (x & 63)] / 256.0; const i32 al = round32(k * 255); u32 *t = out + y * W + x, was = *t, now = 0;
      for (i32 i = 0; i < 4; i++) {
        i32 q = al;
        if (i < 3) q = imin(al, (i32)(toSrgb(srgb, metal * la[i] * (base[i] * 1.5 + 0.35 * g) + (1 - metal) * (base[i] * fmin2(1.05, lb[i]) + 0.03 * la[i])) * k + noise));
        now |= (u32)imin(255, q + round32(((was >> (i * 8)) & 255) * (1 - k))) << (i * 8);
      }
      *t = now;
    }
  }
}

/* Fills a grid (one cell every four pixels) with the colour of the backdrop and the floor it curves into. */
API(room) void room(const double *p) {
  float *cell = (float *)(u32)p[0]; const i32 nx = p[1], ny = p[2], hasBg = p[3], hasGround = p[4], lit = p[5], onF = p[6];
  const double fy = p[7], reflect = p[8], R = p[9], *bg = p + 10, *ground = p + 13, *eye = p + 16, *d0 = p + 19, *du = p + 22, *dv = p + 25;
  const float *shadow = (const float *)(u32)p[28], *srgb = (const float *)(u32)p[35]; const i32 snx = p[29], sny = p[30]; const double scell = p[31], sx = p[32], sz = p[33], bounce = p[34];
  const i32 lamps = p[36]; const double *lamp = p + 37, up[3] = { 0, 1, 0 };
  for (i32 j = 0; j < ny; j++) for (i32 i = 0; i < nx; i++, cell += 4) {
    const double d[3] = { d0[0] + du[0] * i + dv[0] * j, d0[1] + du[1] * i + dv[1] * j, d0[2] + du[2] * i + dv[2] * j };
    double floor = 0, left = 1, flat[3] = { 0, 0, 0 }, wall[3] = { bg[0], bg[1], bg[2] }, E[3];
    if (onF && d[1] < -1e-5 && eye[1] > fy) {
      const double t = (fy - eye[1]) / d[1], q[3] = { eye[0] + d[0] * t, fy, eye[2] + d[2] * t }, s = clamp01((1 - hyp(q[0], q[2]) / R) / 0.62);
      floor = s * s * (3 - 2 * s);
      if (floor > 0.001) {
        const double x = q[0] - sx, z = q[2] - sz;
        if (shadow && x > 0 && z > 0 && x < (snx - 2) * scell && z < (sny - 2) * scell) left = lightLeft(shadow, snx, sny, scell, x, z);
        if (hasGround) {
          double gloss = 0;
          pool(lamp, lamps, q, up, E);
          if (reflect > 0) {
            double v[3] = { eye[0] - q[0], eye[1] - q[1], eye[2] - q[2] }, vl = 1 / root(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
            for (i32 l = 0; l < lamps; l++) {
              const double *a = lamp + l * 8; double b[3] = { a[0] - q[0], a[1] - q[1], a[2] - q[2] }, bl = 1 / root(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]), h[3] = { v[0] * vl + b[0] * bl, v[1] * vl + b[1] * bl, v[2] * vl + b[2] * bl };
              if (h[1] <= 0) continue;
              double c = h[1] * h[1] / (h[0] * h[0] + h[1] * h[1] + h[2] * h[2]), c4 = c * c * c * c;
              gloss += a[3] * reflect * 0.05 * c4 * c4 * c4;
            }
          }
          for (i32 k = 0; k < 3; k++) flat[k] = lit ? ground[k] * (0.45 + 0.75 * E[k]) * left + gloss * left : ground[k] * left;
        }
      }
    }
    if (!hasBg) { cell[0] = cell[1] = cell[2] = 0; cell[3] = (1 - left) * floor * 255; continue; }
    if (lit && floor < 0.999) {
      /* Far side of a dome around the set. */
      const double b = eye[0] * d[0] + eye[1] * d[1] + eye[2] * d[2], a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], c = eye[0] * eye[0] + eye[1] * eye[1] + eye[2] * eye[2] - R * R, q = b * b - a * c, t = q > 0 ? (-b + root(q)) / a : R;
      const double w[3] = { eye[0] + d[0] * t, eye[1] + d[1] * t, eye[2] + d[2] * t }, l = -1 / fmax2(1, root(w[0] * w[0] + w[1] * w[1] + w[2] * w[2])), in[3] = { w[0] * l, w[1] * l, w[2] * l };
      pool(lamp, lamps, w, in, E);
      for (i32 k = 0; k < 3; k++) wall[k] = bg[k] * (0.5 + 1.25 * E[k]) + bounce * E[k];
    }
    for (i32 k = 0; k < 3; k++) cell[k] = toSrgb(srgb, wall[k] + (flat[k] - wall[k]) * floor);
    cell[3] = 255;
  }
}

/* ───────────── whole-picture steps ───────────── */

/* Enlarges a grid of colours (0-255, one every four pixels, nx per row) over the picture, with noise that hides colour steps. */
API(enlarge) void enlarge(const float *c, i32 nx, u32 *out, i32 W, i32 H, i32 solid) {
  for (i32 y = 0; y < H; y++) {
    const float v = (y + 0.5f) / 4; const i32 j = (i32)v; const v128_t t = wasm_f32x4_splat((v - j) * 256), s = wasm_f32x4_splat((1 - (v - j)) * 256);
    const float *a = c + j * nx * 4, *b = a + nx * 4; const u8 *noise = dither + ((y & 63) << 6); const u32 shift = (u32)y * 2654435761u >> 22; /* another part of the texture in every row */ u32 *o = out + y * W;
    v128_t left = wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(a), s), wasm_f32x4_mul(wasm_v128_load(b), t));
    for (i32 x = 0; x < W; x += 4) {
      a += 4; b += 4;
      const v128_t right = wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(a), s), wasm_f32x4_mul(wasm_v128_load(b), t)), step = wasm_f32x4_mul(wasm_f32x4_sub(right, left), wasm_f32x4_splat(0.25f));
      v128_t at = wasm_f32x4_add(left, wasm_f32x4_mul(step, wasm_f32x4_splat(0.5f)));
      for (i32 i = 0; i < 4 && x + i < W; i++, at = wasm_f32x4_add(at, step)) { v128_t q = wasm_i32x4_shr(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(at), solid ? wasm_i32x4_load16x4(grain[(x + i + shift) & 1023]) : wasm_i32x4_splat(noise[(x + i) & 63])), 8); q = wasm_i16x8_narrow_i32x4(q, q); o[x + i] = wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(q, q), 0); }
      left = right;
    }
  }
}
/* Softens a picture a little, 1-2-1 in both directions, so that thin bright lines do not break into steps. `spare` holds two rows with room at the ends. */
API(soften) void soften(u32 *s, i32 w, i32 h, u32 *spare) {
  u32 *up = spare + 4, *now = spare + w + 12;
  for (i32 x = -4; x < w + 4; x++) up[x] = 0;
  for (i32 y = 0; y < h; y++) {
    u32 *o = s + y * w; const u32 *down = y + 1 < h ? o + w : o;
    for (i32 x = 0; x + 4 <= w; x += 4) { const v128_t c = wasm_v128_load(o + x), a = wasm_v128_load(up + x); wasm_v128_store(up + x, c); wasm_v128_store(now + x, wasm_u8x16_avgr(wasm_u8x16_avgr(a, wasm_v128_load(down + x)), c)); }
    for (i32 x = w & ~3; x < w; x++) { up[x] = o[x]; now[x] = o[x]; }
    for (i32 i = 1; i <= 4; i++) { now[-i] = now[0]; now[w - 1 + i] = now[w - 1]; }
    for (i32 x = 0; x + 4 <= w; x += 4) wasm_v128_store(o + x, wasm_u8x16_avgr(wasm_u8x16_avgr(wasm_v128_load(now + x - 1), wasm_v128_load(now + x + 1)), wasm_v128_load(now + x)));
  }
}
/* Lays a half-size picture over the full one at strength k/256. */
API(overlay) void overlay(const u32 *s, i32 w, i32 h, u32 *out, i32 W, i32 H, i32 k) {
  const v128_t strength = wasm_i16x8_splat(k);
  for (i32 y = 0; y < H; y++) {
    const i32 j = imax(0, (y - 1) >> 1), fy = y & 1 ? 64 : 192; const u32 *a = s + j * w, *b = s + imin(h - 1, j + 1) * w; u32 *o = out + y * W;
    for (i32 x = 0; x < W; x++) {
      const i32 i = imax(0, (x - 1) >> 1), n = imin(w - 1, i + 1);
      if (!(a[i] | a[n] | b[i] | b[n])) continue;
      const v128_t p = wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(wasm_i32x4_make(a[i], a[n], 0, 0)), weight[x & 1 ? 64 : 192]), q = wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(wasm_i32x4_make(b[i], b[n], 0, 0)), weight[x & 1 ? 64 : 192]);
      v128_t c = wasm_i16x8_mul(wasm_u16x8_shr(wasm_i16x8_add(wasm_i64x2_shuffle(p, q, 0, 2), wasm_i64x2_shuffle(p, q, 1, 3)), 8), weight[fy]);
      c = wasm_u16x8_shr(wasm_i16x8_mul(wasm_u16x8_shr(wasm_i16x8_add(c, wasm_i64x2_shuffle(c, c, 1, 0)), 8), strength), 8);
      const i32 al = wasm_u16x8_extract_lane(c, 3);
      c = wasm_i16x8_add(c, scale(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(o + x)), wasm_i16x8_splat(256 - (al + (al >> 7)))));
      wasm_v128_store32_lane(o + x, wasm_u8x16_narrow_i16x8(c, c), 0);
    }
  }
}
/* Adds a picture to a sum of four 32-bit channels per pixel. `square` sums light instead of values: brightness is close to the square of a pixel's value. */
API(expose) void expose(const u32 *s, i32 n, u32 *sum, i32 square) {
  for (i32 i = 0; i < n; i += 2, sum += 8) {
    v128_t c = wasm_u16x8_load8x8(s + i);
    if (square) c = wasm_i16x8_mul(c, c);
    wasm_v128_store(sum, wasm_i32x4_add(wasm_v128_load(sum), wasm_u32x4_extend_low_u16x8(c)));
    wasm_v128_store(sum + 4, wasm_i32x4_add(wasm_v128_load(sum + 4), wasm_u32x4_extend_high_u16x8(c)));
  }
}
API(develop) void develop(const u32 *sum, i32 n, i32 count, u32 *out, i32 square) {
  const v128_t k = wasm_f32x4_splat(1.0f / count), half = wasm_f32x4_splat(0.5f);
  for (i32 i = 0; i < n; i++, sum += 4) {
    v128_t v = wasm_f32x4_mul(wasm_f32x4_convert_u32x4(wasm_v128_load(sum)), k);
    if (square) v = wasm_f32x4_sqrt(v);
    v = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_add(v, half)); v = wasm_i16x8_narrow_i32x4(v, v);
    out[i] = wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(v, v), 0);
  }
}
