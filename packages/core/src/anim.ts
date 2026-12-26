import type { Anim, Ease, EaseName, Key, Vec2, Vec3, Vec4 } from './schema.ts';
import { evalExpression } from './expression.ts';

const { sin, cos, pow, PI, sqrt, exp } = Math;

const EASES: Record<EaseName, (t: number) => number> = {
  linear: (t) => t,
  hold: () => 0,
  in: (t) => t * t,
  out: (t) => 1 - (1 - t) * (1 - t),
  inOut: (t) => (t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2),
  inExpo: (t) => (t === 0 ? 0 : pow(2, 10 * t - 10)),
  outExpo: (t) => (t === 1 ? 1 : 1 - pow(2, -10 * t)),
  inOutExpo: (t) => (t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? pow(2, 20 * t - 10) / 2 : (2 - pow(2, -20 * t + 10)) / 2),
  inBack: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
  outBack: (t) => 1 + 2.70158 * pow(t - 1, 3) + 1.70158 * pow(t - 1, 2),
  inOutBack: (t) => {
    const c = 1.70158 * 1.525;
    return t < 0.5 ? (pow(2 * t, 2) * ((c + 1) * 2 * t - c)) / 2 : (pow(2 * t - 2, 2) * ((c + 1) * (t * 2 - 2) + c) + 2) / 2;
  },
  outElastic: (t) => (t === 0 ? 0 : t === 1 ? 1 : pow(2, -10 * t) * sin(((t * 10 - 0.75) * 2 * PI) / 3) + 1),
  outBounce: (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  const by = (t: number) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 32; i++) {
    const v = bx(t);
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return by(t);
}

/** Closed-form damped spring from 0 to 1; `sec` is real elapsed time. */
export function spring(sec: number, stiffness: number, damping: number, mass = 1): number {
  if (sec <= 0) return 0;
  const w0 = sqrt(stiffness / mass);
  const z = damping / (2 * sqrt(stiffness * mass));
  if (z < 1) {
    const wd = w0 * sqrt(1 - z * z);
    return 1 - exp(-z * w0 * sec) * (cos(wd * sec) + ((z * w0) / wd) * sin(wd * sec));
  }
  return 1 - exp(-w0 * sec) * (1 + w0 * sec);
}

/** `t` is 0..1 between the keys; `spanSec` lets springs run on real time. */
export function ease(e: Ease | undefined, t: number, spanSec = 1): number {
  const x = Math.min(1, Math.max(0, t));
  if (!e) return EASES.inOutCubic(x);
  if (typeof e === 'string') return EASES[e](x);
  if ('bezier' in e) return cubicBezier(...e.bezier, x);
  if (x >= 1) return 1;
  return spring(x * spanSec, e.spring.stiffness, e.spring.damping, e.spring.mass);
}

type Num = number | number[];
const isKeys = (a: unknown): a is { keys: Key<Num>[] } => typeof a === 'object' && a !== null && !Array.isArray(a) && 'keys' in a;
const isExpr = (a: unknown): a is { expr: string; base?: Num } => typeof a === 'object' && a !== null && !Array.isArray(a) && 'expr' in a;
export const isAnimated = (a: unknown): boolean => isKeys(a) || isExpr(a);

export interface AnimContext { fps: number; duration: number; seed?: number; vars?: Record<string, number> }

function lerp(a: Num, b: Num, t: number): Num {
  if (typeof a === 'number') return a + ((b as number) - a) * t;
  return a.map((v, i) => v + ((b as number[])[i] - v) * t);
}

export function evalKeys<T extends Num>(keys: Key<T>[], f: number, fps: number): T {
  if (f <= keys[0].f) return keys[0].v;
  const last = keys[keys.length - 1];
  if (f >= last.f) return last.v;
  let i = 0;
  while (f >= keys[i + 1].f) i++;
  const a = keys[i], b = keys[i + 1];
  const span = b.f - a.f;
  return lerp(a.v, b.v, ease(a.ease, (f - a.f) / span, span / fps)) as T;
}

/** Evaluate an animated value at clip-relative frame `f` (may be fractional, e.g. for motion-blur sub-frames). */
export function at(a: Anim<number>, f: number, ctx: AnimContext): number;
export function at(a: Anim<Vec2>, f: number, ctx: AnimContext): Vec2;
export function at(a: Anim<Vec3>, f: number, ctx: AnimContext): Vec3;
export function at(a: Anim<Vec4>, f: number, ctx: AnimContext): Vec4;
export function at(a: Anim<any>, f: number, ctx: AnimContext): any {
  if (isKeys(a)) return evalKeys(a.keys, f, ctx.fps);
  if (isExpr(a)) return evalExpression(a.expr, { f, t: f / ctx.fps, d: ctx.duration, p: ctx.duration > 0 ? f / ctx.duration : 0, seed: ctx.seed ?? 1, value: a.base ?? 0, ...ctx.vars });
  return a;
}

/** Shorthand for building keyframes: keys([0, 1], [12, 1.2, 'outCubic']) */
export function keys<T>(...ks: [number, T, Ease?][]): Anim<T> {
  if (ks.length === 1) return ks[0][1];
  return { keys: ks.map(([f, v, e]) => (e ? { f, v, ease: e } : { f, v })) } as Anim<T>;
}
