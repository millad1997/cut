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

/** Changes what is seen at `f`: writes a key when the value is animated, otherwise replaces it. */
export function setValue(a: unknown, f: number, v: Value): Animated {
  const keys = keysOf(a), expr = exprOf(a);
  if (expr !== null) return { expr, base: v };
  if (!keys) return v;
  const here = keyAt(a, f);
  return sorted(here ? keys.map((k) => (k === here ? { ...k, v } : k)) : [...keys, { f: Math.round(f), v, ...inherit(keys, f) }]);
}
/** A key added inside a move keeps that move's easing on both halves. */
function inherit(keys: Key<any>[], f: number): { ease?: Ease } {
  const before = [...keys].reverse().find((k) => k.f < f);
  return before?.ease ? { ease: before.ease } : {};
}

export function addKey(a: unknown, f: number, ctx: AnimContext, fallback: Value): Animated {
  const v = valueAt(a, f, ctx, fallback);
  return keysOf(a) ? setValue(a, f, v) : { keys: [{ f: Math.round(f), v }] };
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
export const stopAnimating = (a: unknown, f: number, ctx: AnimContext, fallback: Value): Value => valueAt(a, f, ctx, fallback);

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
