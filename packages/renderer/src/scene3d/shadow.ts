/**
 * Soft shadows. Every surface that can cast one gets a stack of ever softer copies of its outline. A point on a receiving
 * surface looks towards the light, finds where that line passes the caster, and reads the copy whose softness fits the
 * distance: crisp where things touch, wide and faint where they float. A second read straight up adds contact darkening.
 */
import type { Vec3 } from '@cut/core';
import { add, at3, dot, len, mulS, sub, sdRound, type Frame } from './math.ts';
import type { Texture } from './pixels.ts';

interface Soft { sigma: number; cell: number; pad: number; nx: number; ny: number; a: Float32Array }
export interface Mask { levels: Soft[]; sigma0: number; bytes: number }

const kernel = (sigma: number, cell: number): Float64Array => { const r = Math.max(1, Math.ceil((sigma * 3) / cell)), k = new Float64Array(r * 2 + 1); let s = 0; for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-((i * cell) ** 2) / (2 * sigma * sigma)); return k.map((v) => v / s); };
/** Blurs `from` and reads it out on a new grid. */
function soften(from: Soft, sigma: number, cell: number, w: number, h: number): Soft {
  const add2 = Math.sqrt(Math.max(1e-6, sigma * sigma - from.sigma * from.sigma)), pad = sigma * 2.8, nx = Math.ceil((w + pad * 2) / cell) + 1, ny = Math.ceil((h + pad * 2) / cell) + 1;
  const k = kernel(add2, from.cell), r = (k.length - 1) / 2, tmp = new Float32Array(nx * from.ny), a = new Float32Array(nx * ny);
  const spread = (src: Float32Array, dst: Float32Array, n: number, count: number, lines: number, sStep: number, sLine: number, dStep: number, dLine: number) => {
    for (let i = 0; i < n; i++) {
      const at = (i * cell - pad + from.pad) / from.cell, base = Math.floor(at), t = at - base;
      for (let line = 0; line < lines; line++) {
        let s = 0;
        for (let j = -r; j <= r + 1; j++) { const q = base + j; if (q < 0 || q >= count) continue; s += src[line * sLine + q * sStep] * ((j <= r ? k[j + r] * (1 - t) : 0) + (j > -r ? k[j + r - 1] * t : 0)); }
        dst[line * dLine + i * dStep] = s;
      }
    }
  };
  spread(from.a, tmp, nx, from.nx, from.ny, 1, from.nx, 1, nx);
  spread(tmp, a, ny, from.ny, nx, nx, 1, nx, 1);
  return { sigma, cell, pad, nx, ny, a };
}
/** `alpha` reads the picture's own transparency; without it the outline is a filled rounded rectangle. */
export function makeMask(w: number, h: number, r: number, alpha: ((x: number, y: number, cell: number) => number) | null): Mask {
  const long = Math.max(w, h), sigma0 = Math.max(0.6, long / 180), cell = sigma0 * 0.7, nx = Math.ceil(w / cell) + 3, ny = Math.ceil(h / cell) + 3, a = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i - 1) * cell, y = (j - 1) * cell, c = Math.min(1, Math.max(0, 0.5 - sdRound(x, y, w, h, r) / cell));
    a[j * nx + i] = c > 0 && alpha ? c * alpha(x, y, cell) : c;
  }
  let level = soften({ sigma: 0, cell, pad: cell, nx, ny, a }, sigma0, cell, w, h);
  const levels = [level];
  while (level.sigma < long * 0.55) { level = soften(level, level.sigma * 2, level.cell * 2, w, h); levels.push(level); }
  return { levels, sigma0, bytes: levels.reduce((s, l) => s + l.a.byteLength, 0) };
}
export function textureAlpha(t: Texture, uv: [number, number, number, number]): (x: number, y: number, cell: number) => number {
  return (x, y, cell) => {
    const n = Math.min(t.levels.length - 1, Math.max(0, Math.floor(Math.log2(Math.max(1, cell * uv[2]))))), l = t.levels[n], k = 1 / 2 ** n;
    const px = Math.min(l.w - 1, Math.max(0, Math.floor((uv[0] + x * uv[2]) * k))), py = Math.min(l.h - 1, Math.max(0, Math.floor((uv[1] + y * uv[3]) * k)));
    return (l.px[py * l.w + px] >>> 24) / 255;
  };
}
function read(l: Soft, x: number, y: number): number {
  const u = (x + l.pad) / l.cell, v = (y + l.pad) / l.cell;
  if (!(u > 0 && v > 0 && u < l.nx - 1.001 && v < l.ny - 1.001)) return 0;
  const i = u | 0, j = v | 0, fx = u - i, fy = v - j, o = j * l.nx + i, a = l.a;
  return (a[o] * (1 - fx) + a[o + 1] * fx) * (1 - fy) + (a[o + l.nx] * (1 - fx) + a[o + l.nx + 1] * fx) * fy;
}
function cover(m: Mask, sigma: number, x: number, y: number): number {
  const k = Math.min(m.levels.length - 1, Math.max(0, Math.log2(sigma / m.sigma0))), i = k | 0, t = k - i;
  const a = read(m.levels[i], x, y);
  return t > 0.01 ? a * (1 - t) + read(m.levels[i + 1], x, y) * t : a;
}

export interface Caster { frame: Frame; mask: Mask; opacity: number; /** Surfaces of one object do not shade each other. */ group: number }
export interface ShadowMap { frame: Frame; cell: number; nx: number; ny: number; m: Float32Array; bytes: number }

/** How much light is left on a grid over `on`, or null when nothing shades it. */
export function shadowMap(on: Frame, casters: Caster[], light: Vec3 | null, o: { size: number; key: number; contact: number; cells: number }): ShadowMap | null {
  const cell = Math.max(1.5, Math.max(on.w, on.h) / o.cells), nx = Math.ceil(on.w / cell) + 2, ny = Math.ceil(on.h / cell) + 2;
  let key: Float32Array | null = null, near: Float32Array | null = null;
  for (const c of casters) {
    const f = c.frame, corners = [at3(f, 0, 0), at3(f, f.w, 0), at3(f, f.w, f.h), at3(f, 0, f.h)], long = Math.max(f.w, f.h), k0 = c.mask.sigma0;
    const heights = corners.map((p) => dot(sub(p, on.o), on.n)), high = Math.max(...heights);
    if (high < 0.4 || c.opacity <= 0.01) continue;
    /** Grid range that this caster can touch, given where its corners land. */
    const range = (pts: Vec3[], margin: number): [number, number, number, number] | null => {
      const us = pts.map((p) => dot(sub(p, on.o), on.u)), vs = pts.map((p) => dot(sub(p, on.o), on.v));
      const x0 = Math.max(0, Math.floor((Math.min(...us) - margin) / cell)), x1 = Math.min(nx - 1, Math.ceil((Math.max(...us) + margin) / cell)), y0 = Math.max(0, Math.floor((Math.min(...vs) - margin) / cell)), y1 = Math.min(ny - 1, Math.ceil((Math.max(...vs) + margin) / cell));
      return x1 < x0 || y1 < y0 ? null : [x0, y0, x1, y1];
    };
    const ramp = (d: number) => { const t = Math.min(1, d / (k0 * 5 + 3)); return t * t * (3 - 2 * t); };
    if (light && o.key > 0 && dot(sub(light, on.o), on.n) > high) {
      const land = corners.map((p, i) => { const d = sub(p, light), t = dot(sub(on.o, light), on.n) / dot(d, on.n); return heights[i] <= 0 ? p : add(light, mulS(d, t)); });
      const r = range(land, 3 * (high * o.size * 1.6 + k0)), dn = dot(sub(f.o, light), f.n);
      if (r) {
        key ??= new Float32Array(nx * ny).fill(1);
        for (let j = r[1]; j <= r[3]; j++) for (let i = r[0]; i <= r[2]; i++) {
          const p = at3(on, i * cell, j * cell), dir = sub(light, p), den = dot(dir, f.n);
          if (Math.abs(den) < 1e-6) continue;
          const t = (den + dn) / den; // Share of the way to the light at which the caster is met.
          if (t <= 0 || t >= 1) continue;
          const hit = sub(add(p, mulS(dir, t)), f.o), d = t * len(dir), a = cover(c.mask, d * o.size + k0, dot(hit, f.u), dot(hit, f.v));
          if (a > 0.002) key[j * nx + i] *= 1 - a * c.opacity * ramp(d);
        }
      }
    }
    if (o.contact > 0) {
      const r = range(corners, 2.8 * (high * 0.7 + k0)), dn = dot(on.n, f.n);
      if (r && Math.abs(dn) > 0.05) {
        near ??= new Float32Array(nx * ny).fill(1);
        for (let j = r[1]; j <= r[3]; j++) for (let i = r[0]; i <= r[2]; i++) {
          const p = at3(on, i * cell, j * cell), t = dot(sub(f.o, p), f.n) / dn;
          if (t <= 0) continue;
          const hit = sub(add(p, mulS(on.n, t)), f.o), a = cover(c.mask, t * 0.7 + k0, dot(hit, f.u), dot(hit, f.v));
          if (a > 0.002) near[j * nx + i] *= 1 - (a * c.opacity * ramp(t)) / (1 + t / (long * 0.3));
        }
      }
    }
  }
  if (!key && !near) return null;
  const m = new Float32Array(nx * ny);
  for (let i = 0; i < m.length; i++) m[i] = (1 - o.key * (1 - (key ? key[i] : 1))) * (1 - o.contact * (1 - (near ? near[i] : 1)));
  return { frame: on, cell, nx, ny, m, bytes: m.byteLength };
}
export function lightLeft(s: ShadowMap, x: number, y: number): number {
  const u = Math.min(s.nx - 1.001, Math.max(0, x / s.cell)), v = Math.min(s.ny - 1.001, Math.max(0, y / s.cell)), i = u | 0, j = v | 0, fx = u - i, fy = v - j, o = j * s.nx + i, a = s.m;
  return (a[o] * (1 - fx) + a[o + 1] * fx) * (1 - fy) + (a[o + s.nx] * (1 - fx) + a[o + s.nx + 1] * fx) * fy;
}
