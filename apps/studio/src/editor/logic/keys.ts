/** Editing of animated values. Every function returns a new value and leaves its input alone. Times are clip-relative frames. */
import { at, type AnimContext, type Ease, type Key } from '@cut/core';

export type Value = number | number[];
export type Animated = Value | { keys: Key<any>[] } | { expr: string; base?: any };

export const keysOf = (a: unknown): Key<any>[] | null => (a && typeof a === 'object' && Object.hasOwn(a, 'keys') ? (a as { keys: Key<any>[] }).keys : null);
export const exprOf = (a: unknown): string | null => (a && typeof a === 'object' && Object.hasOwn(a, 'expr') ? (a as { expr: string }).expr : null);
export const keyAt = (a: unknown, f: number): Key<any> | null => keysOf(a)?.find((k) => Math.abs(k.f - f) < 0.5) ?? null;

/** The value on screen at `f`. A broken expression shows its resting value, the same way the renderer does. */
export function valueAt(a: unknown, f: number, ctx: AnimContext, fallback: number): number;
export function valueAt(a: unknown, f: number, ctx: AnimContext, fallback: number[]): number[];
export function valueAt(a: unknown, f: number, ctx: AnimContext, fallback: Value): Value;
export function valueAt(a: unknown, f: number, ctx: AnimContext, fallback: Value): Value {
  if (a === undefined || a === null) return fallback;
  try {
    const v = at(a as any, f, ctx) as Value;
    if (Array.isArray(v) ? v.every(Number.isFinite) : Number.isFinite(v)) return v;
  } catch { /* shown next to the expression itself */ }
  return (a as { base?: Value }).base ?? fallback;
}

const sorted = (keys: Key<any>[]): Animated => ({ keys: [...keys].sort((x, y) => x.f - y.f) });

export type Bez = [number, number, number, number];
/** The named easings that are one cubic, or so close to one that nobody could tell. */
export const NAMED: Record<string, Bez> = { inOutCubic: [0.65, 0, 0.35, 1], outCubic: [0.33, 1, 0.68, 1], inCubic: [0.32, 0, 0.67, 0], inOut: [0.45, 0, 0.55, 1], out: [0.5, 1, 0.89, 1], in: [0.11, 0, 0.5, 0], outExpo: [0.16, 1, 0.3, 1], inExpo: [0.7, 0, 0.84, 0], inOutExpo: [0.87, 0, 0.13, 1], outBack: [0.34, 1.56, 0.64, 1], inBack: [0.36, 0, 0.66, -0.56], inOutBack: [0.68, -0.6, 0.32, 1.6], linear: [0.33, 0.33, 0.67, 0.67] };
/** Null for holds, springs, elastic and bounce, which no single pair of handles can describe. */
export const bezierOf = (e: Ease | undefined): Bez | null => (e === undefined ? NAMED.inOutCubic : typeof e === 'string' ? NAMED[e] ?? null : 'bezier' in e ? [...e.bezier] as Bez : null);

const mix = (a: Value, b: Value, t: number): Value => (Array.isArray(a) ? a.map((v, i) => v + ((b as number[])[i] - v) * t) : a + ((b as number) - a) * t);
export const tidy = (n: number, places = 6): number => Number(n.toFixed(places));
export const roundBezier = (b: Bez): Bez => b.map((n) => tidy(n)) as Bez;

/** Cuts a curve at `x` into two that together play exactly the same movement. */
export function splitBezier([x1, y1, x2, y2]: Bez, x: number): { left: Bez; right: Bez; y: number } {
  let lo = 0, hi = 1, u = x;
  for (let i = 0; i < 48; i++) { const at = 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3; if (at < x) lo = u; else hi = u; u = (lo + hi) / 2; }
  const l = (a: [number, number], b: [number, number]): [number, number] => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const p0: [number, number] = [0, 0], p1: [number, number] = [x1, y1], p2: [number, number] = [x2, y2], p3: [number, number] = [1, 1];
  const a = l(p0, p1), b = l(p1, p2), c = l(p2, p3), d = l(a, b), e = l(b, c), m = l(d, e);
  // A half that ends at the value it began with has no height to measure against; it is as good as straight.
  const left: Bez = Math.abs(m[1]) < 1e-6 ? NAMED.linear : [a[0] / m[0], a[1] / m[1], d[0] / m[0], d[1] / m[1]];
  const w = 1 - m[0], h = 1 - m[1], right: Bez = Math.abs(h) < 1e-6 ? NAMED.linear : [(e[0] - m[0]) / w, (e[1] - m[1]) / h, (c[0] - m[0]) / w, (c[1] - m[1]) / h];
  return { left: roundBezier(left), right: roundBezier(right), y: m[1] };
}
/** Adds a key without changing the movement, wherever the easing allows it. */
export function insertKey(a: unknown, f: number, ctx: AnimContext): Animated {
  const keys = keysOf(a) as Key<Value>[] | null, at = Math.round(f);
  if (!keys || keyAt(a, at)) return a as Animated;
  const i = keys.findLastIndex((k) => k.f < at), from = keys[i], to = keys[i + 1], v = valueAt(a, at, ctx, keys[0].v);
  if (!from || !to) return { keys: [...keys, { f: at, v }].sort((x, y) => x.f - y.f) };
  const b = bezierOf(from.ease);
  let one: Key<Value> = { ...from }, two: Key<Value> = { f: at, v, ...(from.ease !== undefined && { ease: from.ease }) };
  if (b && from.ease !== 'linear') { const s = splitBezier(b, (at - from.f) / (to.f - from.f)); one = { ...from, ease: { bezier: s.left } }; two = { f: at, v: mix(from.v, to.v, s.y), ease: { bezier: s.right } }; }
  return { keys: [...keys.slice(0, i), one, two, ...keys.slice(i + 1)] };
}

/** Changes what is seen at `f`: writes a key when the value is animated, otherwise replaces it. */
export function setValue(a: unknown, f: number, v: Value): Animated {
  const keys = keysOf(a), expr = exprOf(a);
  if (expr !== null) return { expr, base: v };
  if (!keys) return v;
  // A new key inside a move takes its place without making the movement stop there. Frame rate only matters to springs, whose value is replaced anyway.
  const all = keysOf(insertKey(a, f, { fps: 30, duration: 1 }))!, here = keyAt({ keys: all }, f);
  return sorted(all.map((k) => (k === here ? { ...k, v } : k)));
}

export function addKey(a: unknown, f: number, ctx: AnimContext, fallback: Value): Animated {
  return keysOf(a) ? insertKey(a, f, ctx) : { keys: [{ f: Math.round(f), v: valueAt(a, f, ctx, fallback) }] };
}
/** Removing the last key leaves its value standing. */
export function removeKey(a: unknown, f: number): Animated {
  const keys = keysOf(a), here = keyAt(a, f);
  if (!keys || !here) return a as Animated;
  const rest = keys.filter((k) => k !== here);
  return rest.length ? { keys: rest } : here.v;
}
/** Dropping a key on another one replaces it. */
export function moveKey(a: unknown, from: number, to: number): Animated {
  const keys = keysOf(a), here = keyAt(a, from), f = Math.round(to);
  if (!keys || !here) return a as Animated;
  return sorted([...keys.filter((k) => k !== here && Math.abs(k.f - f) >= 0.5), { ...here, f }]);
}
/** Easing belongs to the key a move starts from. */
export function setEase(a: unknown, f: number, ease: Ease | undefined): Animated {
  const keys = keysOf(a), here = keyAt(a, f);
  if (!keys || !here) return a as Animated;
  return { keys: keys.map((k) => { if (k !== here) return k; const { ease: _old, ...rest } = k; return ease ? { ...rest, ease } : rest; }) };
}

export const neighbours = (a: unknown, f: number): { prev: number | null; next: number | null } => {
  const fs = (keysOf(a) ?? []).map((k) => k.f);
  return { prev: fs.filter((x) => x < f - 0.5).at(-1) ?? null, next: fs.find((x) => x > f + 0.5) ?? null };
};

/** Reads and writes nested values by path, such as "transform.x" or "effects.2.params.radius". */
export function getPath(o: unknown, path: string): unknown {
  let v = o as any;
  for (const part of path.split('.')) { if (v === undefined || v === null) return undefined; v = v[part]; }
  return v;
}
export function setPath(o: unknown, path: string, value: unknown): void {
  const parts = path.split('.'), last = parts.pop()!;
  let v = o as any;
  for (const part of parts) v = v[part] ??= {};
  if (value === undefined) delete v[last]; else v[last] = value;
}
