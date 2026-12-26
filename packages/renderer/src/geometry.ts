import { at, isAnimated, type Anim, type AnimContext, type Rect, type Transform, type Vec2 } from '@cut/core';
import type { Ctx2D, Env } from './types.ts';
import { warn } from './types.ts';

/** Affine matrix in canvas order: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Mat = [number, number, number, number, number, number];
export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
/** First applies `n`, then `m`. */
export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scaling = (x: number, y = x): Mat => [x, 0, 0, y, 0, 0];
export const rotation = (deg: number): Mat => { const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return [c, s, -s, c, 0, 0]; };
export const apply = (m: Mat, x: number, y: number): Vec2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const matScale = (m: Mat): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
export function invert(m: Mat): Mat | null {
  const d = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(d) < 1e-12) return null;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
export const isAxisAligned = (m: Mat): boolean => Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;

/** Node's canvas stores the matrix in 32-bit floats, so 0.1 comes back as 0.10000000149. Rounding makes both engines agree on pixel edges. */
export function currentMatrix(ctx: Ctx2D): Mat {
  const t = ctx.getTransform(), n = (v: number) => Math.round(v * 1e7) / 1e7, p = (v: number) => Math.round(v * 1e4) / 1e4;
  return [n(t.a), n(t.b), n(t.c), n(t.d), p(t.e), p(t.f)];
}
export const setMatrix = (ctx: Ctx2D, m: Mat): void => ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);

/** Axis-aligned bounds of a rectangle after a transform. */
export function mapRect(m: Mat, r: Rect): Rect {
  const pts = [apply(m, r[0], r[1]), apply(m, r[0] + r[2], r[1]), apply(m, r[0], r[1] + r[3]), apply(m, r[0] + r[2], r[1] + r[3])];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}
export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1]);
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - x, h = Math.min(a[1] + a[3], b[1] + b[3]) - y;
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}
export function union(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
}
export const inflate = (r: Rect, l: number, t = l, rt = l, b = t): Rect => [r[0] - l, r[1] - t, r[2] + l + rt, r[3] + t + b];

/** The part of the current drawing surface that is visible, in local units. */
export function visibleRect(ctx: Ctx2D, m = currentMatrix(ctx)): Rect {
  const inv = invert(m);
  return inv ? mapRect(inv, [0, 0, ctx.canvas.width, ctx.canvas.height]) : [0, 0, 0, 0];
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Evaluates an animated value. A broken expression falls back to its base value and is reported once. */
export function val<T extends number | number[]>(env: Env, a: Anim<T> | undefined, f: number, ctx: AnimContext, fallback: T): T {
  if (a === undefined) return fallback;
  try {
    const v = at(a as Anim<any>, f, ctx) as T;
    const bad = typeof v === 'number' ? !Number.isFinite(v) : !v.every(Number.isFinite);
    if (!bad) return v;
    warn(env, 'An animated value came out as “not a number” and was replaced by its resting value.');
  } catch (e) {
    warn(env, `An expression could not be used: ${(e as Error).message}. The resting value is shown instead.`);
  }
  return typeof a === 'object' && a !== null && 'expr' in a && a.base !== undefined ? (a.base as T) : fallback;
}

export interface Placement { matrix: Mat; opacity: number; tilt: { rotX: number; rotY: number; perspective: number } | null; animated: boolean }

/** Where a clip's own box (0,0,w,h) lands in sequence pixels. */
export function place(env: Env, t: Transform, w: number, h: number, f: number, ctx: AnimContext): Placement {
  const n = (a: Anim<number> | undefined, d: number) => val(env, a, f, ctx, d);
  const s = n(t.scale, 1), skew = n(t.skewX, 0), rot = n(t.rotation, 0);
  let m = translate(n(t.x, 0), n(t.y, 0));
  if (rot) m = mul(m, rotation(rot));
  if (skew) m = mul(m, [1, 0, Math.tan((skew * Math.PI) / 180), 1, 0, 0]);
  if (s !== 1) m = mul(m, scaling(s));
  m = mul(m, translate(-t.anchor[0] * w, -t.anchor[1] * h));
  const rotX = n(t.rotX, 0), rotY = n(t.rotY, 0);
  return {
    matrix: m, opacity: clamp(n(t.opacity, 1), 0, 1),
    tilt: Math.abs(rotX) > 0.01 || Math.abs(rotY) > 0.01 ? { rotX, rotY, perspective: t.perspective ?? Math.max(w, h) * 1.6 } : null,
    animated: isAnimated(t.x) || isAnimated(t.y) || isAnimated(t.scale) || isAnimated(t.rotation) || isAnimated(t.skewX) || isAnimated(t.rotX) || isAnimated(t.rotY),
  };
}

export function roundRectPath(ctx: Ctx2D | Path2D, x: number, y: number, w: number, h: number, radius: number): void {
  const r = clamp(radius, 0, Math.min(w, h) / 2);
  if (r <= 0) { ctx.rect(x, y, w, h); return; }
  ctx.roundRect(x, y, w, h, r);
}
