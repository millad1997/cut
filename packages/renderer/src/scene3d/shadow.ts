/**
 * Soft shadows. Every surface that can cast one gets a stack of ever softer copies of its outline. A point on a receiving
 * surface looks towards the light, finds where that line passes the caster, and reads the copy whose softness fits the
 * distance: crisp where things touch, wide and faint where they float. A second read straight up adds contact darkening.
 */
import type { Vec3 } from '@cut/core';
import { add, at3, dot, mulS, sub, sdRound, type Frame } from './math.ts';
import { alloc, open, release } from './kernel.ts';
import type { Texture } from './pixels.ts';

interface Soft { sigma: number; cell: number; pad: number; nx: number; ny: number; a: Float32Array }
/** `at` holds the address of each copy. */
export interface Mask { levels: Soft[]; at: number[]; sigma0: number; blocks: number[] }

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
  const long = Math.max(w, h), sigma0 = Math.max(0.6, long / 130), cell = sigma0 * 0.7, nx = Math.ceil(w / cell) + 3, ny = Math.ceil(h / cell) + 3, a = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i - 1) * cell, y = (j - 1) * cell, c = Math.min(1, Math.max(0, 0.5 - sdRound(x, y, w, h, r) / cell));
    a[j * nx + i] = c > 0 && alpha ? c * alpha(x, y, cell) : c;
  }
  let level = soften({ sigma: 0, cell, pad: cell, nx, ny, a }, sigma0, cell, w, h);
  const levels = [level];
  while (level.sigma < long * 0.55) { level = soften(level, level.sigma * 2, level.cell * 2, w, h); levels.push(level); }
  const at = levels.map((l) => { const b = alloc(l.a.byteLength); open().floats.set(l.a, b / 4); return b; });
  return { levels, at, sigma0, blocks: at };
}
export function textureAlpha(t: Texture, uv: [number, number, number, number]): (x: number, y: number, cell: number) => number {
  const { bytes } = open();
  return (x, y, cell) => {
    const n = Math.min(t.levels.length - 1, Math.max(0, Math.floor(Math.log2(Math.max(1, cell * uv[2]))))), l = t.levels[n], k = 1 / 2 ** n;
    const px = Math.min(l.w - 1, Math.max(0, Math.floor((uv[0] + x * uv[2]) * k))), py = Math.min(l.h - 1, Math.max(0, Math.floor((uv[1] + y * uv[3]) * k)));
    return bytes[l.at + (py * l.w + px) * 4 + 3] / 255;
  };
}
export interface Caster { frame: Frame; mask: Mask; opacity: number; /** Surfaces of one object do not shade each other. */ group: number }
/** Light left, 0–1, on a grid over a surface. `at` is its address. */
export interface ShadowMap { frame: Frame; cell: number; nx: number; ny: number; at: number; blocks: number[] }

/** How much light is left on a grid over `on`, or null when nothing shades it. */
export function shadowMap(on: Frame, casters: Caster[], light: Vec3 | null, o: { size: number; key: number; contact: number; cells: number }): ShadowMap | null {
  const cell = Math.max(1.5, Math.max(on.w, on.h) / o.cells), nx = Math.ceil(on.w / cell) + 2, ny = Math.ceil(on.h / cell) + 2, k = open(), blank = () => { const at = alloc(nx * ny * 4); k.floats.fill(1, at / 4, at / 4 + nx * ny); return at; };
  let key = 0, near = 0;
  for (const c of casters) {
    const f = c.frame, corners = [at3(f, 0, 0), at3(f, f.w, 0), at3(f, f.w, f.h), at3(f, 0, f.h)], sigma = c.mask.sigma0, heights = corners.map((p) => dot(sub(p, on.o), on.n)), high = Math.max(...heights);
    if (high < 0.4 || c.opacity <= 0.01) continue;
    /** The part of the grid this caster can touch, given where its corners land. */
    const darken = (land: Vec3[], margin: number, sun: boolean) => {
      const us = land.map((p) => dot(sub(p, on.o), on.u)), vs = land.map((p) => dot(sub(p, on.o), on.v));
      const x0 = Math.max(0, Math.floor((Math.min(...us) - margin) / cell)), x1 = Math.min(nx - 1, Math.ceil((Math.max(...us) + margin) / cell)), y0 = Math.max(0, Math.floor((Math.min(...vs) - margin) / cell)), y1 = Math.min(ny - 1, Math.ceil((Math.max(...vs) + margin) / cell));
      if (x1 < x0 || y1 < y0) return;
      const grid = sun ? (key ||= blank()) : (near ||= blank());
      k.doubles.set([
        grid, nx, x0, y0, x1, y1, sun ? 1 : 0, cell, ...on.o, ...on.u, ...on.v, ...on.n, ...(light ?? [0, 0, 0]), ...f.o, ...f.u, ...f.v, ...f.n, sun ? o.size : 0.7, sigma, c.opacity, 1 / (Math.max(f.w, f.h) * 0.3),
        c.mask.levels.length, ...c.mask.levels.flatMap((l, i) => [c.mask.at[i], l.nx, l.ny, l.cell, l.pad]),
      ], k.params / 8);
      k.shadow(k.params);
    };
    if (light && o.key > 0 && dot(sub(light, on.o), on.n) > high) darken(corners.map((p, i) => { const d = sub(p, light); return heights[i] <= 0 ? p : add(light, mulS(d, dot(sub(on.o, light), on.n) / dot(d, on.n))); }), 3 * (high * o.size * 1.6 + sigma), true);
    if (o.contact > 0 && Math.abs(dot(on.n, f.n)) > 0.05) darken(corners, 2.8 * (high * 0.7 + sigma), false);
  }
  if (!key && !near) return null;
  const at = key || near, out = k.floats.subarray(at / 4, at / 4 + nx * ny), other = key && near ? k.floats.subarray(near / 4, near / 4 + nx * ny) : null;
  for (let i = 0; i < out.length; i++) { const a = key ? out[i] : 1, b = key ? (other ? other[i] : 1) : out[i]; out[i] = (1 - o.key * (1 - a)) * (1 - o.contact * (1 - b)); }
  if (key && near) release(near);
  return { frame: on, cell, nx, ny, at, blocks: [at] };
}
