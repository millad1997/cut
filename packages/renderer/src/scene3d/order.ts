/**
 * Back-to-front order for flat surfaces. Two surfaces are compared by where they stand relative to each other's plane,
 * not by their middles, so a small card in front of a large page is always right. Surfaces that cut through each other
 * are divided along the line where they meet. Surfaces in one plane keep their listed order.
 */
import type { Vec3 } from '@cut/core';
import { at3, depthOf, dot, sub, type Camera, type Frame } from './math.ts';

export interface Piece<T> { item: T; frame: Frame; /** Half-planes in the frame's units that this piece is limited to. */ cuts: [number, number, number][]; index: number }
const EPS = 0.02;
const corners = (f: Frame): Vec3[] => [at3(f, 0, 0), at3(f, f.w, 0), at3(f, f.w, f.h), at3(f, 0, f.h)];

/** Points of a piece's outline after its cuts. */
function outline<T>(p: Piece<T>): Vec3[] {
  if (!p.cuts.length) return corners(p.frame);
  let poly: [number, number][] = [[0, 0], [p.frame.w, 0], [p.frame.w, p.frame.h], [0, p.frame.h]];
  for (const [a, b, c] of p.cuts) {
    const out: [number, number][] = [];
    poly.forEach((q, i) => { const n = poly[(i + 1) % poly.length], d = a * q[0] + b * q[1] + c, e = a * n[0] + b * n[1] + c; if (d >= 0) out.push(q); if (d >= 0 !== e >= 0) { const t = d / (d - e); out.push([q[0] + (n[0] - q[0]) * t, q[1] + (n[1] - q[1]) * t]); } });
    poly = out;
  }
  return poly.map((q) => at3(p.frame, q[0], q[1]));
}
/** Smallest and largest height of points over a plane, positive on the camera's side. */
function sides(pts: Vec3[], f: Frame, eye: Vec3): [number, number] {
  const s = Math.sign(dot(sub(eye, f.o), f.n)) || 1;
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const d = dot(sub(p, f.o), f.n) * s; if (d < lo) lo = d; if (d > hi) hi = d; }
  return [lo, hi];
}

/** −1: a is painted before b. 0: it does not matter. 2: they cross. */
function compare(a: Vec3[], fa: Frame, b: Vec3[], fb: Frame, cam: Camera): number {
  const [bl, bh] = sides(b, fa, cam.pos), [al, ah] = sides(a, fb, cam.pos);
  if (bh - bl < EPS && Math.abs(bh) < EPS) return 0; // One plane: listed order decides.
  if (bl >= -EPS || ah <= EPS) return -1;
  if (bh <= EPS || al >= -EPS) return 1;
  return 2;
}
const boxOf = (cam: Camera, pts: Vec3[]): number[] | null => {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    const d = sub(p, cam.pos), z = dot(d, cam.fwd);
    if (z < 1) return [-1e9, -1e9, 1e9, 1e9];
    const x = (cam.f * dot(d, cam.right)) / z, y = (cam.f * dot(d, cam.up)) / z;
    b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
  }
  return b;
};

export function paintOrder<T>(cam: Camera, items: { item: T; frame: Frame; /** Bodies with several faces are never divided. */ whole: boolean }[]): Piece<T>[] {
  const list: (Piece<T> & { pts: Vec3[]; box: number[]; whole: boolean })[] = [];
  const push = (p: Piece<T>, whole: boolean) => { const pts = outline(p); if (pts.length > 2) list.push({ ...p, pts, box: boxOf(cam, pts)!, whole }); };
  items.forEach((x, index) => push({ item: x.item, frame: x.frame, cuts: [], index }, x.whole));
  const apart = (a: number[], b: number[]) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
  // Divide what crosses. Each pass may add pieces, which are checked against everything else in turn.
  for (let i = 0, made = 0; i < list.length && made < 64; i++) for (let j = 0; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (i === j || a.whole || apart(a.box, b.box) || compare(a.pts, a.frame, b.pts, b.frame, cam) !== 2) continue;
    const f = a.frame, g = b.frame, cut: [number, number, number] = [dot(f.u, g.n), dot(f.v, g.n), dot(sub(f.o, g.o), g.n)];
    list.splice(i, 1);
    push({ item: a.item, frame: f, cuts: [...a.cuts, cut], index: a.index }, false);
    push({ item: a.item, frame: f, cuts: [...a.cuts, [-cut[0], -cut[1], -cut[2]]], index: a.index }, false);
    made++; i = -1;
    break;
  }
  const n = list.length, before: Set<number>[] = list.map(() => new Set());
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = list[i], b = list[j];
    if (apart(a.box, b.box)) continue;
    const c = compare(a.pts, a.frame, b.pts, b.frame, cam);
    const far = (x: typeof a) => x.pts.reduce((s, p) => s + depthOf(cam, p), 0) / x.pts.length;
    const first = c === 2 ? far(a) >= far(b) : c === 0 ? a.index <= b.index : c < 0;
    if (first) before[j].add(i); else before[i].add(j);
  }
  const out: Piece<T>[] = [], left = new Set(list.keys());
  while (left.size) {
    let pick = -1;
    for (const i of left) { let free = true; for (const b of before[i]) if (left.has(b)) { free = false; break; } if (free && (pick < 0 || list[i].index < list[pick].index)) pick = i; }
    // A ring of overlaps has no right answer; the farthest goes first.
    if (pick < 0) { let d = -Infinity; for (const i of left) { const q = Math.max(...list[i].pts.map((p) => depthOf(cam, p))); if (q > d) { d = q; pick = i; } } }
    left.delete(pick);
    out.push(list[pick]);
  }
  return out;
}
