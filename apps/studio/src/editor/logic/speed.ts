/**
 * Speed changes inside a clip. A time map says which moment of the recording is shown at each frame; every stretch between
 * two of its points plays at one speed. Whatever belongs to a moment (framing that follows a subject, highlights,
 * subtitles, taps) moves along with it.
 */
import { clipEnd, fpsNumber, insertTime, mapTime, mustFindClip, rippleDelete, sourceTimeAt, unmapTime, type AudioClip, type CaptureClip, type Clip, type Sequence, type TimeMap, type Track, type VideoClip } from '@cut/core';
import { keysOf } from './keys.ts';
import { assertFree, lockReason, withLinks } from './timeline.ts';

export type Timed = VideoClip | CaptureClip;
export const isTimed = (c: Clip): c is Timed => c.kind === 'video' || c.kind === 'capture';
export const SPEED_MIN = 0.05, SPEED_MAX = 10;

export interface Stretch { f0: number; f1: number; s0: number; s1: number; /** 1 = as recorded, 0 = frozen, below 0 = backwards. */ speed: number }
export const mapOf = (c: Timed, s: Pick<Sequence, 'fps'>): TimeMap => (c.timeMap ? c.timeMap.map((k) => ({ ...k })) : [{ f: 0, s: c.kind === 'video' ? c.sourceIn : 0 }, { f: c.duration, s: sourceTimeAt(c as VideoClip, c.duration, s.fps) }]);
export function stretches(map: TimeMap, fps: number): Stretch[] {
  return map.slice(1).map((b, i) => { const a = map[i]; return { f0: a.f, f1: b.f, s0: a.s, s1: b.s, speed: b.f > a.f ? ((b.s - a.s) / (b.f - a.f)) * fps : 0 }; });
}
/** The map cut to the clip: points outside what is shown are left behind, and both ends get a point of their own. */
export function shown(map: TimeMap, duration: number): TimeMap {
  const inside = map.filter((k) => k.f > 0.5 && k.f < duration - 0.5);
  return [{ f: 0, s: mapTime(map, 0) }, ...inside, { f: duration, s: mapTime(map, duration) }];
}

export interface Edit { map: TimeMap; /** Frames the clip becomes longer. */ grow: number }
export function splitSpeed(map: TimeMap, f: number): Edit {
  const at = Math.round(f);
  if (map.some((k) => Math.abs(k.f - at) < 2) || at <= map[0].f || at >= map.at(-1)!.f) return { map, grow: 0 };
  return { map: [...map, { f: at, s: mapTime(map, at) }].sort((a, b) => a.f - b.f), grow: 0 };
}
/** Plays the same part of the recording faster or slower, so the clip changes length. A freeze has nothing to play and keeps its length instead. */
export function paceStretch(map: TimeMap, i: number, speed: number, fps: number): Edit {
  const a = map[i], b = map[i + 1], v = Math.min(SPEED_MAX, Math.max(SPEED_MIN, speed));
  if (!a || !b) return { map, grow: 0 };
  if (Math.abs(b.s - a.s) < 1e-6) { const more = ((b.f - a.f) / fps) * v; return { map: map.map((k, j) => (j > i ? { ...k, s: k.s + more } : k)), grow: 0 }; }
  const grow = Math.max(1, Math.round((Math.abs(b.s - a.s) / v) * fps)) - (b.f - a.f);
  return { map: map.map((k, j) => (j > i ? { ...k, f: k.f + grow } : k)), grow };
}
/** Makes the same moment happen earlier or later: one side speeds up, the other slows down, the clip stays as long as it was. */
export function moveJoin(map: TimeMap, i: number, f: number): Edit {
  if (i <= 0 || i >= map.length - 1) return { map, grow: 0 };
  const at = Math.round(Math.max(map[i - 1].f + 1, Math.min(map[i + 1].f - 1, f)));
  return { map: map.map((k, j) => (j === i ? { ...k, f: at } : k)), grow: 0 };
}
export const removeJoin = (map: TimeMap, i: number): Edit => (i <= 0 || i >= map.length - 1 ? { map, grow: 0 } : { map: map.filter((_, j) => j !== i), grow: 0 });
export function freezeAt(map: TimeMap, f: number, frames: number): Edit {
  const at = Math.round(f), s = mapTime(map, at), before = map.filter((k) => k.f < at - 0.5), after = map.filter((k) => k.f > at + 0.5);
  const join = [{ f: at, s }, { f: at + frames, s }];
  return { map: [...before, ...(after.length ? join : [join[0], join[1]]), ...after.map((k) => ({ ...k, f: k.f + frames }))], grow: frames };
}
/** Turns a sudden change of speed into a gradual one of `width` frames. Both ends of it show the same moments as before. */
export function rampJoin(map: TimeMap, i: number, width: number, fps: number): Edit {
  if (i <= 0 || i >= map.length - 1) return { map, grow: 0 };
  const w = Math.min(width, 2 * (map[i].f - map[i - 1].f) - 2, 2 * (map[i + 1].f - map[i].f) - 2), n = Math.max(2, Math.min(8, Math.round(w / 2)));
  if (w < 4) return { map, grow: 0 };
  const from = map[i].f - w / 2, [a, b] = [stretches(map, fps)[i - 1].speed, stretches(map, fps)[i].speed], steps: TimeMap = [];
  let s = mapTime(map, from);
  const start = s, end = mapTime(map, from + w);
  for (let k = 0; k <= n; k++) {
    steps.push({ f: from + (w * k) / n, s });
    const u = (k + 0.5) / n, v = a + (b - a) * u * u * (3 - 2 * u);
    s += (v * (w / n)) / fps;
  }
  // The stepped sum misses the true area by a hair; spreading that keeps the ends exact.
  const got = steps[n].s - start, off = end - start - got;
  steps.forEach((k, j) => { k.s += (off * j) / n; });
  return { map: [...map.slice(0, i).filter((k) => k.f < from - 0.5), ...steps, ...map.slice(i + 1).filter((k) => k.f > from + w + 0.5)], grow: 0 };
}

/** Where a moment that was at `f` is now. */
function follower(before: TimeMap, after: TimeMap): (f: number) => number {
  return (f) => {
    if (f <= before[0].f) return f;
    const last = before.at(-1)!;
    if (f >= last.f) return f + after.at(-1)!.f - last.f;
    const hit = unmapTime(after, mapTime(before, f));
    return hit === null ? f : hit;
  };
}
const shiftKeys = (a: unknown, to: (f: number) => number): void => { const keys = keysOf(a); if (!keys) return; for (const k of keys) k.f = Math.round(to(k.f)); for (let i = 1; i < keys.length; i++) if (keys[i].f <= keys[i - 1].f) keys[i].f = keys[i - 1].f + 1; };

/** Gives a clip a new time map, takes its sound and everything timed to it along, and makes or closes room when rippling. */
export function retimeMap(seq: Sequence, id: string, edit: (map: TimeMap) => Edit, ripple: boolean): void {
  const { track, clip } = mustFindClip(seq, id);
  if (!isTimed(clip)) throw new Error('Only footage and website shots can change speed along the way.');
  assertFree(seq, track, clip, 'timing');
  const before = shown(mapOf(clip, seq), clip.duration), { map, grow } = edit(before), start = clip.start, wasEnd = clipEnd(clip), to = follower(before, map);
  const sounds = withLinks(seq, [id]).filter((g): g is { track: Track; clip: AudioClip } => g.clip.kind === 'audio').map((g) => ({ ...g, by: g.clip.start - start, lag: sourceTimeAt(g.clip, 0, seq.fps) - mapTime(before, g.clip.start - start), ends: clipEnd(g.clip) > wasEnd - 3 }));
  for (const g of sounds) assertFree(seq, g.track, g.clip, 'timing');
  // What lies on top of this clip and belongs to a moment in it: subtitles of what is said, sounds of what is done.
  const riders = seq.tracks.flatMap((t) => t.clips.filter((c) => c !== clip && c.start >= start && c.start < wasEnd && ((c.kind === 'caption' && clip.kind === 'video') || (c.kind === 'synth' && c.bus === 'sfx')) && !lockReason(seq, t, c, 'timing')).map((c) => ({ track: t, clip: c, at: c.start - start, end: clipEnd(c) - start })));

  // Everything that changes speed stands aside while the rest of the timeline makes or closes room.
  const own: { track: Track; clip: Clip }[] = [{ track, clip }, ...sounds, ...riders];
  for (const g of own) g.track.clips.splice(g.track.clips.indexOf(g.clip), 1);
  if (ripple && grow > 0) insertTime(seq, wasEnd, grow); else if (ripple && grow < 0) rippleDelete(seq, wasEnd + grow, wasEnd);

  const even = clip.kind === 'video' && map.length === 2 && map[1].s > map[0].s;
  if (clip.kind === 'video') { clip.sourceIn = map[0].s; clip.speed = even ? ((map[1].s - map[0].s) / (map[1].f - map[0].f)) * fpsNumber(seq.fps) : 1; }
  if (even) delete clip.timeMap; else clip.timeMap = map;
  clip.duration = Math.max(1, clip.duration + grow);
  for (const { clip: a, by, lag, ends } of sounds) {
    const mine = map.map((k) => ({ f: k.f - by, s: k.s + lag }));
    a.sourceIn = Math.max(0, mapTime(mine, 0));
    if (even) { delete a.timeMap; a.speed = (clip as VideoClip).speed; } else { a.timeMap = mine; a.speed = 1; }
    if (ends) a.duration = Math.max(1, a.duration + grow);
  }
  if (clip.kind === 'video') shiftKeys(clip.crop, to);
  else { shiftKeys(clip.view, to); for (const h of clip.highlights) { h.from = Math.round(to(h.from)); h.to = Math.max(h.from + 1, Math.round(to(h.to))); } }
  for (const { clip: c, at, end } of riders) {
    const a = Math.round(to(at));
    if (c.kind === 'caption') for (const w of c.words) { w.f0 = Math.round(to(at + w.f0)) - a; w.f1 = Math.round(to(at + w.f1)) - a; }
    c.start = Math.max(0, start + a);
    if (c.kind === 'caption') c.duration = Math.max(1, Math.round(to(end)) - a);
  }
  for (const g of own) g.track.clips.push(g.clip);
  // Without a ripple nothing else moves, so the clip stops at its neighbour, and so do two subtitles pushed together.
  for (const t of new Set(own.map((g) => g.track))) { t.clips.sort((x, y) => x.start - y.start); for (let i = 0; i + 1 < t.clips.length; i++) t.clips[i].duration = Math.max(1, Math.min(t.clips[i].duration, t.clips[i + 1].start - t.clips[i].start)); }
  seq.duration = Math.max(seq.duration, clipEnd(clip));
}
