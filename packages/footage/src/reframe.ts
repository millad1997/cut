/**
 * Virtual camera over recorded picture. It holds still while the subject stays inside a dead zone, and otherwise makes one
 * eased move to where the subject is going to be, so a vertical frame follows a person without drifting or twitching.
 */
import { ease, type Ease, type Vec4 } from '@cut/core';
import { activity, movers, pathOf, union, type Box } from '@cut/media';
import { faceAt, unseen, voiceOf } from './people.ts';
import type { FootageAnalysis, Person } from './types.ts';

export type Subject =
  /** The person talking, or a named voice. */
  | { type: 'person'; speaker?: string; /** Someone who is not this voice: the listener. */ not?: string }
  /** Whatever moves in this span, inside `box` when given. */
  | { type: 'action'; box?: Box }
  /** Several boxes that all have to be visible. */
  | { type: 'boxes'; boxes: Box[] }
  | { type: 'whole' };
export interface Shot { crop: Vec4 | { t: number; crop: Vec4; ease?: Ease }[]; /** Width of the subject against the crop; above 1 it does not fit. */ fill: number; moves: number; /** Where the camera starts. */ first: Vec4 }
export interface Frame { width: number; height: number }

/** The largest rectangle of this shape inside the source, times `zoom` (1 = as wide as possible, 0.8 = closer). */
export function cropSize(src: Frame, aspect: number, zoom = 1): [number, number] {
  const sa = src.width / src.height;
  return aspect < sa ? [(aspect / sa) * zoom, zoom] : [zoom, (sa / aspect) * zoom];
}
const clamp = (x: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, x)));
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
/** Places a crop around a point of the source, `at` saying where in the crop that point should sit. */
export const cropAt = ([cx, cy]: [number, number], [w, h]: [number, number], at: [number, number] = [0.5, 0.5]): Vec4 => [r4(clamp(cx - w * at[0], 0, 1 - w)), r4(clamp(cy - h * at[1], 0, 1 - h)), r4(w), r4(h)];

export function personFor(a: FootageAnalysis, s: Extract<Subject, { type: 'person' }>, t: number): Person | null {
  const seen = a.people.filter((p) => unseen(p, t) < 3);
  if (s.not) return seen.find((p) => voiceOf(p, t) && voiceOf(p, t) !== s.not) ?? seen.find((p) => voiceOf(p, t) !== s.not) ?? null;
  return (s.speaker && seen.find((p) => voiceOf(p, t) === s.speaker)) || (seen.length === 1 || !s.speaker ? seen[0] ?? null : seen.find((p) => !voiceOf(p, t)) ?? null);
}

interface Goal { t: number; at: [number, number]; box: Box }
/** Where the subject is, five times a second, in clip time. */
function goals(a: FootageAnalysis, s: Subject, from: number, to: number): Goal[] {
  const out: Goal[] = [], step = 0.2, v = a.vision;
  const person = s.type === 'person' ? personFor(a, s, (from + to) / 2) : null;
  const fixed = s.type === 'boxes' ? union(s.boxes) : s.type === 'whole' || !v ? ([0, 0, 1, 1] as Box) : null;
  const moving = !person && !fixed && v ? pathOf(v, Math.floor(from * v.perSecond), Math.max(Math.floor(from * v.perSecond) + 1, Math.ceil(to * v.perSecond)), s.type === 'action' ? s.box : undefined) : [];
  const around = !person && !fixed && v ? movers(activity(v, from, to), v, 0.12)[0]?.box ?? [0.3, 0.2, 0.4, 0.6] : null;
  for (let t = 0; t <= to - from + 1e-6; t += step) {
    if (fixed) { out.push({ t, at: [fixed[0] + fixed[2] / 2, fixed[1] + fixed[3] / 2], box: fixed }); continue; }
    if (person) { const f = faceAt(person, from + t); out.push({ t, at: [f[0] + f[2] / 2, f[1] + f[3] / 2], box: f }); continue; }
    const i = Math.min(moving.length - 1, Math.round(t * v!.perSecond)), near = moving.slice(Math.max(0, i - 2), i + 3), mean = (k: 0 | 1) => near.reduce((n, p) => n + p[k], 0) / Math.max(1, near.length);
    out.push({ t, at: near.length ? [mean(0), mean(1)] : [around![0] + around![2] / 2, around![1] + around![3] / 2], box: around! });
  }
  return out;
}

export interface FrameOptions { aspect: number; zoom?: number; /** Where the subject sits in the frame, 0..1. Defaults to a face a little above the middle. */ at?: [number, number]; /** Fraction of the crop the subject may wander before the camera moves. */ dead?: number; /** Seconds of a normal move. */ move?: number; push?: number }
export function frame(a: FootageAnalysis, src: Frame, s: Subject, from: number, to: number, o: FrameOptions): Shot {
  const g = goals(a, s, from, to), size = cropSize(src, o.aspect, o.zoom), len = to - from, face = s.type === 'person' && !!personFor(a, s, (from + to) / 2);
  // In a close view a face sits lower, so that its hair stays in the picture.
  const placed = o.at ?? (face ? [0.5, 0.4] : [0.5, 0.5]), high = face ? Math.max(...g.map((x) => x.box[3])) / size[1] : 0, at: [number, number] = [placed[0], Math.max(placed[1], Math.min(0.5, high * 1.15))], dead = (o.dead ?? 0.13) * size[0], deadY = 0.16 * size[1];
  const fill = Math.max(...g.map((x) => x.box[2] / size[0]));
  // Split the span into holds: as long as every position fits in the dead zone, the camera does not move.
  const holds: { t0: number; t1: number; at: [number, number] }[] = [];
  let run: Goal[] = [];
  const range = (r: Goal[], k: 0 | 1) => Math.max(...r.map((x) => x.at[k])) - Math.min(...r.map((x) => x.at[k]));
  const close = () => { if (run.length) holds.push({ t0: run[0].t, t1: run[run.length - 1].t, at: [mean(run, 0), mean(run, 1)] }); run = []; };
  for (const x of g) { if (run.length && (range([...run, x], 0) > dead * 2 || range([...run, x], 1) > deadY * 2)) close(); run.push(x); }
  close();
  const crops = settle(holds, len, g[0].at).map((h) => ({ ...h, crop: cropAt(h.at, size, at) }));
  const keys: { t: number; crop: Vec4; ease?: Ease }[] = [{ t: 0, crop: crops[0].crop }];
  let moves = 0;
  for (let i = 1; i < crops.length; i++) {
    const p = crops[i - 1], n = crops[i], dist = Math.hypot(n.crop[0] - p.crop[0], n.crop[1] - p.crop[1]) / size[0], last = keys[keys.length - 1];
    if (dist < 0.04) { n.crop = p.crop; continue; }
    moves++;
    if (dist > 0.45 && n.t0 - p.t1 > 0.3) {
      // A walk is accompanied: the camera takes the subject's own path, smoothed so that it starts and stops gently.
      const path = g.map((x) => (x.t <= p.t1 ? p.at : x.t >= n.t0 ? n.at : x.at)), from = Math.max(last.t, p.t1 - 0.5), to = Math.min(len, n.t0 + 0.5);
      if (from > last.t + 0.02) { last.ease = 'hold'; keys.push({ t: from, crop: last.crop, ease: 'linear' }); } else last.ease = 'linear';
      for (let t = from + 0.1; t < to; t += 0.1) keys.push({ t, crop: cropAt(soft(path, t / 0.2), size, at), ease: 'linear' });
      keys.push({ t: to, crop: to >= len ? cropAt(soft(path, len / 0.2), size, at) : n.crop });
      continue;
    }
    // Leave a little early: a camera that starts late looks surprised.
    const want = (o.move ?? 0.7) * clamp(0.6 + dist * 0.8, 0.7, 2.2), mid = (p.t1 + n.t0) / 2, t0 = Math.max(last.t, Math.min(p.t1 - 0.05, mid - want * 0.55)), t1 = Math.min(len, Math.max(n.t0 + 0.1, t0 + want));
    if (t0 > last.t + 0.02) { last.ease = 'hold'; keys.push({ t: t0, crop: last.crop, ease: 'inOutCubic' }); } else last.ease = 'inOutCubic';
    keys.push({ t: t1, crop: n.crop });
  }
  if (keys.length === 1 && o.push) { const [x, y, w, h] = keys[0].crop, k = o.push; return { crop: [{ t: 0, crop: keys[0].crop, ease: 'inOut' }, { t: len, crop: [r4(x + (w * k) * at[0]), r4(y + (h * k) * at[1]), r4(w * (1 - k)), r4(h * (1 - k))] }], fill, moves: 0, first: keys[0].crop }; }
  const kept = face && fill < 0.7 ? keepInside(keys, g, size, len) : null;
  if (kept) return { crop: kept, fill, moves: Math.max(1, moves), first: kept[0].crop };
  return { crop: keys.length === 1 ? keys[0].crop : keys, fill, moves, first: keys[0].crop };
}
/**
 * A face, hair included, never touches the edge of the picture. Where the planned camera would let that happen it goes along
 * with the face instead, starting early enough to be gentle. Null when the plan already keeps its distance.
 */
function keepInside(keys: { t: number; crop: Vec4; ease?: Ease }[], g: Goal[], [w, h]: [number, number], len: number): { t: number; crop: Vec4; ease?: Ease }[] | null {
  const step = 0.1, n = Math.ceil(len / step), margin = 0.08 * w, at = (t: number): Vec4 => { const i = Math.max(0, keys.findLastIndex((k) => k.t <= t)), a = keys[i], b = keys[i + 1]; return !b || a.ease === 'hold' ? a.crop : a.crop.map((v, j) => v + (b.crop[j] - v) * ease(a.ease ?? 'linear', (t - a.t) / Math.max(1e-6, b.t - a.t))) as Vec4; };
  const planned = Array.from({ length: n + 1 }, (_, i) => at(Math.min(len, i * step))), limits = planned.map((_, i): [number, number] => {
    const t = i * step, k = Math.min(g.length - 1, Math.floor(t / 0.2)), a = g[k], b = g[Math.min(g.length - 1, k + 1)], p = Math.min(1, (t - k * 0.2) / 0.2), left = a.box[0] + (b.box[0] - a.box[0]) * p, wide = a.box[2] * 1.16, x = left - a.box[2] * 0.08;
    // The crop may start between these two places: any further and one side of the face is in the margin.
    return [Math.max(0, Math.min(1 - w, x + wide + margin - w)), Math.max(0, Math.min(1 - w, x - margin))];
  });
  const off = planned.map((c, i) => (c[0] < limits[i][0] - 1e-4 ? limits[i][0] - c[0] : c[0] > limits[i][1] + 1e-4 ? limits[i][1] - c[0] : 0));
  if (Math.max(...off.map(Math.abs)) < 0.004 * w) return null;
  // The correction is spread over the second around it, then held to the limits.
  const spread = off.map((_, i) => { let s = 0, m = 0; for (let j = -7; j <= 7; j++) { const v = off[i + j]; if (v === undefined) continue; const q = Math.exp(-(j * j) / 18); s += Math.abs(v) > 0 ? v * q * 1.6 : 0; m += q; } return s / m; });
  let xs = planned.map((c, i) => Math.min(limits[i][1], Math.max(limits[i][0], c[0] + spread[i])));
  for (let pass = 0; pass < 6; pass++) xs = xs.map((x, i) => Math.min(limits[i][1], Math.max(limits[i][0], (xs[Math.max(0, i - 1)] + 2 * x + xs[Math.min(n, i + 1)]) / 4)));
  return xs.map((x, i) => ({ t: Math.min(len, i * step), crop: [r4(x), planned[i][1], w, h].map(r4) as Vec4, ease: 'linear' as const }));
}
/** A point on the path, averaged over about half a second on both sides. */
function soft(path: [number, number][], i: number): [number, number] {
  let x = 0, y = 0, w = 0;
  for (let k = Math.floor(i) - 3; k <= Math.ceil(i) + 3; k++) { const p = path[Math.min(path.length - 1, Math.max(0, k))], g = Math.exp(-((k - i) ** 2) / 2.6); x += p[0] * g; y += p[1] * g; w += g; }
  return [x / w, y / w];
}
const mean = (r: Goal[], k: 0 | 1) => { const v = r.map((x) => x.at[k]).sort((p, q) => p - q); return (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2; };
/** A subject that keeps moving gives many short holds; they become one move from where it was to where it stops. */
function settle(h: { t0: number; t1: number; at: [number, number] }[], len: number, h0: [number, number]) {
  const out: typeof h = [];
  for (const [i, x] of h.entries()) { if (i && i < h.length - 1 && x.t1 - x.t0 < 0.7) continue; out.push({ ...x }); }
  // A shot that opens in the middle of a move starts where the subject is, not where it will be.
  if (out.length > 1 && out[0].t1 - out[0].t0 < 0.7 && len > 1.2) out[0] = { ...out[0], t1: out[0].t0, at: h0 };
  return out;
}

/** Whether several things fit into one frame of this shape, with a margin. */
export function fits(src: Frame, aspect: number, boxes: Box[], margin = 0.06): boolean { const u = union(boxes), [w, h] = cropSize(src, aspect); return u[2] <= w * (1 - margin) && u[3] <= h * (1 + 0.2); }
/** Head, shoulders and hands around a face, for framing decisions. */
export const bodyOf = ([x, y, w, h]: Box): Box => { const X = Math.max(0, x - w * 0.75), Y = Math.max(0, y - h * 0.35); return [X, Y, Math.min(1 - X, w * 2.5), Math.min(1 - Y, h * 3)]; };

