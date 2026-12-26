/**
 * Timeline edits. Each function mutates the draft it is given, so callers wrap them in Immer's `produceWithPatches`
 * (see history.ts) to get undo for free. Every edit checks locks first and throws `LockedError` instead of partly applying.
 */
import type { Clip, Lock, Project, Sequence, Track } from './schema.ts';
import { newId } from './ids.ts';
import { clipEnd, findClip, mustFindClip } from './flatten.ts';
import { framesToSec, mapTime } from './time.ts';

export class LockedError extends Error {
  readonly lockId?: string;
  constructor(what: string, lockId?: string) { super(`${what} is locked. Unlock it first if you want this changed.`); this.name = 'LockedError'; this.lockId = lockId; }
}
export type LockScope = Lock['what'][number];

export function lockAt(seq: Sequence, track: Track | null, from: number, to: number, scope: LockScope = 'trims'): Lock | null {
  return seq.locks.find((l) => l.from < to && l.to > from && (!l.trackIds.length || (track && l.trackIds.includes(track.id))) && (l.what.includes('all') || l.what.includes(scope))) ?? null;
}
export function assertUnlocked(seq: Sequence, track: Track, clip: Clip | null, from: number, to: number, scope: LockScope = 'trims'): void {
  if (track.locked) throw new LockedError(`Track “${track.name}”`);
  if (clip?.locked) throw new LockedError(`“${clip.name || clip.kind}”`);
  const l = lockAt(seq, track, from, to, scope);
  if (l) throw new LockedError(l.reason ? `This part (${l.reason})` : 'This part of the timeline', l.id);
}

const sortClips = (t: Track) => { t.clips.sort((a, b) => a.start - b.start); };
const linked = (seq: Sequence, c: Clip): { track: Track; clip: Clip }[] =>
  c.linkId ? seq.tracks.flatMap((track) => track.clips.filter((x) => x.linkId === c.linkId).map((clip) => ({ track, clip }))) : seq.tracks.flatMap((track) => track.clips.filter((x) => x.id === c.id).map((clip) => ({ track, clip })));

/** Moves every clip-relative time inside a clip (keyframes, time maps, word timings, highlight ranges). */
export function shiftLocalTimes(clip: Clip, delta: number): void {
  if (!delta) return;
  const visit = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(visit); return; }
    const r = o as Record<string, unknown>;
    if (Array.isArray(r.keys)) { for (const k of r.keys as { f: number }[]) k.f += delta; return; }
    for (const v of Object.values(r)) visit(v);
  };
  visit(clip);
  if ('timeMap' in clip && clip.timeMap) for (const k of clip.timeMap) k.f += delta;
  if (clip.kind === 'capture') for (const h of clip.highlights) { h.from += delta; h.to += delta; }
  if (clip.kind === 'caption') for (const w of clip.words) { w.f0 += delta; w.f1 += delta; }
  if (clip.kind === 'scene3d') for (const p of clip.planes) if (p.source.type === 'capture') for (const k of p.source.timeMap) k.f += delta;
}

function advanceSource(seq: Sequence, clip: Clip, by: number): void {
  if (clip.kind === 'sequence') { clip.sourceIn += by; return; }
  if ((clip.kind === 'video' || clip.kind === 'audio') && !clip.timeMap) clip.sourceIn += framesToSec(by, seq.fps) * clip.speed;
  // Generated sound has no file, so it remembers where in its own performance it now begins and how long that performance is.
  if (clip.kind === 'synth') {
    const { offset, length } = clip.params;
    clip.params = { ...clip.params, offset: Math.max(0, (Number(offset) || 0) + framesToSec(by, seq.fps)), length: Number(length) || framesToSec(clip.duration, seq.fps) };
  }
}

export function refreshDuration(seq: Sequence): void {
  const end = Math.max(1, ...seq.tracks.flatMap((t) => t.clips.map(clipEnd)));
  seq.duration = end;
}

export function addTrack(seq: Sequence, track: Track, index = seq.tracks.length): void { seq.tracks.splice(index, 0, track); }
export function removeTrack(seq: Sequence, trackId: string): void {
  const i = seq.tracks.findIndex((t) => t.id === trackId);
  if (i < 0) return;
  assertUnlocked(seq, seq.tracks[i], null, 0, seq.duration);
  if (seq.tracks[i].clips.some((c) => c.locked)) throw new LockedError('A clip on this track');
  seq.tracks.splice(i, 1);
}

/** Old link → new link, for the links one edit has cut through. */
export type Links = Map<string, string>;
/**
 * The halves of a shot that was cut in two are shots of their own. The right one gets a new link, shared with everything that was
 * linked to it and lies after the cut, so picture and sound stay together on both sides. Pass the same `links` for a whole edit.
 */
function relink(seq: Sequence, right: Clip, links: Links): void {
  const old = right.linkId;
  if (!old) return;
  if (!links.has(old)) {
    const now = newId('link');
    links.set(old, now);
    for (const t of seq.tracks) for (const c of t.clips) if (c.linkId === old && c.start >= right.start) c.linkId = now;
  }
  right.linkId = links.get(old);
}

/** Clears [from,to) on one track, trimming or splitting whatever is there. */
export function clearRange(seq: Sequence, track: Track, from: number, to: number, links: Links = new Map()): void {
  for (const c of [...track.clips]) {
    if (clipEnd(c) <= from || c.start >= to) continue;
    assertUnlocked(seq, track, c, Math.max(from, c.start), Math.min(to, clipEnd(c)));
    if (c.start < from && clipEnd(c) > to) { relink(seq, splitOne(seq, track, c, to - c.start), links); c.duration = from - c.start; }
    else if (c.start < from) c.duration = from - c.start;
    else if (clipEnd(c) > to) { const cut = to - c.start; advanceSource(seq, c, cut); shiftLocalTimes(c, -cut); c.start = to; c.duration -= cut; }
    else track.clips.splice(track.clips.indexOf(c), 1);
  }
}

export function insertClip(seq: Sequence, trackId: string, clip: Clip, mode: 'overwrite' | 'ripple' = 'overwrite'): void {
  const track = seq.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error('That track no longer exists.');
  assertUnlocked(seq, track, null, clip.start, clipEnd(clip));
  if (mode === 'ripple') insertTime(seq, clip.start, clip.duration); else clearRange(seq, track, clip.start, clipEnd(clip));
  track.clips.push(clip);
  sortClips(track);
  seq.duration = Math.max(seq.duration, clipEnd(clip));
}

/** Opens a gap on every unlocked track; refuses if locked material would have to move. */
export function insertTime(seq: Sequence, at: number, frames: number): void { openGap(seq, at, frames, new Map()); }
/** Removes [from,to) from every track and closes the gap. */
export function rippleDelete(seq: Sequence, from: number, to: number): void { if (to > from) closeGap(seq, from, to - from, new Map()); }

/** `own` names tracks where the gap opens at another frame, because the sound of a shot may begin or end before or after its picture. */
function openGap(seq: Sequence, at: number, frames: number, own: Map<string, number>): void {
  const on = (t: Track) => own.get(t.id) ?? at, links: Links = new Map();
  for (const t of seq.tracks) for (const c of t.clips) if (clipEnd(c) > on(t)) assertUnlocked(seq, t, c, Math.max(on(t), c.start), clipEnd(c));
  for (const t of seq.tracks) for (const c of [...t.clips]) if (c.start < on(t) && clipEnd(c) > on(t)) relink(seq, splitOne(seq, t, c, on(t) - c.start), links);
  for (const t of seq.tracks) {
    for (const c of t.clips) if (c.start >= on(t)) c.start += frames;
    sortClips(t);
  }
  for (const m of seq.markers) if (m.frame >= at) m.frame += frames;
  for (const l of seq.locks) if (l.from >= at) { l.from += frames; l.to += frames; }
  seq.duration += frames;
}
function closeGap(seq: Sequence, from: number, n: number, own: Map<string, number>): void {
  const on = (t: Track) => own.get(t.id) ?? from, to = from + n, links: Links = new Map();
  for (const t of seq.tracks) for (const c of t.clips) if (clipEnd(c) > on(t)) assertUnlocked(seq, t, c, Math.max(on(t), c.start), clipEnd(c));
  for (const t of seq.tracks) clearRange(seq, t, on(t), on(t) + n, links);
  for (const t of seq.tracks) {
    for (const c of t.clips) if (c.start >= on(t) + n) c.start -= n;
    sortClips(t);
  }
  seq.markers = seq.markers.filter((m) => m.frame < from || m.frame >= to);
  for (const m of seq.markers) if (m.frame >= to) m.frame -= n;
  for (const l of seq.locks) if (l.from >= to) { l.from -= n; l.to -= n; }
  if (seq.openings && seq.openings.handoff >= to) seq.openings.handoff -= n;
  seq.duration = Math.max(1, seq.duration - n);
}

/**
 * Runs an edit that adds or takes out time. Cover pictures and the payoff are frames of this timeline that are kept with the cut, so they
 * travel along as markers and stay on their shot. If the exact frame was cut away they go to the nearest one left of that shot; if the
 * shot is gone, so are they.
 */
export function withCutFrames(p: Project, seq: Sequence, run: () => void): void {
  const pictures = seq.tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips);
  let n = 0;
  const hold = (frame: number) => {
    const on = pictures.filter((c) => frame >= c.start && frame < clipEnd(c)), shot = on.find((c) => c.kind === 'video' || c.kind === 'capture') ?? on[0], id = `held:${n++}`;
    seq.markers.push({ id, frame, label: '', kind: 'note' });
    return { id, shot: shot?.id, start: shot?.start ?? 0, at: frame - (shot?.start ?? 0) };
  };
  const cuts = p.cuts.filter((c) => c.sequenceId === seq.id).map((cut) => ({ cut, covers: cut.covers.map((c) => hold(c.frame)), paid: cut.promise && hold(cut.promise.paidAtFrame) }));
  run();
  if (!n) return;
  const frames = new Map(seq.markers.map((m) => [m.id, m.frame]));
  seq.markers = seq.markers.filter((m) => !m.id.startsWith('held:'));
  const now = (h: ReturnType<typeof hold>): number | null => {
    const c = h.shot === undefined ? undefined : findClip(seq, h.shot)?.clip;
    return frames.get(h.id) ?? (c ? (c.start === h.start && c.duration <= h.at ? clipEnd(c) - 1 : c.start) : null);
  };
  for (const { cut, covers, paid } of cuts) {
    if (covers.length) cut.covers = cut.covers.flatMap((c, i) => { const frame = now(covers[i]); return frame === null ? [] : [{ ...c, frame }]; });
    const frame = paid && now(paid);
    if (frame === null) delete cut.promise; else if (frame !== undefined) cut.promise!.paidAtFrame = frame;
  }
}

export function moveClip(seq: Sequence, clipId: string, start: number, trackId?: string): void {
  const { clip } = mustFindClip(seq, clipId);
  const delta = Math.max(0, Math.round(start)) - clip.start;
  const group = linked(seq, clip);
  if (group.some((g) => g.clip.start + delta < 0)) return;
  for (const g of group) {
    assertUnlocked(seq, g.track, g.clip, g.clip.start, clipEnd(g.clip));
    const dest = g.clip.id === clipId && trackId ? seq.tracks.find((t) => t.id === trackId) ?? g.track : g.track;
    if (dest.kind !== g.track.kind) throw new Error(`A ${g.track.kind} clip cannot go on a ${dest.kind} track.`);
    assertUnlocked(seq, dest, null, g.clip.start + delta, clipEnd(g.clip) + delta);
  }
  const moved = group.map((g) => ({ ...g, dest: g.clip.id === clipId && trackId ? seq.tracks.find((t) => t.id === trackId) ?? g.track : g.track }));
  for (const m of moved) m.track.clips.splice(m.track.clips.findIndex((c) => c.id === m.clip.id), 1);
  const links: Links = new Map();
  for (const m of moved) {
    clearRange(seq, m.dest, m.clip.start + delta, clipEnd(m.clip) + delta, links);
    m.clip.start += delta;
    m.dest.clips.push(m.clip);
    sortClips(m.dest);
    seq.duration = Math.max(seq.duration, clipEnd(m.clip));
  }
}

/** Drags one edge. `delta` > 0 moves the edge later. Linked clips follow unless `solo` (that is how J- and L-cuts are made). */
export function trimClip(seq: Sequence, clipId: string, edge: 'in' | 'out', delta: number, o: { ripple?: boolean; solo?: boolean } = {}): void {
  const { track, clip } = mustFindClip(seq, clipId);
  const group = o.solo ? [{ track, clip }] : linked(seq, clip);
  let d = Math.round(delta);
  for (const g of group) {
    if (edge === 'in') {
      d = Math.min(d, g.clip.duration - 1);
      if (d < 0) {
        if (!o.ripple) d = Math.max(d, -g.clip.start);
        if ((g.clip.kind === 'video' || g.clip.kind === 'audio') && !g.clip.timeMap) d = Math.max(d, -Math.floor((g.clip.sourceIn / g.clip.speed) * (seq.fps.num / seq.fps.den) + 1e-6));
        if (g.clip.kind === 'sequence') d = Math.max(d, -g.clip.sourceIn);
      }
    } else d = Math.max(d, 1 - g.clip.duration);
  }
  if (!d) return;
  // Only the frames the edge passes over change, so a lock further along the same clip does not stand in the way.
  const crossed = (c: Clip): [number, number] => { const e = edge === 'in' ? c.start : clipEnd(c); return d > 0 ? [e, e + d] : [e + d, e]; };
  for (const g of group) assertUnlocked(seq, g.track, g.clip, ...crossed(g.clip));
  if (o.ripple) {
    // Each track makes or closes room at the edge of its own clip. Linked clips somewhere else on the timeline only move along.
    const edgeOf = (c: Clip) => (edge === 'in' ? c.start : clipEnd(c)), at = edgeOf(clip), far = (c: Clip) => Math.abs(edgeOf(c) - at);
    const mine = new Map([[track.id, clip]]);
    for (const g of group) {
      const known = mine.get(g.track.id);
      if (g.clip.start < clipEnd(clip) && clipEnd(g.clip) > clip.start && (!known || (known.id !== clip.id && far(g.clip) < far(known)))) mine.set(g.track.id, g.clip);
    }
    const shorter = edge === 'in' ? d > 0 : d < 0, back = edge === 'out' && shorter ? d : 0, own = new Map([...mine].map(([t, c]) => [t, edgeOf(c) + back]));
    if (shorter) { closeGap(seq, at + back, Math.abs(d), own); return; }
    openGap(seq, at, Math.abs(d), own);
    for (const c of mine.values()) growEdge(seq, c, edge, d);
    return;
  }
  for (const g of group) {
    const others = g.track.clips.filter((c) => c.id !== g.clip.id);
    if (edge === 'in' && d < 0) { const prev = Math.max(0, ...others.filter((c) => c.start < g.clip.start).map(clipEnd)); d = Math.max(d, prev - g.clip.start); }
    if (edge === 'out' && d > 0) { const next = Math.min(Infinity, ...others.filter((c) => c.start >= clipEnd(g.clip)).map((c) => c.start)); d = Math.min(d, next - clipEnd(g.clip)); }
  }
  for (const g of group) growEdge(seq, g.clip, edge, d);
  seq.duration = Math.max(seq.duration, ...group.map((g) => clipEnd(g.clip)));
}
function growEdge(seq: Sequence, c: Clip, edge: 'in' | 'out', d: number): void {
  if (edge === 'out') { c.duration += d; return; }
  advanceSource(seq, c, d);
  shiftLocalTimes(c, -d);
  c.start += d;
  c.duration -= d;
}

function splitOne(seq: Sequence, track: Track, clip: Clip, at: number): Clip {
  if (clip.kind === 'synth' && !clip.params.length) clip.params = { ...clip.params, length: framesToSec(clip.duration, seq.fps) };
  const right = structuredClone(JSON.parse(JSON.stringify(clip))) as Clip;
  right.id = newId('clip');
  right.start = clip.start + at;
  right.duration = clip.duration - at;
  advanceSource(seq, right, at);
  shiftLocalTimes(right, -at);
  clip.duration = at;
  if ('out' in clip) delete clip.out;
  if ('in' in right) delete right.in;
  if (clip.kind === 'audio' || clip.kind === 'synth') clip.fadeOut = 0;
  if (right.kind === 'audio' || right.kind === 'synth') right.fadeIn = 0;
  if (clip.kind === 'caption' && right.kind === 'caption' && clip.words.length) {
    const words = clip.words;
    clip.words = words.filter((w) => w.f0 < at);
    right.words = words.filter((w) => w.f0 >= at).map((w) => ({ ...w, f0: w.f0 - at, f1: w.f1 - at }));
    clip.text = clip.words.map((w) => w.text).join(' ');
    right.text = right.words.map((w) => w.text).join(' ');
  }
  track.clips.splice(track.clips.findIndex((c) => c.id === clip.id) + 1, 0, right);
  return right;
}

export function splitClip(seq: Sequence, clipId: string, frame: number): string[] {
  const { clip } = mustFindClip(seq, clipId);
  const group = linked(seq, clip).filter((g) => frame > g.clip.start && frame < clipEnd(g.clip));
  for (const g of group) assertUnlocked(seq, g.track, g.clip, g.clip.start, clipEnd(g.clip));
  const links: Links = new Map();
  return group.map((g) => { const r = splitOne(seq, g.track, g.clip, frame - g.clip.start); relink(seq, r, links); return r.id; });
}

export function removeClips(seq: Sequence, clipIds: string[], o: { ripple?: boolean } = {}): void {
  const ids = new Set<string>();
  for (const id of clipIds) { const r = findClip(seq, id); if (r) for (const g of linked(seq, r.clip)) { assertUnlocked(seq, g.track, g.clip, g.clip.start, clipEnd(g.clip)); ids.add(g.clip.id); } }
  if (o.ripple) {
    const spans = seq.tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id)).map((c) => [c.start, clipEnd(c)] as [number, number])).sort((a, b) => b[0] - a[0]);
    const merged: [number, number][] = [];
    for (const s of spans) { const last = merged[merged.length - 1]; if (last && s[1] >= last[0]) { last[0] = Math.min(last[0], s[0]); last[1] = Math.max(last[1], s[1]); } else merged.push([...s]); }
    for (const [a, b] of merged) rippleDelete(seq, a, b);
    return;
  }
  for (const t of seq.tracks) t.clips = t.clips.filter((c) => !ids.has(c.id));
}

/** Changes which part of the source shows without moving the clip. */
export function slipClip(seq: Sequence, clipId: string, seconds: number): void {
  const { clip } = mustFindClip(seq, clipId);
  for (const g of linked(seq, clip)) {
    assertUnlocked(seq, g.track, g.clip, g.clip.start, clipEnd(g.clip));
    if (g.clip.kind !== 'video' && g.clip.kind !== 'audio') continue;
    if (g.clip.timeMap) for (const k of g.clip.timeMap) k.s = Math.max(0, k.s + seconds); else g.clip.sourceIn = Math.max(0, g.clip.sourceIn + seconds);
  }
}
/** Moves the cut point between two adjacent clips. */
export function rollEdit(seq: Sequence, leftId: string, rightId: string, delta: number): void {
  const l = mustFindClip(seq, leftId), r = mustFindClip(seq, rightId);
  if (clipEnd(l.clip) !== r.clip.start) throw new Error('Those clips do not share an edit point.');
  let d = Math.max(1 - l.clip.duration, Math.min(r.clip.duration - 1, Math.round(delta)));
  if (d < 0 && (r.clip.kind === 'video' || r.clip.kind === 'audio') && !r.clip.timeMap) d = Math.max(d, -Math.floor((r.clip.sourceIn / r.clip.speed) * (seq.fps.num / seq.fps.den) + 1e-6));
  if (d < 0 && r.clip.kind === 'sequence') d = Math.max(d, -r.clip.sourceIn);
  if (!d) return;
  assertUnlocked(seq, l.track, l.clip, l.clip.start, clipEnd(l.clip)); assertUnlocked(seq, r.track, r.clip, r.clip.start, clipEnd(r.clip));
  growEdge(seq, l.clip, 'out', d); growEdge(seq, r.clip, 'in', d);
}

export function setSpeed(seq: Sequence, clipId: string, speed: number): void {
  const { track, clip } = mustFindClip(seq, clipId);
  if (clip.kind !== 'video' && clip.kind !== 'audio') throw new Error('Only footage and sound can be retimed this way.');
  assertUnlocked(seq, track, clip, clip.start, clipEnd(clip));
  if (clip.timeMap) { clip.sourceIn = mapTime(clip.timeMap, 0); delete clip.timeMap; }
  const s = Math.min(8, Math.max(0.1, speed));
  for (const g of linked(seq, clip)) if (g.clip.kind === 'video' || g.clip.kind === 'audio') {
    const next = Math.min(Infinity, ...g.track.clips.filter((c) => c.id !== g.clip.id && c.start >= clipEnd(g.clip)).map((c) => c.start));
    g.clip.duration = Math.max(1, Math.min(next - g.clip.start, Math.round((g.clip.duration * g.clip.speed) / s)));
    g.clip.speed = s;
  }
}

/** Corrects subtitle wording. Word timings are kept when the count matches and otherwise re-spread by length. */
export function setCaptionText(seq: Sequence, clipId: string, text: string): void {
  const { track, clip } = mustFindClip(seq, clipId);
  if (clip.kind !== 'caption') throw new Error('That is not a subtitle.');
  assertUnlocked(seq, track, clip, clip.start, clipEnd(clip), 'captions');
  const next = text.trim().split(/\s+/).filter(Boolean);
  clip.text = text.trim();
  if (next.length === clip.words.length) { clip.words.forEach((w, i) => { w.text = next[i]; }); return; }
  const a = clip.words[0]?.f0 ?? 0, b = clip.words[clip.words.length - 1]?.f1 ?? clip.duration;
  const total = next.reduce((n, w) => n + w.length + 1, 0);
  let acc = 0;
  clip.words = next.map((w) => { const f0 = a + ((b - a) * acc) / total; acc += w.length + 1; return { text: w, f0: Math.round(f0), f1: Math.round(a + ((b - a) * acc) / total) }; });
}

/** Swaps the opening. The body is not touched: only the id of the nested sequence changes. */
export function activateOpening(project: Project, seqId: string, variantId: string): void {
  const seq = project.sequences[seqId];
  const o = seq?.openings;
  const v = o?.variants.find((x) => x.id === variantId);
  if (!seq || !o || !v) throw new Error('That opening is not part of this cut.');
  const { clip } = mustFindClip(seq, o.clipId);
  if (clip.kind !== 'sequence') throw new Error('This cut has a damaged opening clip.');
  if (project.sequences[v.sequenceId]?.duration !== o.handoff) throw new Error('This opening does not end on the shared handoff frame.');
  clip.sequenceId = v.sequenceId;
  o.active = v.id;
}

export function snapPoints(seq: Sequence, exclude: string[] = [], playhead?: number): number[] {
  const s = new Set<number>([0, seq.duration, ...seq.markers.map((m) => m.frame)]);
  if (playhead !== undefined) s.add(playhead);
  for (const t of seq.tracks) for (const c of t.clips) if (!exclude.includes(c.id)) { s.add(c.start); s.add(clipEnd(c)); }
  return [...s].sort((a, b) => a - b);
}
export function snap(frame: number, points: number[], tolerance: number): number {
  let best = frame, d = tolerance + 1e-9;
  for (const p of points) if (Math.abs(p - frame) < d) { d = Math.abs(p - frame); best = p; }
  return best;
}
