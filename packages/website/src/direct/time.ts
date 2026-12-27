/**
 * Retiming a filmed interaction. An editor decides when each tap lands; the film decides what happened in between. Seconds in
 * which nothing on the page moves are free to be stretched or skipped, so a run keeps its real motion even when it is faster.
 */
import type { Capture } from '@cut/core';
import type { SourceSpan } from '@cut/director';

/** A moment of the film and the second of the cut at which it plays. */
export interface Pin { src: number; at: number }
const FPS = 30, EPS = 1e-6;
/** Pictures further apart than this mean the page was at rest between them. */
const REST = 0.12;

interface Piece { from: number; to: number; moving: boolean }
function pieces(c: Capture, a: number, b: number): Piece[] {
  const times = c.frames.map((f) => f.t).filter((t) => t > a + EPS && t < b - EPS), out: Piece[] = [];
  let at = a;
  const push = (to: number, moving: boolean) => { if (to - at < EPS) return; const last = out.at(-1); if (last?.moving === moving) last.to = to; else out.push({ from: at, to, moving }); at = to; };
  for (const t of times) { if (t - at > REST) { push(t - 0.034, false); push(t, true); } else push(t, true); }
  if (b - at > REST && times.length) push(b, false); else push(b, !times.length ? false : b - at <= REST);
  return out;
}

/** Spans for a `captureClip` that starts at the first pin, so that every pin plays on its frame. Pins ascend in both columns. */
export function playPins(c: Capture, pins: Pin[], /** Nothing comes after: the finger does not set off for a tap this shot never shows. */ over = false): SourceSpan[] {
  if (over && pins.length > 1) { const z = pins[pins.length - 1], at = z.at - 1 / FPS; pins = [...pins.slice(0, -1), { src: z.src, at }, z]; }
  const out: SourceSpan[] = [];
  const fr = (s: number) => Math.round(s * FPS);
  for (let i = 1; i < pins.length; i++) {
    const a = pins[i - 1], b = pins[i], want = fr(b.at) - fr(a.at);
    if (want <= 0) continue;
    if (b.src - a.src < EPS) { out.push({ from: a.src, to: a.src, dur: want / FPS }); continue; }
    const list = pieces(c, a.src, b.src), moving = list.filter((p) => p.moving).reduce((s, p) => s + p.to - p.from, 0), still = b.src - a.src - moving, need = want / FPS;
    // Motion plays in real time when there is room; otherwise everything is sped up together and rests are skipped.
    const room = need - moving, fast = room < 0 ? need / moving : 1, slow = still > EPS ? Math.max(0, room) / still : 0;
    let left = want, t = 0, done = 0;
    list.forEach((p, k) => {
      t += (p.to - p.from) * (p.moving ? fast : slow);
      const n = k === list.length - 1 ? left : Math.min(left, fr(t) - done);
      if (n <= 0) return;
      out.push({ from: p.from, to: p.to, dur: n / FPS });
      left -= n; done += n;
    });
    // Nothing on film moves here and there was no rest to stretch: hold the last picture.
    if (left > 0) out.push({ from: b.src, to: b.src, dur: left / FPS });
  }
  return out;
}
/** One picture of the film held from one second of the cut to another. */
export const held = (src: number, from: number, to: number): SourceSpan[] => [{ from: src, to: src, dur: Math.max(1, Math.round(to * FPS) - Math.round(from * FPS)) / FPS }];
/** Seconds before the body in which the finger is already on its way. */
export const LEAD = 0.4;
/** Holds the picture before a tap, then plays into it, so that the finger arrives by the time the tap is due. */
export function arriving(c: Capture, src: number, from: number, to: number): SourceSpan[] {
  // Not further back than the last change on the page: a value half typed would be seen being finished.
  const rest = c.frames.findLast((f) => f.t <= src + EPS)?.t ?? 0, run = Math.floor(Math.min(LEAD, src - rest - 0.01, to - from - 1 / FPS) * FPS + EPS) / FPS, wait = (Math.round(to * FPS) - Math.round(from * FPS)) / FPS - run;
  return run < 0.1 ? held(src, from, to) : [{ from: src - run, to: src - run, dur: wait }, { from: src - run, to: src, dur: run }];
}
/** The film run backwards as a row of stills, newest first: how a result came undone, in a flash. */
export function rewind(states: number[], seconds: number): SourceSpan[] {
  const frames = Math.max(states.length, Math.round(seconds * FPS)), each = frames / states.length;
  let done = 0;
  return states.map((s, i) => { const n = Math.round(each * (i + 1)) - done; done += n; return { from: s, to: s, dur: n / FPS }; });
}
/** Seconds between taps in beats: steady at first, tighter in the middle of a long run, and never faster than a finger could go. */
export function tapBeats(taps: number, budget: number): number[] {
  if (taps < 2) return [];
  const gaps = Array.from({ length: taps - 1 }, () => 1);
  const total = () => gaps.reduce((a, b) => a + b, 0);
  // Halve gaps from the middle outwards until the run fits.
  const order = gaps.map((_, i) => i).sort((a, b) => Math.abs(a - (gaps.length - 1) / 2) - Math.abs(b - (gaps.length - 1) / 2));
  for (const step of [0.5, 0.25]) for (const i of order) { if (total() <= budget + EPS) return gaps; gaps[i] = step; }
  return gaps;
}
