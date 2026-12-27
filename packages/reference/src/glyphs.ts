/** Reading the look of letters from pixels: their colour, how thick they are, and what they stand on. Pure functions. */
import { hex, median } from './stats.ts';

export interface Pixels { data: ArrayLike<number>; width: number; height: number }
export type PxBox = [number, number, number, number]; // x0, y0, x1, y1

export interface WordLook {
  color: [number, number, number];
  /** Stem width in pixels. */
  stem: number;
  on: 'box' | 'outline' | 'plain' | 'bare';
  behind: [number, number, number] | null;
}

/** What a word looks like. `line` is the height of its line in pixels. Null when letters and background cannot be told apart. */
export function lookOf(p: Pixels, [bx0, by0, bx1, by1]: PxBox, line: number): WordLook | null {
  const { data: d, width: W, height: H } = p, x0 = Math.max(0, bx0), y0 = Math.max(0, by0), x1 = Math.min(W, bx1), y1 = Math.min(H, by1), w = x1 - x0, h = y1 - y0;
  if (w < 6 || h < 6) return null;
  const at = (x: number, y: number) => (y * W + x) * 4, luma = new Float32Array(w * h), hist = new Float64Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = at(x0 + x, y0 + y), l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; luma[y * w + x] = l; hist[Math.min(255, Math.round(l))]++; }
  // The split that separates two groups best (Otsu).
  let cut = 0, top = -1, all = 0, sum = 0, left = 0, ls = 0;
  for (let i = 0; i < 256; i++) { all += hist[i]; sum += i * hist[i]; }
  for (let i = 0; i < 255; i++) { left += hist[i]; ls += i * hist[i]; const right = all - left; if (!left || !right) continue; const v = left * right * (ls / left - (sum - ls) / right) ** 2; if (v > top) { top = v; cut = i; } }
  // Letters rarely fill the edge of their own box; whatever is behind them does. With an outline the outline is behind them.
  let bright = 0, edge = 0;
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { edge++; if (luma[y * w + x] > cut) bright++; }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { edge++; if (luma[y * w + x] > cut) bright++; }
  const area = luma.reduce((n, l) => n + (l > cut ? 1 : 0), 0) / luma.length, light = bright / edge < 0.5 ? true : bright / edge > 0.72 ? false : area < 0.5;
  const ink = (l: number) => (light ? l > cut : l <= cut), mask = Uint8Array.from(luma, (l) => (ink(l) ? 1 : 0));
  const on: number[][] = [], off: number[][] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x, same = mask[k] + mask[k - 1] + mask[k + 1] + mask[k - w] + mask[k + w], i = at(x0 + x, y0 + y);
    if (same === 5) on.push([d[i], d[i + 1], d[i + 2]]); else if (same === 0) off.push([d[i], d[i + 1], d[i + 2]]);
  }
  if (on.length < 12) return null;
  const mid = (v: number[][]): [number, number, number] => [0, 1, 2].map((c) => median(v.map((q) => q[c]))) as [number, number, number];
  const color = mid(on), stem = stemOf(luma, w, h, light, median(on.map((q) => 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2])));
  const evenness = (v: number[][], m: [number, number, number]) => median(v.map((q) => Math.abs(q[0] - m[0]) + Math.abs(q[1] - m[1]) + Math.abs(q[2] - m[2]))) / 3;
  /** Pixels on a rectangle around the word, `by` pixels out. */
  const ring = (by: number): number[][] => { const v: number[][] = [], q = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < W && y < H) { const i = at(x, y); v.push([d[i], d[i + 1], d[i + 2]]); } }; for (let x = x0 - by; x < x1 + by; x += 2) { q(x, y0 - by); q(x, y1 + by); } return v; };
  const near = off.length >= 12 ? mid(off) : null, tight = ring(Math.max(1, Math.round(line * 0.06))), wide = ring(Math.round(line * 0.95));
  const apart = (a: number[], b: number[]) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
  if (near && evenness(off, near) < 7) {
    // Even right behind the letters. Even further out too means a plain ground, otherwise a panel or an outline.
    const m = tight.length ? mid(tight) : near, t = tight.length ? tight.filter((q) => apart(q, near) < 16).length / tight.length : 0;
    const w2 = wide.length ? wide.filter((q) => apart(q, near) < 16).length / wide.length : 0;
    if (w2 > 0.9) return { color, stem, on: 'plain', behind: near };
    if (t > 0.85 && apart(m, near) < 14) return { color, stem, on: 'box', behind: near };
    return { color, stem, on: 'outline', behind: near };
  }
  // An outline hugs the letters: just outside the ink it is one colour, however busy the picture is.
  const hug: number[][] = [], reach = Math.max(2, Math.round(line * 0.05));
  for (let y = reach; y < h - reach; y++) for (let x = reach; x < w - reach; x++) { const k = y * w + x; if (mask[k]) continue; if (mask[k - reach] || mask[k + reach] || mask[k - reach * w] || mask[k + reach * w]) { const i = at(x0 + x, y0 + y); hug.push([d[i], d[i + 1], d[i + 2]]); } }
  if (hug.length > 20) { const m = mid(hug); if (hug.filter((q) => apart(q, m) < 24).length / hug.length > 0.72 && apart(m, color) > 70) return { color, stem, on: 'outline', behind: m }; }
  return { color, stem, on: 'bare', behind: near };
}

/** Typical width of a stroke crossed sideways, measured with partly covered pixels counted partly. */
function stemOf(luma: Float32Array, w: number, h: number, light: boolean, full: number): number {
  const others = Array.from(luma).filter((l) => (light ? l < full - 40 : l > full + 40)), base = others.length ? median(others) : light ? 0 : 255, runs: number[] = [];
  for (let y = Math.floor(h * 0.25); y < h * 0.8; y++) {
    let run = 0, solid = false;
    for (let x = 0; x <= w; x++) {
      const c = x < w ? Math.min(1, Math.max(0, (luma[y * w + x] - base) / (full - base || 1))) : 0;
      if (c > 0.15) { run += c; if (c > 0.8) solid = true; } else { if (solid) runs.push(run); run = 0; solid = false; }
    }
  }
  // The lower middle of the runs: bowls and bars crossed lengthways make long ones.
  runs.sort((a, b) => a - b);
  return runs.length ? runs[Math.floor(runs.length * 0.4)] : 0;
}

const ASC = /[A-ZÀ-Þbdfhklt0-9ß!?|/()[\]"'“”‘’]/u, DESC = /[gjpqyQ,;()[\]|/]/u;
/** Type size (the em) from the height of a word's ink, which depends on whether it has tall letters and tails. */
export function emOf(text: string, height: number): number {
  const up = ASC.test(text), down = DESC.test(text);
  return height / ((up ? 0.715 : 0.525) + (down ? 0.2 : 0));
}
/** Stem as a part of the em for each weight: the middle of the text faces CUT ships. */
const STEMS: [number, number][] = [[300, 0.074], [400, 0.094], [500, 0.112], [600, 0.133], [700, 0.153], [800, 0.175], [900, 0.205]];
export function weightNumber(stem: number): number {
  const i = STEMS.findIndex(([, s]) => s >= stem);
  if (i <= 0) return i ? 900 : 300;
  const [w0, s0] = STEMS[i - 1], [w1, s1] = STEMS[i];
  return Math.round(w0 + ((stem - s0) / (s1 - s0)) * (w1 - w0));
}
export const weightOf = (stem: number): 'light' | 'regular' | 'bold' | 'heavy' => { const w = weightNumber(stem); return w < 350 ? 'light' : w < 560 ? 'regular' : w < 760 ? 'bold' : 'heavy'; };
export const colorHex = (c: [number, number, number]): string => hex(...c);
