/** Links a transcript to the timeline: where each word is heard, and edits made by choosing words. */
import {
  captionClips, clipEnd, CUE_PRESETS, framesToSec, insertTime, newId, rippleDelete, secToFrames, sourceTimeAt, trimClip, unmapTime,
  type AudioClip, type Clip, type Project, type Sequence, type Track, type Transcript, type VideoClip, type Word,
} from '@cut/core';
import { duplicate, freeTrack, place, withLinks } from './timeline.ts';

type Source = VideoClip | AudioClip;
export interface Spot { clipId: string; start: number; end: number }
/** Clips that let this recording be heard, or seen when it has no sound on the timeline. */
export function speakingClips(seq: Sequence, assetId: string): { track: Track; clip: Source }[] {
  const all = seq.tracks.flatMap((track) => track.clips.filter((c): c is Source => (c.kind === 'video' || c.kind === 'audio') && c.assetId === assetId && c.enabled).map((clip) => ({ track, clip })));
  const heard = all.filter((x) => x.clip.kind === 'audio');
  return (heard.length ? heard : all).sort((a, b) => a.clip.start - b.clip.start);
}
const frameOf = (seq: Sequence, c: Source, sec: number): number | null => {
  const f = c.timeMap ? unmapTime(c.timeMap, sec) : ((sec - c.sourceIn) / c.speed) * (seq.fps.num / seq.fps.den);
  return f === null ? null : c.start + f;
};

/** For every word, where it falls in the cut, or null when it was left out. A word used twice reports its first place. */
export function placeWords(seq: Sequence, t: Transcript): (Spot | null)[] {
  const out: (Spot | null)[] = t.words.map(() => null);
  for (const { clip } of speakingClips(seq, t.assetId)) {
    const a = sourceTimeAt(clip, 0, seq.fps), b = sourceTimeAt(clip, clip.duration, seq.fps), lo = Math.min(a, b), hi = Math.max(a, b);
    for (let i = firstAfter(t.words, lo); i < t.words.length && t.words[i].t0 < hi; i++) {
      const w = t.words[i], mid = (w.t0 + w.t1) / 2;
      if (out[i] || mid < lo || mid >= hi) continue;
      const f0 = frameOf(seq, clip, Math.max(lo, w.t0)), f1 = frameOf(seq, clip, Math.min(hi, w.t1));
      if (f0 !== null && f1 !== null) out[i] = { clipId: clip.id, start: Math.min(f0, f1), end: Math.max(f0, f1) };
    }
  }
  return out;
}
function firstAfter(words: Word[], sec: number): number {
  let lo = 0, hi = words.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (words[m].t1 < sec) lo = m + 1; else hi = m; }
  return lo;
}
/** Index of the word being spoken at a timeline position, or the last one before it within half a second. */
export function wordAt(spots: (Spot | null)[], frame: number, fps: number): number {
  let best = -1, d = fps / 2;
  spots.forEach((s, i) => { if (!s) return; if (frame >= s.start && frame < s.end) { best = i; d = -1; } else if (frame >= s.end && frame - s.end < d) { best = i; d = frame - s.end; } });
  return best;
}

/** Most silence kept around a cut made by words. */
const PAD = 0.12;
const lead = (words: Word[], i: number): number => Math.min(PAD, i ? Math.max(0, words[i].t0 - words[i - 1].t1) / 2 : words[i].t0);
const tail = (words: Word[], i: number): number => (i + 1 < words.length ? Math.min(PAD, Math.max(0, words[i + 1].t0 - words[i].t1) / 2) : PAD);

/** Timeline ranges that hold the chosen words, joined where they touch. */
export function rangesOf(seq: Sequence, t: Transcript, spots: (Spot | null)[], chosen: number[]): [number, number][] {
  const out: [number, number][] = [], perSec = seq.fps.num / seq.fps.den;
  for (const i of [...chosen].sort((a, b) => a - b)) {
    const s = spots[i];
    if (!s) continue;
    const c = seq.tracks.flatMap((x) => x.clips).find((x) => x.id === s.clipId) as Source;
    const k = perSec / (c.speed || 1);
    let a = Math.round(s.start - lead(t.words, i) * k), b = Math.round(s.end + tail(t.words, i) * k);
    // A sliver of a few frames left at either end would only flash by.
    if (a - c.start < 4) a = c.start;
    if (clipEnd(c) - b < 4) b = clipEnd(c);
    a = Math.max(a, c.start); b = Math.min(b, clipEnd(c));
    const last = out.at(-1);
    if (last && a <= last[1] + 3 && a >= last[0]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
export function removeWords(seq: Sequence, t: Transcript, spots: (Spot | null)[], chosen: number[]): number {
  const ranges = rangesOf(seq, t, spots, chosen).sort((a, b) => b[0] - a[0]);
  for (const [a, b] of ranges) rippleDelete(seq, a, b);
  return ranges.reduce((n, [a, b]) => n + b - a, 0);
}

/** Runs of neighbouring words that are not in the cut yet. */
export function missingRuns(spots: (Spot | null)[], chosen: number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const i of [...chosen].sort((a, b) => a - b)) {
    if (spots[i]) continue;
    const last = runs.at(-1);
    if (last && last[1] === i - 1) last[1] = i; else runs.push([i, i]);
  }
  return runs;
}

/**
 * Brings words back where they belong: straight after the words before them, or before the words after them, or at the
 * playhead when nothing of this recording is on the timeline. Returns the first frame of what was added.
 */
export function addWords(p: Project, seq: Sequence, t: Transcript, [from, to]: [number, number], playhead: number): number {
  const words = t.words, spots = placeWords(seq, t);
  const s0 = Math.max(0, words[from].t0 - lead(words, from)), s1 = words[to].t1 + tail(words, to);
  let before = from - 1, after = to + 1;
  while (before >= 0 && !spots[before]) before--;
  while (after < words.length && !spots[after]) after++;
  const clipOf = (i: number) => speakingClips(seq, t.assetId).find((x) => x.clip.id === spots[i]?.clipId)?.clip;
  const prev = before >= 0 ? clipOf(before) : undefined, next = after < words.length ? clipOf(after) : undefined;
  const captions = (start: number, a: number, b: number) => addCaptions(p, seq, t, a, b, start);

  if (prev && !prev.timeMap) {
    const end = clipEnd(prev), out = sourceTimeAt(prev, prev.duration, seq.fps);
    if (Math.abs(s0 - out) < 0.5 && s1 > out) { // carries straight on, so the clip simply gets longer and no jump cut appears
      const grow = Math.round(((s1 - out) / prev.speed) * (seq.fps.num / seq.fps.den));
      trimClip(seq, prev.id, 'out', grow, { ripple: true });
      captions(end, out, s1);
      return end;
    }
  }
  const at = prev ? clipEnd(prev) : next ? next.start : playhead;
  const template = prev ?? next, frames = Math.max(1, secToFrames(s1 - s0, seq.fps));
  insertTime(seq, at, frames);
  if (template) {
    const group = withLinks(seq, [template.id]).filter((g) => (g.clip.kind === 'video' || g.clip.kind === 'audio') && g.clip.assetId === t.assetId);
    const copies = duplicate(group.map((g) => g.clip)) as Source[];
    copies.forEach((c) => { Object.assign(c, { start: at, duration: frames, sourceIn: s0, speed: 1, name: '' }); delete c.timeMap; delete c.beat; delete c.evidenceId; if ('in' in c) delete c.in; if ('out' in c) delete c.out; });
    place(seq, copies.map((clip, i) => ({ trackId: group[i].track.id, clip: clip as Clip })), 'overwrite');
  } else place(seq, sourceClips(p, seq, t.assetId, at, s0, frames), 'overwrite');
  captions(at, s0, s1);
  return at;
}

/** Picture and sound of a recording as a linked pair, filling the frame. */
export function sourceClips(p: Project, seq: Sequence, assetId: string, start: number, sourceIn: number, duration: number, track?: (kind: 'visual' | 'audio') => string): { trackId: string; clip: Clip }[] {
  const a = p.assets[assetId], linkId = a.video && a.audio ? newId('link') : undefined, end = start + duration;
  const on = track ?? ((kind: 'visual' | 'audio') => freeTrack(seq, kind, a.name, start, end).id);
  const base = { name: a.name, start, duration, locked: false, enabled: true, assetId, sourceIn, speed: 1, ...(linkId && { linkId }) };
  const out: { trackId: string; clip: Clip }[] = [];
  if (a.video) out.push({ trackId: on('visual'), clip: { ...base, id: newId('clip'), kind: 'video', box: [seq.width, seq.height], fit: 'cover', transform: { x: seq.width / 2, y: seq.height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] } });
  if (a.audio) out.push({ trackId: on('audio'), clip: { ...base, id: newId('clip'), kind: 'audio', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: a.origin === 'narration' || a.origin === 'voiceover' ? 'voice' : 'source', fx: [], clean: false, channel: 'both' } });
  return out;
}

/** Subtitles for words that were just added, cut the way the track's other subtitles are. */
function addCaptions(p: Project, seq: Sequence, t: Transcript, s0: number, s1: number, start: number): void {
  const track = seq.tracks.find((x) => x.kind === 'caption' && !x.locked && (x.lang ?? t.lang) === t.lang && x.clips.length);
  if (!track) return;
  const count = track.clips.filter((c) => c.kind === 'caption' && c.words.length).map((c) => (c.kind === 'caption' ? c.words.length : 0));
  const mean = count.reduce((a, b) => a + b, 0) / Math.max(1, count.length);
  const preset = mean <= 3.5 ? CUE_PRESETS.punchy : mean <= 8 ? CUE_PRESETS.standard : CUE_PRESETS.subtitle, at = framesToSec(start, seq.fps);
  const words = t.words.filter((w) => (w.t0 + w.t1) / 2 >= s0 && (w.t0 + w.t1) / 2 < s1).map((w) => ({ t0: Math.max(0, at + w.t0 - s0), t1: at + w.t1 - s0, text: w.text, speaker: w.speaker }));
  place(seq, captionClips(words, seq.fps, preset).map((clip) => ({ trackId: track.id, clip })), 'overwrite');
}

const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/**
 * Corrects one recognised word everywhere it shows: in the transcript, and in every subtitle that was made from it.
 * Its timing stays. Returns how many subtitles changed.
 */
export function correctWord(p: Project, transcriptId: string, index: number, text: string): number {
  const t = p.transcripts[transcriptId], w = t?.words[index], next = text.trim().replace(/\s+/g, ' ');
  if (!w || !next || next === w.text) return 0;
  const old = w.text;
  w.original ??= old;
  w.text = next;
  w.flags = [...(w.flags ?? []).filter((f) => f !== 'uncertain' && f !== 'edited'), 'edited'];
  for (const s of t.sentences) if (index >= s.w0 && index < s.w1) s.text = t.words.slice(s.w0, s.w1).map((x) => x.text).join(' ');
  let changed = 0;
  for (const seq of Object.values(p.sequences)) {
    const spot = placeWords(seq, t)[index];
    if (!spot) continue;
    for (const track of seq.tracks) for (const c of track.clips) {
      if (c.kind !== 'caption' || spot.end <= c.start || spot.start >= clipEnd(c)) continue;
      const near = c.words.map((x, i) => ({ i, d: Math.abs(c.start + x.f0 - spot.start), same: bare(x.text) === bare(old) })).filter((x) => x.same && x.d < 8).sort((a, b) => a.d - b.d)[0];
      if (!near || track.locked || c.locked) continue;
      const tokens = c.text.split(/\s+/).filter(Boolean);
      c.words[near.i].text = next;
      if (tokens.length === c.words.length) { tokens[near.i] = next; c.text = tokens.join(' '); } else c.text = c.words.map((x) => x.text).join(' ');
      changed++;
    }
  }
  return changed;
}
