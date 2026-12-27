/**
 * Shaping movement: the geometry behind the curve editor and the path drawn on the picture.
 * A segment runs from one key to the next and its easing sits on the key it starts from. Handles are that easing's Bézier
 * points expressed in frames and values, so what is dragged is exactly what the renderer plays.
 */
import { type AnimContext, type Ease, type Key, type VisualClip } from '@cut/core';
import { bezierOf, insertKey, keyAt, keysOf, NAMED, roundBezier as round, tidy, valueAt, type Animated, type Bez, type Value } from './keys.ts';

export { bezierOf, insertKey, NAMED, splitBezier, type Bez } from './keys.ts';

type K = Key<Value>;
export const parts = (v: Value): number[] => (Array.isArray(v) ? v : [v]);
const withPart = (v: Value, i: number, n: number): Value => (Array.isArray(v) ? v.map((x, j) => (j === i ? n : x)) : n);

// ───────────── handles ─────────────

export type Arm = 'in' | 'out';
/** Two equal values have no height to put a handle on, so the later one is moved by this much. Nobody will see it. */
const HAIR = 1e-4;
interface Segment { i: number; from: K; to: K }
function segment(keys: K[], f: number, arm: Arm): Segment | null {
  const i = keys.findIndex((k) => Math.abs(k.f - f) < 0.5), n = arm === 'out' ? i : i - 1;
  return i < 0 || n < 0 || n + 1 >= keys.length ? null : { i: n, from: keys[n], to: keys[n + 1] };
}
export interface Point { f: number; v: number }
/** Where a key's handle sits, in frames and values of one part of the property. */
export function armOf(a: unknown, f: number, arm: Arm, part: number): Point | null {
  const s = segment((keysOf(a) ?? []) as K[], f, arm), b = s && bezierOf(s.from.ease);
  if (!s || !b) return null;
  const [x, y] = arm === 'out' ? [b[0], b[1]] : [b[2], b[3]], v0 = parts(s.from.v)[part], v1 = parts(s.to.v)[part];
  return { f: s.from.f + x * (s.to.f - s.from.f), v: v0 + y * (v1 - v0) };
}
function setArm(keys: K[], f: number, arm: Arm, part: number, to: Point): K[] {
  const s = segment(keys, f, arm);
  if (!s) return keys;
  const out = [...keys], b: Bez = bezierOf(s.from.ease) ?? [1 / 3, 1 / 3, 2 / 3, 2 / 3], x = Math.min(1, Math.max(0, (to.f - s.from.f) / (s.to.f - s.from.f))), v0 = parts(s.from.v)[part];
  let v1 = parts(s.to.v)[part], y = arm === 'out' ? b[1] : b[3];
  const others = parts(s.from.v).some((v, i) => i !== part && Math.abs(v - parts(s.to.v)[i]) > HAIR * 2);
  if (Math.abs(v1 - v0) < HAIR / 2 && !others && Math.abs(to.v - v0) > HAIR * 2) { v1 = v0 + HAIR; out[s.i + 1] = { ...s.to, v: withPart(s.to.v, part, v1) }; if (arm === 'out') b[3] = 1; else b[1] = 0; }
  if (Math.abs(v1 - v0) >= HAIR / 2) y = (to.v - v0) / (v1 - v0);
  const next: Bez = arm === 'out' ? [x, y, b[2], b[3]] : [b[0], b[1], x, y];
  out[s.i] = { ...s.from, ease: { bezier: round(next) } };
  return out;
}
/** Value change per frame along a handle; null when it has no length to tell. */
const slope = (k: Point, h: Point | null): number | null => (h && Math.abs(h.f - k.f) > 0.01 ? (h.v - k.v) / (h.f - k.f) : null);
/** Moves one handle. The one across the key keeps in line with it, so the movement stays smooth, unless `alone`. */
export function dragArm(a: unknown, f: number, arm: Arm, part: number, to: Point, alone = false): Animated {
  const keys = keysOf(a) as K[] | null, here = keyAt(a, f) as K | null;
  if (!keys || !here) return a as Animated;
  const key: Point = { f: here.f, v: parts(here.v)[part] }, other: Arm = arm === 'in' ? 'out' : 'in', across = armOf(a, f, other, part), was = slope(key, armOf(a, f, arm, part)), theirs = slope(key, across);
  // A handle never reaches past its own key.
  const p = { f: arm === 'out' ? Math.max(to.f, here.f) : Math.min(to.f, here.f), v: to.v };
  let next = setArm(keys, f, arm, part, p);
  const now = slope(key, p), inLine = was !== null && theirs !== null && Math.abs(Math.atan(was) - Math.atan(theirs)) < 0.02;
  if (!alone && inLine && now !== null && across) next = setArm(next, f, other, part, { f: across.f, v: key.v + now * (across.f - key.f) });
  return { keys: next };
}

// ───────────── several keys at once ─────────────

const has = (frames: number[], k: K): boolean => frames.some((f) => Math.abs(f - k.f) < 0.5);
/** Moves keys in time together, and one part of their value. Keys they land on are replaced. */
export function moveKeys(a: unknown, frames: number[], by: number, up = 0, part = 0): Animated {
  const keys = keysOf(a) as K[] | null;
  if (!keys) return a as Animated;
  const mine = keys.filter((k) => has(frames, k)), d = Math.max(Math.round(by), -Math.min(...mine.map((k) => k.f)));
  const moved = mine.map((k) => ({ ...k, f: k.f + d, v: up ? withPart(k.v, part, tidy(parts(k.v)[part] + up)) : k.v }));
  return { keys: [...keys.filter((k) => !mine.includes(k) && !moved.some((m) => Math.abs(m.f - k.f) < 0.5)), ...moved].sort((x, y) => x.f - y.f) };
}
/** Removing every key leaves the last removed value standing. */
export function removeKeys(a: unknown, frames: number[]): Animated {
  const keys = keysOf(a) as K[] | null;
  if (!keys) return a as Animated;
  const rest = keys.filter((k) => !has(frames, k));
  return rest.length ? { keys: rest } : keys.find((k) => has(frames, k))!.v;
}
export function easeKeys(a: unknown, frames: number[], ease: Ease): Animated {
  const keys = keysOf(a) as K[] | null;
  return keys ? { keys: keys.map((k, i) => (has(frames, k) && i < keys.length - 1 ? { ...k, ease } : k)) } : (a as Animated);
}
/** Lets the movement run through these keys at an even speed instead of stopping at each. Where it turns back it still stops. */
export function smoothKeys(a: unknown, frames: number[]): Animated {
  const all = keysOf(a) as K[] | null;
  if (!all) return a as Animated;
  let keys: K[] = all;
  for (let i = 1; i < keys.length - 1; i++) {
    const p: K = keys[i - 1], k: K = keys[i], n: K = keys[i + 1];
    if (!has(frames, k)) continue;
    const d1 = parts(k.v).map((v, j) => v - parts(p.v)[j]), d2 = parts(n.v).map((v, j) => v - parts(k.v)[j]), l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
    const pace = d1.reduce((s, v, j) => s + v * d2[j], 0) <= 0 ? 0 : (l1 + l2) / (n.f - p.f);
    const before = bezierOf(p.ease) ?? NAMED.linear, after = bezierOf(k.ease) ?? NAMED.linear;
    keys = keys.map((x, j) => (j === i - 1 ? { ...x, ease: { bezier: round([before[0], before[1], 2 / 3, l1 ? 1 - (pace * (k.f - p.f)) / l1 / 3 : 1]) } } : j === i ? { ...x, ease: { bezier: round([1 / 3, l2 ? (pace * (n.f - k.f)) / l2 / 3 : 0, after[2], after[3]]) } } : x));
  }
  return { keys };
}
/** Comes to rest at these keys. */
export function restKeys(a: unknown, frames: number[]): Animated {
  const keys = keysOf(a) as K[] | null;
  if (!keys) return a as Animated;
  return { keys: keys.map((k, i) => {
    if (i === keys.length - 1) return k;
    const out = has(frames, k), into = has(frames, keys[i + 1]), b = bezierOf(k.ease) ?? NAMED.inOutCubic;
    return out || into ? { ...k, ease: { bezier: round([out ? Math.max(0.3, b[0]) : b[0], out ? 0 : b[1], into ? Math.min(0.7, b[2]) : b[2], into ? 1 : b[3]]) } } : k;
  }) };
}

// ───────────── drawing ─────────────

/** Points of the curve between two frames, denser where it bends. Holds are drawn as steps. */
export function sample(a: unknown, ctx: AnimContext, from: number, to: number, count: number, part: number, fallback: Value): Point[] {
  const at = new Set<number>(), keys = keysOf(a) ?? [];
  for (let i = 0; i <= count; i++) at.add(from + ((to - from) * i) / count);
  for (const k of keys) if (k.f >= from && k.f <= to) { at.add(k.f); if (k.f - 1e-3 >= from) at.add(k.f - 1e-3); }
  return [...at].sort((x, y) => x - y).map((f) => ({ f, v: parts(valueAt(a, f, ctx, fallback))[part] }));
}
/** Round steps for a scale: 1, 2 or 5 times a power of ten. */
export function gridLines(lo: number, hi: number, most: number): number[] {
  const raw = (hi - lo) / Math.max(1, most), p = 10 ** Math.floor(Math.log10(raw || 1)), step = [1, 2, 5, 10].map((n) => n * p).find((n) => n >= raw) ?? p * 10, out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

// ───────────── the path on the picture ─────────────

type Moving = Pick<VisualClip, 'transform' | 'duration'>;
export interface PathKey { f: number; x: number; y: number; in: [number, number] | null; out: [number, number] | null }
/** Frames where a clip's position is set, or null when it stands still or is driven by an expression. */
export function pathFrames(c: Moving): number[] | null {
  const { x, y } = c.transform, kx = keysOf(x), ky = keysOf(y);
  if ((!kx && typeof x !== 'number') || (!ky && typeof y !== 'number')) return null;
  const frames = [...new Set([...(kx ?? []), ...(ky ?? [])].map((k) => k.f))].sort((a, b) => a - b);
  return frames.length > 1 ? frames : null;
}
/** Both directions with a key at every stop, so a point on the path can be moved as one thing. */
export function alignPath(c: Moving, frames: number[], ctx: AnimContext): { x: Animated; y: Animated } {
  const full = (a: unknown): Animated => { const start: Animated = keysOf(a) ? (a as Animated) : { keys: [{ f: frames[0], v: a as number }] }; return frames.reduce<Animated>((v, f) => insertKey(v, f, ctx), start); };
  return { x: full(c.transform.x), y: full(c.transform.y) };
}
export function pathKeys(c: Moving, ctx: AnimContext): PathKey[] {
  const frames = pathFrames(c);
  if (!frames) return [];
  const { x, y } = alignPath(c, frames, ctx), arm = (f: number, side: Arm): [number, number] | null => { const a = armOf(x, f, side, 0), b = armOf(y, f, side, 0); return a && b ? [a.v, b.v] : null; };
  return frames.map((f) => ({ f, x: valueAt(x, f, ctx, 0), y: valueAt(y, f, ctx, 0), in: arm(f, 'in'), out: arm(f, 'out') }));
}
/** Moves one stop of the path and leaves its handles in place around it. */
export function movePathKey(c: Moving, f: number, to: [number, number], ctx: AnimContext): { x: Animated; y: Animated } {
  const frames = pathFrames(c) ?? [f], p = alignPath(c, frames.some((n) => Math.abs(n - f) < 0.5) ? frames : [...frames, f].sort((a, b) => a - b), ctx);
  const put = (a: Animated, v: number): Animated => ({ keys: keysOf(a)!.map((k) => (Math.abs(k.f - f) < 0.5 ? { ...k, v } : k)) });
  return { x: put(p.x, to[0]), y: put(p.y, to[1]) };
}
/** Bends the path. The opposite handle turns with it, keeping its length, unless `alone`. */
export function bendPath(c: Moving, f: number, arm: Arm, to: [number, number], ctx: AnimContext, alone = false): { x: Animated; y: Animated } {
  const p = alignPath(c, pathFrames(c)!, ctx), [me] = pathKeys(c, ctx).filter((k) => Math.abs(k.f - f) < 0.5), other: Arm = arm === 'in' ? 'out' : 'in', across = me[other], was = me[arm];
  const set = (a: Animated, side: Arm, v: number): Animated => { const h = armOf(a, f, side, 0); return { keys: setArm(keysOf(a) as K[], f, side, 0, { f: h?.f ?? f + (side === 'out' ? 1 : -1), v }) }; };
  let x = set(p.x, arm, to[0]), y = set(p.y, arm, to[1]);
  if (!alone && across && was) {
    const angle = (q: [number, number]) => Math.atan2(q[1] - me.y, q[0] - me.x), len = (q: [number, number]) => Math.hypot(q[0] - me.x, q[1] - me.y), a = len(was), b = len(across);
    const turn = Math.abs(Math.cos(angle(was) - angle(across)) + 1) < 0.01;
    // Handles that were still folded into the key open together.
    if (a < 0.5 && b < 0.5) { x = set(x, other, me.x * 2 - to[0]); y = set(y, other, me.y * 2 - to[1]); }
    else if (turn && len(to) > 0.5) { const k = b / len(to); x = set(x, other, me.x - (to[0] - me.x) * k); y = set(y, other, me.y - (to[1] - me.y) * k); }
  }
  return { x, y };
}
