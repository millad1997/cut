/*
 * The inner loops of the 3D scene, compiled to WebAssembly with SIMD. The same bytes run in Node and in every browser, so
 * preview and export cannot differ. Rebuild kernel.wasm.ts with `node build.mjs` after changing this file (needs clang with
 * the wasm32 target; nobody else needs it).
 *
 * Pixels are 32-bit RGBA with colour multiplied by alpha. Sizes and positions arrive as doubles in one block, in the order
 * written in ../fill.ts.
 */
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef int i32; typedef unsigned long long u64;
#define API(name) __attribute__((export_name(#name)))
#define RUN 8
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
static double disc[17][16][2]; static v128_t weight[257]; static u8 dither[4096];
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
      const double Xe = run + RUN + 0.5, ize = f->zx * Xe + izr, bx = f->au + (f->ux * Xe + ur) / ize, by = f->av + (f->vx * Xe + vr) / ize;
      const double iz0 = iz, px0 = ax, py0 = ay, dxr = (bx - ax) / RUN, dyr = (by - ay) / RUN;
      iz = ize; ax = bx; ay = by;
      if (iz0 <= 0 || ize <= 0) { ready = 0; continue; }
      const i32 from = imax(0, x0 - run), to = imin(RUN, x1 - run + 1);

      /* How far a step right and a step down move across the plane. */
      const double izm = (iz0 + ize) / 2, Xm = run + RUN / 2 + 0.5, gu = (f->ux * Xm + ur) / izm, gv = (f->vx * Xm + vr) / izm;
      const double uxx = (f->ux - gu * f->zx) / izm, vxx = (f->vx - gv * f->zx) / izm, uyy = (f->uy - gu * f->zy) / izm, vyy = (f->vy - gv * f->zy) / izm;
      const double coc = f->blur * absd(1 - f->focus * izm) + f->soft;

      /* Edge coverage. */
      const double e = fmax2(hyp(uxx, uyy), hyp(vxx, vyy)) * (1 + coc) + 1e-4, qx1 = bx - dxr, qy1 = by - dyr;
      const double lx = fmin2(px0, qx1), hx = fmax2(px0, qx1), ly = fmin2(py0, qy1), hy = fmax2(py0, qy1);
      if (hx < -e || lx > w + e || hy < -e || ly > h + e) { ready = 0; continue; }
      const i32 solid = (lx >= e && hx <= w - e && ly >= r + e && hy <= h - r - e) || (lx >= r + e && hx <= w - r - e && ly >= e && hy <= h - e);
      i32 any = solid, full = solid && !f->cuts;
      if (!solid) for (i32 i = from; i < to; i++) {
        const double x = px0 + dxr * i, yy = py0 + dyr * i, d = sdRound(x, yy, w, h, r);
        i32 c;
        if (d < -e) c = 256; else if (d > e) c = 0; else {
          /* Direction of the nearest edge, to measure the distance in pixels along it. */
          double qx = absd(x - w / 2) - w / 2 + r, qy = absd(yy - h / 2) - h / 2 + r, nx = 0, ny = 0;
          if (qx > 0 && qy > 0) { double l = hyp(qx, qy); nx = qx / l; ny = qy / l; } else if (qx > qy) nx = 1; else ny = 1;
          if (x < w / 2) nx = -nx;
          if (yy < h / 2) ny = -ny;
          double dist = d / fmax2(1e-9, hyp(nx * uxx + ny * vxx, nx * uyy + ny * vyy)), v;
          if (coc < 0.6) v = clamp01(0.5 - dist); else { v = clamp01(0.5 - dist / (2 * coc + 1)); v = v * v * (3 - 2 * v); }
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
        const double aU = uxx * sx, aV = vxx * sy, bU = uyy * sx, bV = vyy * sy, la = hyp(aU, aV), lb = hyp(bU, bV), small = fmin2(la, lb), large = fmax2(la, lb), radius = coc * root(la * lb);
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
            const double ta = root(la * la + 4 * radius * radius) * k, tb = root(lb * lb + 4 * radius * radius) * k;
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
        if (k < 256) c = scale(c, wasm_i16x8_splat(k));
        const i32 al = wasm_u16x8_extract_lane(c, 3);
        if (!al) continue;
        u32 *o = line + run + i;
        if (al < 255) c = wasm_i16x8_add(c, scale(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(o)), wasm_i16x8_splat(256 - (al + (al >> 7)))));
        wasm_v128_store32_lane(o, wasm_u8x16_narrow_i16x8(c, c), 0);
      }
    }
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
          for (i32 k = 0; k < 3; k++) flat[k] = lit ? ground[k] * (0.62 + 0.5 * E[k]) * left + gloss * left : ground[k] * left;
        }
      }
    }
    if (!hasBg) { cell[0] = cell[1] = cell[2] = 0; cell[3] = (1 - left) * floor * 255; continue; }
    if (lit && floor < 0.999) {
      /* Far side of a dome around the set. */
      const double b = eye[0] * d[0] + eye[1] * d[1] + eye[2] * d[2], a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], c = eye[0] * eye[0] + eye[1] * eye[1] + eye[2] * eye[2] - R * R, q = b * b - a * c, t = q > 0 ? (-b + root(q)) / a : R;
      const double w[3] = { eye[0] + d[0] * t, eye[1] + d[1] * t, eye[2] + d[2] * t }, l = -1 / fmax2(1, root(w[0] * w[0] + w[1] * w[1] + w[2] * w[2])), in[3] = { w[0] * l, w[1] * l, w[2] * l };
      pool(lamp, lamps, w, in, E);
      for (i32 k = 0; k < 3; k++) wall[k] = bg[k] * (0.78 + 0.62 * E[k]) + bounce * E[k];
    }
    for (i32 k = 0; k < 3; k++) cell[k] = toSrgb(srgb, wall[k] + (flat[k] - wall[k]) * floor);
    cell[3] = 255;
  }
}

/* ───────────── whole-picture steps ───────────── */

/* Enlarges a grid of colours (0-255, one every four pixels, nx per row) over the picture, with noise that hides colour steps. */
API(enlarge) void enlarge(const float *c, i32 nx, u32 *out, i32 W, i32 H) {
  for (i32 y = 0; y < H; y++) {
    const float v = (y + 0.5f) / 4; const i32 j = (i32)v; const v128_t t = wasm_f32x4_splat((v - j) * 256), s = wasm_f32x4_splat((1 - (v - j)) * 256);
    const float *a = c + j * nx * 4, *b = a + nx * 4; const u8 *noise = dither + ((y & 63) << 6); u32 *o = out + y * W;
    v128_t left = wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(a), s), wasm_f32x4_mul(wasm_v128_load(b), t));
    for (i32 x = 0; x < W; x += 4) {
      a += 4; b += 4;
      const v128_t right = wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(a), s), wasm_f32x4_mul(wasm_v128_load(b), t)), step = wasm_f32x4_mul(wasm_f32x4_sub(right, left), wasm_f32x4_splat(0.25f));
      v128_t at = wasm_f32x4_add(left, wasm_f32x4_mul(step, wasm_f32x4_splat(0.5f)));
      for (i32 i = 0; i < 4 && x + i < W; i++, at = wasm_f32x4_add(at, step)) { v128_t q = wasm_i32x4_shr(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(at), wasm_i32x4_splat(noise[(x + i) & 63])), 8); q = wasm_i16x8_narrow_i32x4(q, q); o[x + i] = wasm_i32x4_extract_lane(wasm_u8x16_narrow_i16x8(q, q), 0); }
      left = right;
    }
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
/* Adds a picture to a sum: solid pictures in linear light (table of 256), others as they are. */
API(expose) void expose(const u32 *s, i32 n, u32 *sum, const u32 *lin) {
  if (lin) for (i32 i = 0; i < n; i++, sum += 3) { u32 c = s[i]; sum[0] += lin[c & 255]; sum[1] += lin[(c >> 8) & 255]; sum[2] += lin[(c >> 16) & 255]; }
  else for (i32 i = 0; i < n; i++, sum += 4) wasm_v128_store(sum, wasm_i32x4_add(wasm_v128_load(sum), wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_i32x4_splat(s[i])))));
}
API(develop) void develop(const u32 *sum, i32 n, i32 count, u32 *out, const u8 *srgb) {
  const u32 half = count >> 1;
  if (srgb) for (i32 i = 0; i < n; i++, sum += 3) out[i] = srgb[(sum[0] + half) / count] | srgb[(sum[1] + half) / count] << 8 | srgb[(sum[2] + half) / count] << 16 | 0xff000000u;
  else for (i32 i = 0; i < n; i++, sum += 4) out[i] = (sum[0] + half) / count | ((sum[1] + half) / count) << 8 | ((sum[2] + half) / count) << 16 | ((sum[3] + half) / count) << 24;
}
