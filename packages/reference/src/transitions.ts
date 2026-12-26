/**
 * How one shot becomes the next. A dissolve is a frame that is a mixture of what came before and after; a wipe is a frame whose
 * every part is one or the other; a dip passes through a flat colour; a whip smears the picture in one direction. A change that
 * fits none of these is counted as "other" when it is quick and total, and left alone when it may just be a moving camera.
 */
import type { Small } from './scan.ts';
import type { Join } from './types.ts';
import { mean, median, quantile } from './stats.ts';

export interface JoinAt { /** Middle of the change, seconds in the file. */ t: number; kind: Join; /** Seconds it takes; 0 for a cut. */ seconds: number; from: number; to: number }

const apart = (a: ArrayLike<number>, b: ArrayLike<number>): number => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; };
/** How far most of the picture is from being one flat colour. Words laid on top cover too little to matter. */
function busy(c: Float32Array): number {
  const n = c.length / 3, m = [0, 1, 2].map((k) => median(Array.from({ length: n }, (_, i) => c[i * 3 + k]))), d = Array.from({ length: n }, (_, i) => Math.abs(c[i * 3] - m[0]) + Math.abs(c[i * 3 + 1] - m[1]) + Math.abs(c[i * 3 + 2] - m[2]));
  return quantile(Float32Array.from(d).sort(), 0.72) / 3;
}

/** Sharpness across and down: a sideways smear removes the first and leaves the second. */
function edges(g: Uint8Array, w: number, h: number, skip?: Uint8Array): [number, number] {
  let gx = 0, gy = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (skip?.[i]) continue; n++; gx += Math.abs(g[i + 1] - g[i - 1]); gy += Math.abs(g[i + w] - g[i - w]); }
  return n ? [gx / n, gy / n] : [0, 0];
}
/** Pixels that look the same before, during and after a change: words and marks lying on top of the picture, with a pixel around them. */
function onTop(a: Uint8Array, m: Uint8Array, b: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (Math.abs(a[i] - m[i]) < 12 && Math.abs(b[i] - m[i]) < 12 && Math.abs(m[i + 1] - m[i - 1]) + Math.abs(m[i + w] - m[i - w]) > 40) for (const o of [0, 1, -1, w, -w]) out[i + o] = 1; }
  return out;
}

/** How far each frame between `a` and `b` is along a straight mixture of the two, and how badly a mixture explains it. */
function blend(s: Small, a: number, b: number): { t: number[]; miss: number[]; whole: number } {
  const A = s.cells[a], B = s.cells[b], d = Float32Array.from(B, (v, i) => v - A[i]);
  let dd = 0, whole = 0;
  for (const v of d) { dd += v * v; whole += Math.abs(v); }
  whole /= d.length;
  const t: number[] = [], miss: number[] = [];
  for (let m = a; m <= b; m++) {
    const C = s.cells[m];
    let p = 0;
    for (let i = 0; i < d.length; i++) p += (C[i] - A[i]) * d[i];
    p = dd ? p / dd : 0;
    let r = 0;
    for (let i = 0; i < d.length; i++) r += Math.abs(C[i] - A[i] - p * d[i]);
    t.push(p); miss.push(whole ? r / d.length / whole : 0);
  }
  return { t, miss, whole };
}
/** For a wipe every cell already is the old or the new picture, apart from the edge that is passing. */
function eitherOr(s: Small, a: number, b: number, m: number, whole: number): number {
  const A = s.cells[a], B = s.cells[b], C = s.cells[m];
  let r = 0, news = 0, n = 0;
  for (let i = 0; i < A.length; i += 3) {
    const da = Math.abs(C[i] - A[i]) + Math.abs(C[i + 1] - A[i + 1]) + Math.abs(C[i + 2] - A[i + 2]), db = Math.abs(C[i] - B[i]) + Math.abs(C[i + 1] - B[i + 1]) + Math.abs(C[i + 2] - B[i + 2]);
    r += Math.min(da, db); n++;
    if (db < da) news++;
  }
  return news / n < 0.08 || news / n > 0.92 ? Infinity : r / (n * 3) / whole;
}
/** For a slide the new picture pushes in from one side; both halves are shifted copies. */
function slides(s: Small, a: number, b: number, m: number, whole: number): number {
  const { cw, ch } = s, A = s.cells[a], B = s.cells[b], C = s.cells[m];
  let best = Infinity;
  const at = (P: Float32Array, x: number, y: number, k: number) => P[(y * cw + x) * 3 + k];
  for (const [n, other, horizontal] of [[cw, ch, true], [ch, cw, false]] as const) for (let shift = 1; shift < n; shift++) for (const dir of [1, -1]) for (const keep of [0, 1]) {
    let r = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < other; j++) {
      const from = i + dir * shift, inOld = from >= 0 && from < n, src = inOld ? (keep ? i : from) : from - dir * n, P = inOld ? A : B;
      for (let k = 0; k < 3; k++) r += Math.abs((horizontal ? at(C, i, j, k) : at(C, j, i, k)) - (horizontal ? at(P, src, j, k) : at(P, j, src, k)));
    }
    best = Math.min(best, r / (cw * ch * 3) / whole);
  }
  return best;
}

/** True when the later picture is the earlier one moved over, which a pan does and a new shot does not. */
function moved(s: Small, a: number, b: number, whole: number): boolean {
  const { cw, ch } = s, A = s.cells[a], B = s.cells[b];
  for (let dy = -Math.floor(ch * 0.6); dy <= ch * 0.6; dy++) for (let dx = -Math.floor(cw * 0.6); dx <= cw * 0.6; dx++) {
    if (!dx && !dy) continue;
    let r = 0, n = 0;
    for (let y = Math.max(0, -dy); y < Math.min(ch, ch - dy); y++) for (let x = Math.max(0, -dx); x < Math.min(cw, cw - dx); x++) for (let k = 0; k < 3; k++) { r += Math.abs(A[(y * cw + x) * 3 + k] - B[((y + dy) * cw + x + dx) * 3 + k]); n++; }
    if (r / n / whole < 0.5) return true;
  }
  return false;
}

export function findJoins(s: Small, cutTimes: number[]): JoinAt[] {
  const n = s.cells.length, { fps, from } = s, half = Math.max(3, Math.round(fps * 0.5)), sharp = s.gray.map((g) => edges(g, s.w, s.h)), used = new Uint8Array(n);
  const cuts = cutTimes.map((t) => Math.round((t - from) * fps)).filter((i) => i > 0 && i < n), out: JoinAt[] = [];
  const add = (a: number, b: number, kind: Join) => { out.push({ t: from + (a + b) / 2 / fps, kind, seconds: kind === 'cut' ? 0 : Math.max(1, b - a) / fps, from: from + a / fps, to: from + b / fps }); for (let i = Math.max(0, a - 1); i <= Math.min(n - 1, b + 1); i++) used[i] = 1; };

  // Dips: the picture goes flat and comes back as something else, or as itself after a pause for breath.
  const flat = s.cells.map(busy), usual = median(flat);
  for (let i = 1; i < n - 1; i++) {
    if (flat[i] > usual * 0.2 || flat[i] > flat[i - 1] || flat[i] > flat[i + 1]) continue;
    const reach = Math.round(fps * 1.2);
    let a = i, b = i;
    while (a > 0 && i - a < reach && !used[a - 1] && flat[a - 1] >= flat[a] * 0.97) a--;
    while (b < n - 1 && b - i < reach && !used[b + 1] && flat[b + 1] >= flat[b] * 0.97) b++;
    if (Math.min(flat[a], flat[b]) < usual * 0.45) continue; // it starts or ends the film, or stays flat
    while (a < i && flat[a + 1] > flat[a] * 0.985 && flat[a] > usual * 0.45) a++;
    while (b > i && flat[b - 1] > flat[b] * 0.985 && flat[b] > usual * 0.45) b--;
    add(a, b, 'dip');
  }

  // Smears next: they surround a cut that would otherwise be counted as straight, or hide it completely.
  const quiet = (i: number, k: 0 | 1) => { const near: number[] = []; for (let j = Math.max(0, i - fps * 1.2); j < Math.min(n, i + fps * 1.2); j++) if (Math.abs(j - i) > fps * 0.35) near.push(sharp[Math.floor(j)][k]); return near.length ? median(near) : 0; };
  for (let i = 1; i < n; i++) {
    const w = used[i] ? null : whip(i);
    if (!w) continue;
    const [a, b] = w;
    if (apart(s.cells[Math.max(0, a - 2)], s.cells[Math.min(n - 1, b + 2)]) > 9) add(a, b, 'whip');
    i = b + Math.round(fps * 0.2);
  }
  function whip(i: number): [number, number] | null {
    for (const k of [0, 1] as const) {
      const own = quiet(i, k), other = quiet(i, k ? 0 : 1);
      if (own < 2 || other < 1) continue;
      const smeared = (j: number, loose = 1) => j >= 0 && j < n && sharp[j][k] < own * 0.55 * loose && sharp[j][k] / own < 0.74 * loose * (sharp[j][k ? 0 : 1] / other) && sharp[j][k ? 0 : 1] > other * 0.3;
      if (!smeared(i) && !(smeared(i, 1.35) && behind(i, k))) continue;
      let a = i, b = i;
      while (smeared(b + 1, 1.35) || smeared(b + 2, 1.35)) b++;
      while (smeared(a - 1, 1.35) || smeared(a - 2, 1.35)) a--;
      const len = b - a + 1;
      if (len >= Math.max(2, fps * 0.06) && len <= fps * 0.8) return [Math.max(0, a - 1), Math.min(n - 1, b + 1)];
    }
    return null;
  }
  /** Large captions stay sharp through a whip and hide it. This looks at the picture behind them. */
  function behind(i: number, k: 0 | 1): boolean {
    const far = Math.round(fps * 0.3), a = i - far, b = i + far;
    if (a < 0 || b >= n) return false;
    const skip = onTop(s.gray[a], s.gray[i], s.gray[b], s.w, s.h), [A, M, B] = [a, i, b].map((j) => edges(s.gray[j], s.w, s.h, skip)), o = k ? 0 : 1, along = M[k] / Math.max(1, (A[k] + B[k]) / 2), across = M[o] / Math.max(1, (A[o] + B[o]) / 2);
    return along < 0.58 && along < 0.76 * across;
  }
  for (const c of cuts) if (!used[c]) add(c, c, 'cut');

  // Gradual changes: places where half a second either way the picture is something else, and no cut explains it.
  const diff = s.cells.map((_, i) => { const a = Math.max(0, i - half), b = Math.min(n - 1, i + half); for (let j = a; j <= b; j++) if (used[j]) return 0; return apart(s.cells[a], s.cells[b]); });
  const order = diff.map((d, i) => [d, i] as const).filter(([d]) => d > 9).sort((x, y) => y[0] - x[0]);
  for (const [, c] of order) {
    if (used[c] || !diff[c]) continue; // part of a change already named, or of one already looked at
    let a = c, b = c;
    const reach = Math.round(fps * 1.1);
    while (a > 0 && c - a < reach && !used[a - 1]) a--;
    while (b < n - 1 && b - c < reach && !used[b + 1]) b++;
    const kind = gradual(a, b);
    if (kind) add(...kind); else for (let j = Math.max(0, c - Math.round(fps * 0.15)); j <= Math.min(n - 1, c + Math.round(fps * 0.15)); j++) diff[j] = 0;
  }
  function gradual(a: number, b: number): [number, number, Join] | null {
    if (b - a < 4) return null;
    // Ends of the change itself: where the mixture leaves the old picture and reaches the new one.
    const { t, miss, whole } = blend(s, a, b);
    if (whole < 7) return null;
    const mid = t.findIndex((v) => v >= 0.5);
    if (mid <= 0) return null;
    let x = mid, y = mid;
    while (x > 0 && t[x] > 0.06) x--;
    while (y < t.length - 1 && t[y] < 0.94) y++;
    const len = y - x;
    if (len < 2 || len > fps * 1.9) return null;
    let steps = 0, rising = 0;
    for (let i = x + 1; i <= y; i++) { steps++; if (t[i] >= t[i - 1] - 0.015) rising++; }
    const middle = Array.from({ length: Math.max(1, len - 1) }, (_, i) => x + 1 + i).filter((i) => t[i] > 0.2 && t[i] < 0.8), wrong = middle.length ? mean(middle.map((i) => miss[i])) : 1;
    // Beyond its ends a real transition leaves the picture alone; a pan or a walk keeps changing it.
    const settled = (t.slice(0, x + 1).concat(t.slice(y).map((v) => 1 - v)).reduce((m, v) => Math.max(m, Math.abs(v)), 0)) < 0.3;
    if (rising / steps < 0.8 || !settled) return null;
    const A = a + Math.max(0, x - 1), B = a + Math.min(t.length - 1, y + 1), M = middle.length ? a + middle[Math.floor(middle.length / 2)] : a + mid;
    if (wrong < 0.3 && middle.length >= 2) return [a + x, a + y, 'dissolve'];
    if (moved(s, A, B, whole)) return null; // the same place seen from further along: a camera movement
    if (eitherOr(s, A, B, M, whole) < 0.3 || slides(s, A, B, M, whole) < 0.36) return [a + x, a + y, 'wipe'];
    // Very different pictures either side of a short, complete change that nothing above explains.
    return len <= fps * 0.8 && whole > 22 && wrong > 0.3 ? [a + x, a + y, 'other'] : null;
  }
  return out.sort((p, q) => p.t - q.t);
}
