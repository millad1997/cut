/** Small pictures made of arithmetic, for testing the picture measurements without ffmpeg. */
import { rng } from '@cut/core';
import type { Small } from '../src/scan.ts';

export type World = (x: number, y: number) => [number, number, number];
/** An endless soft texture with colour; different for every seed. */
export function world(seed: number): World {
  const r = rng(seed * 101 + 7), waves = Array.from({ length: 9 }, () => ({ fx: (r() - 0.5) * 0.35, fy: (r() - 0.5) * 0.35, p: r() * 7, a: 10 + r() * 16, c: [r(), r(), r()] })), base = [70 + r() * 110, 70 + r() * 110, 70 + r() * 110];
  return (x, y) => { const o: [number, number, number] = [base[0], base[1], base[2]]; for (const w of waves) { const v = Math.sin(x * w.fx + y * w.fy + w.p) * w.a; o[0] += v * w.c[0] * 1.4; o[1] += v * w.c[1] * 1.4; o[2] += v * w.c[2] * 1.4; } return [clip(o[0]), clip(o[1]), clip(o[2])]; };
}
const clip = (v: number) => Math.min(255, Math.max(0, v));
/** Colour of a pixel at frame i. */
export type Shot = (i: number, x: number, y: number) => [number, number, number];
export function film(frames: number, draw: Shot, w = 160, h = 88, fps = 30): Small {
  const s: Small = { fps, from: 0, w, h, gray: [], cells: [], cw: w / 8, ch: h / 8 };
  for (let i = 0; i < frames; i++) {
    const g = new Uint8Array(w * h), c = new Float32Array(s.cw * s.ch * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = draw(i, x, y), k = ((y >> 3) * s.cw + (x >> 3)) * 3; g[y * w + x] = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; for (let q = 0; q < 3; q++) c[k + q] += p[q] / 64; }
    s.gray.push(g); s.cells.push(c);
  }
  return s;
}
export const mixPx = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
