/** Where everything sits on the timeline canvas, and what is under the pointer. */
import { clipEnd, type Clip, type Sequence, type Track } from '@cut/core';

export const RULER = 26;
/** Row under the ruler for locks. */
export const LOCKS = 14;
export const TOP = RULER + LOCKS;
export const GAP = 2;
/** Track heights are stored for a roomy window; the timeline shows them tighter so more tracks fit. */
export const LANE_SCALE = 0.64;

export interface Lane { track: Track; y: number; h: number }
const heightOf = (t: Track): number => Math.max(24, Math.min(140, Math.round(t.height * LANE_SCALE)));
/** Top layer first, the way the picture stacks; sound underneath. */
export function lanesOf(seq: Sequence): Lane[] {
  const order = [...seq.tracks.filter((t) => t.kind !== 'audio').reverse(), ...seq.tracks.filter((t) => t.kind === 'audio')];
  let y = 0;
  return order.map((track) => { const h = heightOf(track), lane = { track, y, h }; y += h + GAP; return lane; });
}
export const lanesHeight = (lanes: Lane[]): number => { const l = lanes.at(-1); return l ? l.y + l.h + GAP : 0; };

export type Hit =
  | { zone: 'ruler'; frame: number; marker?: string; comment?: string; edge?: 'in' | 'out' }
  | { zone: 'lock'; frame: number; lock?: string }
  | { zone: 'clip'; frame: number; lane: Lane; clip: Clip; part: 'body' | 'in' | 'out' | 'fadeIn' | 'fadeOut' }
  | { zone: 'cut'; frame: number; lane: Lane; left: Clip; right: Clip }
  | { zone: 'lane'; frame: number; lane: Lane | null };

/** Where the fade handles of a sound sit, in pixels from the clip's left edge. Kept off the very edge, which trims. */
export function fadeSpots(c: { fadeIn: number; fadeOut: number; duration: number }, scale: number): { in: number; out: number } | null {
  const w = c.duration * scale;
  return w < 48 ? null : { in: Math.max(12, c.fadeIn * scale), out: Math.min(w - 12, w - c.fadeOut * scale) };
}
export const FADE_ZONE = 11;

export interface View { left: number; scale: number; scrollY: number }
export function hitTest(seq: Sequence, lanes: Lane[], v: View, range: { in: number | null; out: number | null }, x: number, y: number, comments: { id: string; frame: number }[] = []): Hit {
  const frame = v.left + x / v.scale, near = (f: number, px: number) => Math.abs((f - frame) * v.scale) <= px;
  if (y < RULER) {
    const m = [...seq.markers].filter((k) => k.kind !== 'handoff' && near(k.frame, 6)).sort((a, b) => Math.abs(a.frame - frame) - Math.abs(b.frame - frame))[0];
    const note = y < 13 && [...comments].reverse().find((k) => (frame - k.frame) * v.scale > -8 && (frame - k.frame) * v.scale < 8);
    if (note) return { zone: 'ruler', frame, comment: note.id };
    if (range.in !== null && near(range.in, 5)) return { zone: 'ruler', frame, edge: 'in' };
    if (range.out !== null && near(range.out, 5)) return { zone: 'ruler', frame, edge: 'out' };
    return { zone: 'ruler', frame, ...(m && { marker: m.id }) };
  }
  if (y < TOP) return { zone: 'lock', frame, lock: seq.locks.find((l) => frame >= l.from && frame < l.to)?.id };
  const ly = y - TOP + v.scrollY, lane = lanes.find((l) => ly >= l.y && ly < l.y + l.h) ?? null;
  if (!lane) return { zone: 'lane', frame, lane };
  const { clips } = lane.track, over = clips.find((c) => frame >= c.start && frame < clipEnd(c));
  if (over && 'fadeIn' in over && ly - lane.y < FADE_ZONE) {
    const s = fadeSpots(over, v.scale), px = (frame - over.start) * v.scale;
    if (s && Math.abs(px - s.in) < 7) return { zone: 'clip', frame, lane, clip: over, part: 'fadeIn' };
    if (s && Math.abs(px - s.out) < 7) return { zone: 'clip', frame, lane, clip: over, part: 'fadeOut' };
  }
  for (let i = 0; i + 1 < clips.length; i++) if (clipEnd(clips[i]) === clips[i + 1].start && near(clips[i + 1].start, 3)) return { zone: 'cut', frame, lane, left: clips[i], right: clips[i + 1] };
  const clip = clips.find((c) => frame >= c.start && frame < clipEnd(c)) ?? clips.find((c) => near(c.start, 3) || near(clipEnd(c), 3));
  if (!clip) return { zone: 'lane', frame, lane };
  const reach = Math.min(8, (clip.duration * v.scale) / 4);
  const part = (frame - clip.start) * v.scale < reach ? 'in' : (clipEnd(clip) - frame) * v.scale < reach ? 'out' : 'body';
  return { zone: 'clip', frame, lane, clip, part };
}

/** Spacing of ruler labels and the small ticks between them, in frames. */
export function ticks(scale: number, fps: number): { major: number; minor: number } {
  const n = Math.round(fps), steps = [1, 2, 5, 10, Math.round(n / 2), n, n * 2, n * 5, n * 10, n * 15, n * 30, n * 60, n * 120, n * 300, n * 600, n * 1800].filter((s, i, a) => s > 0 && a.indexOf(s) === i);
  const major = steps.find((s) => s * scale >= 72) ?? steps.at(-1)!;
  const minor = [...steps].reverse().find((s) => s < major && major % s === 0 && s * scale >= 7) ?? major;
  return { major, minor };
}
/** Seconds while there is room for them, frames once single frames can be told apart: 0:04 or 4:12. */
export function tickLabel(frame: number, major: number, fps: number): string {
  const n = Math.round(fps), s = Math.floor(frame / n), f = frame % n, p = (v: number) => String(v).padStart(2, '0');
  const clock = s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
  return major % n === 0 ? clock : f ? `+${f}` : clock;
}
