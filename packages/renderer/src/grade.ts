/** Colour grading on 8-bit pixels: input curve per channel → 3×3 matrix → output. Identical in every engine. */
import { context } from './cache.ts';
import { clamp } from './geometry.ts';
import type { Picture } from './media.ts';
import type { Env } from './types.ts';

export type Grade = Partial<Record<string, number>>;

const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Tone curve for one channel, 0..255 in, 0..255 out (unclamped so the matrix can recover highlights). */
function curve(g: Grade, ch: 0 | 1 | 2): Float32Array {
  const v = (k: string, d = 0) => g[k] ?? d;
  const temp = v('temperature'), tint = v('tint');
  const balance = ch === 0 ? 1 + temp * 0.22 + tint * 0.05 : ch === 2 ? 1 - temp * 0.26 + tint * 0.05 : 1 + temp * 0.02 - tint * 0.14;
  const gain = 2 ** v('exposure') * balance, c = v('contrast'), slope = c >= 0 ? 1 + c * 1.2 : 1 + c * 0.75;
  const split = ch === 0 ? v('splitR') : ch === 2 ? v('splitB') : v('splitG');
  const out = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    // Exposure and balance act on light, not on gamma-encoded values.
    let x = ((i / 255) ** 2.2 * gain) ** (1 / 2.2);
    // Roll off instead of clipping when brightening.
    if (gain > 1 && x > 0.8) x = 0.8 + 0.2 * Math.tanh((x - 0.8) / 0.2);
    x += v('shadows') * 0.28 * smooth(0, 0.18, x) * (1 - smooth(0.18, 0.62, x)) + v('highlights') * 0.24 * smooth(0.42, 0.85, x) * (1 - 0.55 * smooth(0.9, 1.05, x));
    if (c > 0) { const s = 1 / (1 + Math.exp(-slope * 4 * (x - 0.5))), lo = 1 / (1 + Math.exp(slope * 2)), hi = 1 / (1 + Math.exp(-slope * 2)); x += ((s - lo) / (hi - lo) - x) * Math.min(1, c * 1.6); }
    else x = 0.5 + (x - 0.5) * slope;
    x = v('lift') * (1 - x) + x * v('gain', 1);
    x = Math.max(0, x) ** (1 / v('gamma', 1));
    x += split * (0.5 - x) * 2 * (1 - Math.abs(x - 0.5));
    out[i] = x * 255;
  }
  return out;
}

/** `amount` blends between the original and the graded picture. */
export function gradePixels(d: Uint8ClampedArray, g: Grade, amount = 1): void {
  const R = curve(g, 0), G = curve(g, 1), B = curve(g, 2), s = g.saturation ?? 1, vib = g.vibrance ?? 0;
  const h = ((g.hue ?? 0) * Math.PI) / 180, cs = Math.cos(h), sn = Math.sin(h);
  // Hue turns around the grey axis with luma preserved; saturation scales the distance from grey.
  const m = [0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928, 0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.14, 0.072 - cs * 0.072 - sn * 0.283, 0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072];
  const turn = h !== 0;
  if (!turn && vib === 0) { gradeFast(d, R, G, B, s, amount); return; }
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = R[d[i]], gg = G[d[i + 1]], b = B[d[i + 2]];
    if (turn) { const x = r, y = gg, z = b; r = m[0] * x + m[1] * y + m[2] * z; gg = m[3] * x + m[4] * y + m[5] * z; b = m[6] * x + m[7] * y + m[8] * z; }
    const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    // Vibrance favours muted colours, which protects skin that is already saturated.
    const k = s * (1 + vib * (1 - Math.min(1, (Math.max(r, gg, b) - Math.min(r, gg, b)) / 160)));
    r = y + (r - y) * k; gg = y + (gg - y) * k; b = y + (b - y) * k;
    d[i] += (r - d[i]) * amount; d[i + 1] += (gg - d[i + 1]) * amount; d[i + 2] += (b - d[i + 2]) * amount;
  }
}

/** Curves and saturation only, which covers nearly every grade: everything folds into integer tables, several times faster. */
function gradeFast(d: Uint8ClampedArray, R: Float32Array, G: Float32Array, B: Float32Array, s: number, amount: number): void {
  const F = 65536, table = (fn: (i: number) => number) => Int32Array.from({ length: 256 }, (_, i) => Math.round(fn(i) * F));
  const own = [R, G, B].map((c) => table((i) => c[i] * s * amount + i * (1 - amount))), rest = (1 - s) * amount;
  const [r1, g1, b1] = own, yr = table((i) => 0.2126 * R[i] * rest), yg = table((i) => 0.7152 * G[i] * rest), yb = table((i) => 0.0722 * B[i] * rest);
  const half = F >> 1;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], y = yr[r] + yg[g] + yb[b] + half;
    d[i] = (r1[r] + y) >> 16; d[i + 1] = (g1[g] + y) >> 16; d[i + 2] = (b1[b] + y) >> 16;
  }
}

/** Built-in looks, written as grades so they need no external LUT files. Split values push shadows up and highlights down in one channel, or the reverse when negative. */
export const LUT_PRESETS: Record<string, Grade> = {
  film: { contrast: 0.22, saturation: 0.92, lift: 0.025, highlights: -0.15, splitR: -0.03, splitB: 0.05 },
  warm: { temperature: 0.28, contrast: 0.1, saturation: 1.05, lift: 0.01 },
  cool: { temperature: -0.26, contrast: 0.12, saturation: 0.92 },
  'teal-orange': { contrast: 0.2, saturation: 1.08, splitR: -0.1, splitB: 0.1, splitG: 0.015 },
  faded: { contrast: -0.22, lift: 0.09, saturation: 0.78, temperature: 0.06 },
  bleach: { contrast: 0.45, saturation: 0.42, highlights: 0.12 },
  mono: { saturation: 0, contrast: 0.22 },
  noir: { saturation: 0, contrast: 0.6, exposure: -0.15 },
  punch: { contrast: 0.28, vibrance: 0.45, saturation: 1.08 },
};

export interface Cube { n: number; data: Uint8ClampedArray }
/** Reads a HALD image (level L: L³×L³ px, L² steps) or a horizontal strip of N tiles of N×N. */
export function cubeFromPicture(env: Env, pic: Picture): Cube | null {
  const { width: w, height: h } = pic;
  const s = env.cache.create(w, h), c = context(s);
  c.drawImage(pic.source, 0, 0);
  const px = c.getImageData(0, 0, w, h).data;
  if (w === h) {
    const level = Math.round(Math.cbrt(w));
    if (level ** 3 !== w || level < 2) return null;
    return { n: level * level, data: px };
  }
  if (w !== h * h) return null;
  const n = h, data = new Uint8ClampedArray(n * n * n * 4);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) { const i = (g * w + b * n + r) * 4, o = (b * n * n + g * n + r) * 4; data[o] = px[i]; data[o + 1] = px[i + 1]; data[o + 2] = px[i + 2]; data[o + 3] = 255; }
  return { n, data };
}
export function lutPixels(d: Uint8ClampedArray, cube: Cube, amount: number): void {
  const { n, data } = cube, k = (n - 1) / 255, n2 = n * n;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const r = d[i] * k, g = d[i + 1] * k, b = d[i + 2] * k, r0 = Math.min(n - 2, r | 0), g0 = Math.min(n - 2, g | 0), b0 = Math.min(n - 2, b | 0), fr = r - r0, fg = g - g0, fb = b - b0;
    const o = (b0 * n2 + g0 * n + r0) * 4;
    for (let q = 0; q < 3; q++) {
      const at = (x: number) => data[o + x * 4 + q];
      const c00 = at(0) + (at(1) - at(0)) * fr, c10 = at(n) + (at(n + 1) - at(n)) * fr, c01 = at(n2) + (at(n2 + 1) - at(n2)) * fr, c11 = at(n2 + n) + (at(n2 + n + 1) - at(n2 + n)) * fr;
      const c0 = c00 + (c10 - c00) * fg, c1 = c01 + (c11 - c01) * fg;
      d[i + q] += (c0 + (c1 - c0) * fb - d[i + q]) * amount;
    }
  }
}
