/** Cuts a stretch out of a timeline as a timeline of its own, for use as an opening. */
import { clearRange, clipEnd, framesToSec, mapTime, newId, type Clip, type Project, type Sequence, type Track } from '@cut/core';

const isMusic = (c: Clip): boolean => 'bus' in c && c.bus === 'music';
const isShot = (c: Clip): boolean => c.kind === 'video' || c.kind === 'capture' || c.kind === 'image' || c.kind === 'scene3d';
const shotsOf = (s: Sequence): { track: Track; clip: Clip }[] => s.tracks.filter((t) => t.kind === 'visual').flatMap((track) => track.clips.filter(isShot).map((clip) => ({ track, clip }))).sort((a, b) => a.clip.start - b.clip.start);

/** The frame an excerpt around `at` should start on: the start of the shot that shows it, unless that is far away. */
export function cleanStart(seq: Sequence, at: number, fps: number): number {
  const starts = [...new Set(shotsOf(seq).map((g) => g.clip.start))], near = starts.filter((s) => s <= at + 0.25 * fps && s >= at - 0.9 * fps).at(-1);
  return near ?? Math.max(0, Math.round(at - 0.3 * fps));
}

/** Copies `len` frames from `from`, without music: the main bed keeps playing underneath. */
export function excerpt(p: Project, seq: Sequence, from: number, len: number, name: string): Sequence {
  const s = JSON.parse(JSON.stringify(seq)) as Sequence, fps = seq.fps.num / seq.fps.den;
  s.id = newId('seq'); s.name = name; s.role = 'opening'; s.locks = []; s.markers = []; delete s.openings; delete s.parent;
  for (const t of s.tracks) {
    t.id = newId('trk'); t.locked = false;
    for (const c of t.clips) c.locked = false;
    t.clips = t.clips.filter((c) => !isMusic(c));
    clearRange(s, t, 0, from); clearRange(s, t, from + len, Math.max(s.duration, from + len) + 1);
    for (const c of t.clips) { c.start -= from; c.id = newId('clip'); if ('in' in c && c.start === 0) delete c.in; }
  }
  s.duration = len;
  dropFlash(p, s, fps);
  for (const t of s.tracks) for (const c of t.clips) {
    // Whatever is cut off mid-sound fades instead of clicking, and a word that would be cut in half is not shown.
    if ((c.kind === 'audio' || c.kind === 'synth') && clipEnd(c) >= len) c.fadeOut = Math.max(c.fadeOut, Math.min(5, c.duration - 1));
    if (c.kind === 'caption' && clipEnd(c) >= len) { const whole = c.words.filter((w) => w.f1 <= c.duration + 2); if (whole.length && whole.length < c.words.length) { c.words = whole; c.text = whole.map((w) => w.text).join(' '); } }
  }
  for (const t of s.tracks) t.clips = t.clips.filter((c) => c.kind !== 'caption' || c.duration > 5);
  s.tracks = s.tracks.filter((t) => t.clips.length);
  return s;
}

/** A last shot that is only on for a blink is replaced by more of the one before it. */
function dropFlash(p: Project, s: Sequence, fps: number): void {
  const shots = shotsOf(s), last = shots.at(-1), before = shots.at(-2);
  if (!last || !before || clipEnd(before.clip) !== last.clip.start || last.clip.start === 0) return;
  const at = last.clip.start, more = s.duration - at, c = before.clip;
  if (more > 0.9 * fps) return;
  const group = [c, ...s.tracks.flatMap((t) => t.clips.filter((x) => x !== c && c.linkId && x.linkId === c.linkId))];
  for (const x of group) {
    if (x.kind !== 'video' && x.kind !== 'audio') continue;
    const a = p.assets[x.assetId], end = x.kind === 'video' ? a?.video?.durationSec : a?.audio?.durationSec ?? a?.video?.durationSec, to = (x.timeMap ? mapTime(x.timeMap, x.duration + more) : x.sourceIn + framesToSec(x.duration + more, s.fps) * x.speed), now = to - framesToSec(more, s.fps) * x.speed;
    // More of the recording only helps when it exists and nobody starts talking in it.
    if (end === undefined || to > end - 0.05 || x.timeMap) return;
    if (Object.values(p.transcripts).some((t) => t.assetId === x.assetId && t.words.some((w) => w.t1 > now + 0.05 && w.t0 < to))) return;
  }
  for (const t of s.tracks) clearRange(s, t, at, s.duration + 1);
  for (const x of group) {
    if (x.kind === 'capture') { const z = x.timeMap.at(-1)!; x.timeMap.push({ f: Math.max(z.f, x.duration) + more, s: mapTime(x.timeMap, x.duration) }); }
    x.duration += more;
    if ('out' in x) delete x.out;
  }
  // Words that were up until the cut stay up with the picture.
  for (const t of s.tracks) if (t.kind === 'visual') for (const x of t.clips) if (!group.includes(x) && clipEnd(x) === at) x.duration += more;
}
