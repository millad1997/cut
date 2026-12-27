/**
 * What the camera does. Each pair of pictures a tenth of a second apart is aligned with one movement for the whole picture:
 * sideways, up or down, closer, turned. Parts that disagree (somebody walking, words laid on top) are ignored step by step.
 */
import type { Small } from './scan.ts';
import { clamp, mean, spread } from './stats.ts';
import type { Camera, Spread } from './types.ts';

export interface Step { t: number; /** Fractions of the picture's width. */ x: number; y: number; /** Natural log of the change in size; positive is closer. */ zoom: number; /** Part of the picture's detail this movement explains. */ fit: number }
export type Move = 'still' | 'push' | 'pan' | 'handheld' | 'unclear';
export interface ShotMove { from: number; to: number; move: Move; /** Percent per second. */ push: number; /** Widths per second. */ pan: number; /** Thousandths of the width. */ shake: number; fit: number }

interface Level { w: number; h: number; d: Float32Array }
function pyramid(g: Uint8Array, w: number, h: number): Level[] {
  const out: Level[] = [{ w, h, d: soften(Float32Array.from(g), w, h) }];
  for (let i = 0; i < 2; i++) {
    const p = out[i], W = p.w >> 1, H = p.h >> 1, d = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * 2 * p.w + x * 2; d[y * W + x] = (p.d[k] + p.d[k + 1] + p.d[k + p.w] + p.d[k + p.w + 1]) / 4; }
    out.push({ w: W, h: H, d });
  }
  return out;
}
/** Slight blur: a gradient is only a straight line over the distance a point moves when the picture is smooth. */
function soften(d: Float32Array, w: number, h: number): Float32Array {
  const a = new Float32Array(d.length), b = new Float32Array(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; a[i] = (d[x ? i - 1 : i] + 2 * d[i] + d[x < w - 1 ? i + 1 : i]) / 4; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; b[i] = (a[y ? i - w : i] + 2 * a[i] + a[y < h - 1 ? i + w : i]) / 4; }
  return b;
}

/** Finds the movement that turns `prev` into `cur`, coarse to fine. */
export function align(prev: Level[], cur: Level[]): Omit<Step, 't'> {
  // x' = x + u + s·x − r·y,  y' = y + v + s·y + r·x, with x and y from the centre in pixels of that level.
  let u = 0, v = 0, s = 0, r = 0, fit = 0;
  for (let L = prev.length - 1; L >= 0; L--) {
    const { w, h, d: P } = prev[L], C = cur[L].d, cx = (w - 1) / 2, cy = (h - 1) / 2;
    if (L < prev.length - 1) { u *= 2; v *= 2; }
    const pts: number[] = [];
    for (let y = 2; y < h - 2; y++) for (let x = 2 + ((y + L) % 2); x < w - 2; x += L ? 1 : 2) { const i = y * w + x, gx = P[i + 1] - P[i - 1], gy = P[i + w] - P[i - w]; if (gx * gx + gy * gy > 64) pts.push(i); }
    if (pts.length < 40) { fit = 0; continue; }
    for (let round = 0; round < 6; round++) {
      const H = new Float64Array(16), b = new Float64Array(4), err: number[] = [], rows: number[] = [];
      let light = 0, seen = 0;
      const sample = (i: number): [number, number, number, number, number] | null => {
        const x0 = (i % w) - cx, y0 = Math.floor(i / w) - cy, X = x0 + cx + u + s * x0 - r * y0, Y = y0 + cy + v + s * y0 + r * x0;
        if (X < 1 || Y < 1 || X >= w - 2 || Y >= h - 2) return null;
        const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi, k = yi * w + xi, val = (o: number) => (C[k + o] * (1 - fx) + C[k + o + 1] * fx) * (1 - fy) + (C[k + o + w] * (1 - fx) + C[k + o + w + 1] * fx) * fy;
        return [val(0), (val(1) - val(-1)) / 2, (val(w) - val(-w)) / 2, x0, y0];
      };
      const got = pts.map(sample);
      got.forEach((q, j) => { if (q) { light += q[0] - P[pts[j]]; seen++; } });
      if (seen < 30) return { x: 0, y: 0, zoom: 0, fit: 0 };
      light /= seen;
      got.forEach((q, j) => { if (q) { const e = q[0] - P[pts[j]] - light; err.push(Math.abs(e)); rows.push(j); } });
      const scale = Math.max(2, 2.2 * [...err].sort((a, c) => a - c)[Math.floor(err.length / 2)]);
      let ok = 0;
      rows.forEach((j, n) => {
        const q = got[j]!, e = q[0] - P[pts[j]] - light, a = err[n] / (scale * 2.2), weight = a >= 1 ? 0 : (1 - a * a) ** 2;
        if (err[n] < 7) ok++;
        if (!weight) return;
        const J = [q[1], q[2], q[1] * q[3] + q[2] * q[4], q[2] * q[3] - q[1] * q[4]];
        for (let m = 0; m < 4; m++) { b[m] -= weight * J[m] * e; for (let o = 0; o < 4; o++) H[m * 4 + o] += weight * J[m] * J[o]; }
      });
      fit = ok / rows.length;
      const dp = solve4(H, b);
      if (!dp) break;
      u += clamp(dp[0], -4, 4); v += clamp(dp[1], -4, 4); s += clamp(dp[2], -0.05, 0.05); r += clamp(dp[3], -0.05, 0.05);
      if (Math.abs(dp[0]) + Math.abs(dp[1]) < 0.004 && Math.abs(dp[2]) + Math.abs(dp[3]) < 2e-5) break;
    }
  }
  return Math.abs(u) > prev[0].w * 0.45 || Math.abs(v) > prev[0].h * 0.45 || Math.abs(s) > 0.3 ? { x: 0, y: 0, zoom: 0, fit: 0 } : { x: u / prev[0].w, y: v / prev[0].w, zoom: Math.log1p(s), fit };
}
function solve4(H: Float64Array, b: Float64Array): number[] | null {
  const a = Array.from({ length: 4 }, (_, i) => [H[i * 4], H[i * 4 + 1], H[i * 4 + 2], H[i * 4 + 3], b[i]]);
  for (let i = 0; i < 4; i++) a[i][i] += 1e-6 * (H[i * 5] + 1);
  for (let i = 0; i < 4; i++) {
    let p = i;
    for (let j = i + 1; j < 4; j++) if (Math.abs(a[j][i]) > Math.abs(a[p][i])) p = j;
    [a[i], a[p]] = [a[p], a[i]];
    if (Math.abs(a[i][i]) < 1e-9) return null;
    for (let j = 0; j < 4; j++) if (j !== i) { const f = a[j][i] / a[i][i]; for (let k = i; k < 5; k++) a[j][k] -= f * a[i][k]; }
  }
  return a.map((row, i) => row[4] / row[i]);
}

/** Movement ten times a second between two moments of one shot. */
export function stepsIn(s: Small, from: number, to: number): Step[] {
  const every = Math.max(1, Math.round(s.fps / 10)), a = Math.max(0, Math.ceil((from - s.from) * s.fps)), b = Math.min(s.gray.length - 1, Math.floor((to - s.from) * s.fps) - 1), out: Step[] = [];
  let prev: Level[] | null = null;
  for (let i = a; i <= b; i += every) { const p = pyramid(s.gray[i], s.w, s.h); if (prev) out.push({ t: s.from + i / s.fps, ...align(prev, p) }); prev = p; }
  return out;
}

export function classify(steps: Step[], from: number, to: number, perSecond: number): ShotMove {
  const good = steps.filter((q) => q.fit > 0.35), base = { from, to, push: 0, pan: 0, shake: 0, fit: steps.length ? mean(steps.map((q) => q.fit)) : 0 };
  if (good.length < 3 || good.length < steps.length * 0.6) return { ...base, move: 'unclear' };
  const secs = good.length / perSecond, sum = (k: 'x' | 'y' | 'zoom') => good.reduce((n, q) => n + q[k], 0), size = (k: 'x' | 'y' | 'zoom') => good.reduce((n, q) => n + Math.abs(q[k]), 0) || 1e-9;
  const zoom = sum('zoom'), far = Math.hypot(sum('x'), sum('y')), path = good.reduce((n, q) => n + Math.hypot(q.x, q.y), 0) || 1e-9;
  // What is left after the smooth part of the movement is the operator's hands.
  const r = Math.max(2, Math.round(perSecond * 0.4)), rest = good.map((q, i) => { const near = good.slice(Math.max(0, i - r), i + r + 1); return (q.x - mean(near.map((p) => p.x))) ** 2 + (q.y - mean(near.map((p) => p.y))) ** 2; });
  const shake = Math.sqrt(mean(rest)) * 1000, pan = far / secs, push = (zoom / secs) * 100, m = { ...base, push, pan, shake };
  if (pan > 0.04 && far > 0.035 && far / path > 0.7 && shake < Math.max(3, (pan / perSecond) * 1000 * 0.6)) return { ...m, move: 'pan' };
  if (shake > 1.2) return { ...m, move: 'handheld' };
  if (Math.abs(push) > 0.45 && Math.abs(zoom) > 0.007 && Math.abs(zoom) / size('zoom') > 0.55) return { ...m, move: 'push' };
  return { ...m, move: 'still' };
}

export function cameraOf(moves: ShotMove[]): Camera {
  const total = moves.reduce((n, m) => n + m.to - m.from, 0) || 1, part = (k: Move) => moves.filter((m) => m.move === k).reduce((n, m) => n + m.to - m.from, 0) / total;
  const some = (v: number[]): Spread | null => (v.length ? spread(v, 3) : null);
  return { still: part('still'), push: part('push'), pan: part('pan'), handheld: part('handheld'), unclear: part('unclear'), shots: moves.length, pushRate: some(moves.filter((m) => m.move === 'push').map((m) => m.push)), panRate: some(moves.filter((m) => m.move === 'pan').map((m) => m.pan)), shake: spread(moves.filter((m) => m.move !== 'unclear').map((m) => m.shake), 3) };
}
