/**
 * Movement that can be used again. It is stored relative to where a clip rests: positions as a share of the frame, scale
 * as a factor, times in seconds from the nearer end. The same preset then suits a small label and a full-frame shot, in a
 * vertical cut or a wide one, on a clip of any length.
 */
import { Ease, Effect, fpsNumber, newId, TextAnim, type AnimContext, type Clip, type Key, type Project, type Sequence, type VisualClip } from '@cut/core';
import { z } from 'zod';
import { exprOf, keysOf, setPath, valueAt, type Animated } from './keys.ts';

const Way = z.enum(['x', 'y', 'scale', 'rotation', 'opacity', 'rotX', 'rotY']);
type Way = z.infer<typeof Way>;
export const Motion = z.object({
  id: z.string(), name: z.string().min(1).max(60),
  moves: z.array(z.object({
    way: Way,
    keys: z.array(z.object({ from: z.enum(['start', 'end']), sec: z.number(), v: z.number(), ease: Ease.optional() })).optional(),
    /** An expression, with `value` standing for the clip's own resting value. */
    expr: z.string().max(800).optional(),
  })).default([]),
  text: z.object({ in: TextAnim.optional(), out: TextAnim.optional() }).optional(),
  effects: z.array(Effect).optional(),
});
export type Motion = z.infer<typeof Motion>;

const RESTING: Record<Way, number> = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, rotX: 0, rotY: 0 };
const TIMES: Way[] = ['scale', 'opacity'];
const unit = (w: Way, s: Pick<Sequence, 'width' | 'height'>): number => (w === 'x' ? s.width : w === 'y' ? s.height : 1);
const tidy = (n: number): number => Number(n.toFixed(5));

/** The value a clip settles on: where it holds still, or where it comes from when it never does. */
export function restOf(a: unknown, ctx: AnimContext, fallback: number): number {
  const keys = keysOf(a) as Key<number>[] | null;
  if (!keys) return exprOf(a) !== null ? ((a as { base?: number }).base ?? fallback) : valueAt(a, 0, ctx, fallback);
  const first = keys[0], last = keys.at(-1)!, flat = keys.slice(1).map((k, i) => ({ v: k.v, len: Math.abs(k.v - keys[i].v) < 1e-6 ? k.f - keys[i].f : 0 })).sort((x, y) => y.len - x.len)[0];
  if (flat && flat.len > ctx.duration * 0.25) return flat.v;
  const before = first.f, after = ctx.duration - last.f;
  return after > before && after > ctx.duration * 0.2 ? last.v : first.v;
}

/**
 * Index of the first key that belongs to the end of the clip. Movement that stops well before the end is all entrance, and
 * keeps its pace on a longer clip. Otherwise the exit begins at the last hold, or halfway when nothing holds still.
 */
function exitOf(keys: Key<number>[], duration: number): number {
  if (keys.at(-1)!.f < duration * 0.75) return keys.length;
  const hold = keys.findLastIndex((k, i) => i < keys.length - 1 && (k.ease === 'hold' || k.v === keys[i + 1].v));
  if (hold >= 0) return hold + 1;
  const half = keys.findIndex((k) => k.f > duration / 2);
  return half < 0 ? keys.length : half;
}

/** The movement of a clip as a preset, or a sentence about why there is none to keep. */
export function takeMotion(c: Clip, s: Sequence, name: string, ctx: AnimContext): Motion | string {
  if (!('transform' in c)) return 'Only clips in the picture have movement to keep.';
  const fps = fpsNumber(s.fps), moves: Motion['moves'] = [];
  for (const way of Way.options) {
    const a = (c.transform as Record<string, unknown>)[way], keys = keysOf(a) as Key<number>[] | null, expr = exprOf(a), rest = restOf(a, ctx, RESTING[way]);
    if (expr !== null) moves.push({ way, expr });
    if (!keys || keys.length < 2) continue;
    const exit = exitOf(keys, c.duration);
    moves.push({ way, keys: keys.map((k, i) => { const late = i >= exit; return { from: late ? 'end' : 'start', sec: tidy((late ? c.duration - k.f : k.f) / fps), v: tidy(TIMES.includes(way) ? k.v / (rest || 1) : (k.v - rest) / unit(way, s)), ...(k.ease !== undefined && { ease: k.ease }) }; }) });
  }
  const text = c.kind === 'text' && (c.animIn || c.animOut) ? { ...(c.animIn && { in: c.animIn }), ...(c.animOut && { out: c.animOut }) } : undefined;
  const effects = (c as VisualClip).effects.filter((e) => e.enabled && (e.type === 'shake' || e.type === 'motion-blur' || Object.values(e.params).some((v) => keysOf(v) || exprOf(v) !== null)));
  if (!moves.length && !text && !effects.length) return 'This clip does not move, so there is nothing to keep.';
  return Motion.parse(JSON.parse(JSON.stringify({ id: newId('mov'), name, moves, text, effects: effects.length ? effects : undefined })));
}

/** Puts a preset on a clip, around the place and size it has now. Its other settings stay. */
export function giveMotion(c: Clip, s: Sequence, m: Motion, ctx: AnimContext): void {
  if (!('transform' in c)) throw new Error('Only clips in the picture can move.');
  const fps = fpsNumber(s.fps), t = c.transform as Record<string, unknown>;
  for (const way of Way.options) {
    const a = t[way], rest = restOf(a, ctx, RESTING[way]), move = m.moves.find((x) => x.way === way);
    if (!move) { if (keysOf(a) || exprOf(a) !== null) t[way] = rest; continue; } // one movement at a time, or two would fight
    if (move.expr) { t[way] = { expr: move.expr, base: rest }; continue; }
    const list = move.keys ?? [], lead = Math.max(0, ...list.filter((k) => k.from === 'start').map((k) => k.sec)) * fps, tail = Math.max(0, ...list.filter((k) => k.from === 'end').map((k) => k.sec)) * fps;
    // On a clip shorter than the movement, everything is squeezed by the same amount instead of overlapping.
    const fit = Math.min(1, c.duration / Math.max(1, lead + tail)), used = new Set<number>(), keys: Key<number>[] = [];
    for (const k of list) {
      let f = Math.round(k.from === 'start' ? k.sec * fps * fit : c.duration - k.sec * fps * fit);
      while (used.has(f)) f++;
      used.add(f);
      keys.push({ f, v: tidy(TIMES.includes(way) ? k.v * rest : rest + k.v * unit(way, s)), ...(k.ease !== undefined && { ease: k.ease }) });
    }
    t[way] = { keys: keys.sort((x, y) => x.f - y.f) } satisfies Animated;
  }
  if (c.kind === 'text' && m.text) { for (const side of ['in', 'out'] as const) { const v = m.text[side]; setPath(c, side === 'in' ? 'animIn' : 'animOut', v && JSON.parse(JSON.stringify(v))); } }
  for (const e of m.effects ?? []) { const list = (c as VisualClip).effects, copy = { ...(JSON.parse(JSON.stringify(e)) as typeof e), id: newId('fx') }, i = list.findIndex((x) => x.type === e.type); if (i >= 0) list[i] = copy; else list.push(copy); }
}

const move = (way: Way, ...keys: ['start' | 'end', number, number, Ease?][]) => ({ way, keys: keys.map(([from, sec, v, ease]) => ({ from, sec, v, ...(ease && { ease }) })) });
/** A few movements that are right most of the time. */
export const BUILT_IN: Motion[] = [
  { id: 'push', name: 'Slow push in', moves: [move('scale', ['start', 0, 1, 'linear'], ['end', 0, 1.08])] },
  { id: 'pull', name: 'Slow pull out', moves: [move('scale', ['start', 0, 1.08, 'linear'], ['end', 0, 1])] },
  { id: 'drift', name: 'Drift sideways', moves: [move('x', ['start', 0, 0.022, 'linear'], ['end', 0, -0.022]), move('scale', ['start', 0, 1.05], ['end', 0, 1.05])] },
  { id: 'rise', name: 'Rise in', moves: [move('y', ['start', 0, 0.045, { bezier: [0.16, 1, 0.3, 1] }], ['start', 0.5, 0]), move('opacity', ['start', 0, 0, 'out'], ['start', 0.25, 1])] },
  { id: 'pop', name: 'Pop in', moves: [move('scale', ['start', 0, 0.6, { spring: { stiffness: 320, damping: 18, mass: 1 } }], ['start', 0.7, 1]), move('opacity', ['start', 0, 0, 'linear'], ['start', 0.08, 1])] },
  { id: 'arc', name: 'Swing in', moves: [move('x', ['start', 0, -0.32, { bezier: [0.2, 0.75, 0.35, 1] }], ['start', 0.75, 0]), move('y', ['start', 0, 0.14, { bezier: [0.2, -0.35, 0.35, 1] }], ['start', 0.75, 0]), move('rotation', ['start', 0, -9, { bezier: [0.2, 0.5, 0.35, 1] }], ['start', 0.75, 0]), move('opacity', ['start', 0, 0, 'linear'], ['start', 0.15, 1])] },
  { id: 'inout', name: 'Rise in, sink out', moves: [move('y', ['start', 0, 0.035, 'outCubic'], ['start', 0.4, 0], ['end', 0.3, 0, 'inCubic'], ['end', 0, 0.025]), move('opacity', ['start', 0, 0, 'out'], ['start', 0.25, 1], ['end', 0.25, 1, 'in'], ['end', 0, 0])] },
  { id: 'hand', name: 'Handheld', moves: [{ way: 'x', expr: 'value + wiggle(0.9, 7)' }, { way: 'y', expr: 'value + wiggle(0.8, 9, 1)' }, { way: 'rotation', expr: 'value + wiggle(0.6, 0.45, 2)' }, { way: 'scale', expr: 'value * 1.03' }] },
];

/** Presets kept in this project. Anything unreadable is left out, not guessed at. */
export const projectMotions = (p: Project): Motion[] => { const list = p.settings.motions; return Array.isArray(list) ? list.flatMap((x) => { const r = Motion.safeParse(x); return r.success ? [r.data] : []; }) : []; };
const SHELF = 'cut.motions';
/** Presets from any project opened in this browser. */
export function shelfMotions(): Motion[] { try { const list = JSON.parse(localStorage.getItem(SHELF) ?? '[]') as unknown[]; return list.flatMap((x) => { const r = Motion.safeParse(x); return r.success ? [r.data] : []; }); } catch { return []; } }
export function shelve(m: Motion): void { try { localStorage.setItem(SHELF, JSON.stringify([m, ...shelfMotions().filter((x) => x.id !== m.id)].slice(0, 80))); } catch { /* private window: the project still has it */ } }
export function unshelve(id: string): void { try { localStorage.setItem(SHELF, JSON.stringify(shelfMotions().filter((x) => x.id !== id))); } catch { /* nothing was kept */ } }
