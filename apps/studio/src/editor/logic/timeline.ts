/**
 * Timeline edits as the editor needs them: the operations of @cut/core plus the rules a person at a timeline expects.
 * Everything here runs inside a draft, so throwing leaves the project untouched.
 */
import {
  addTrack, assertUnlocked, clearRange, clipEnd, findClip, framesToSec, fpsNumber, insertTime, lockAt, LockedError, makeTrack, mustFindClip, newId, refreshDuration,
  removeClips, rippleDelete, rollEdit, setSpeed, shiftLocalTimes, slipClip, sourceTimeAt, splitClip, trimClip, withCutFrames,
  type Clip, type Links, type LockScope, type Project, type Sequence, type SynthClip, type Track,
} from '@cut/core';

export const OPENING_FIXED = 'The opening always ends at the handoff, so its alternatives can be swapped. Open it to change what is inside.';

/** The cut whose opening this sequence is, if any. Openings keep a fixed length. */
export function openingOf(p: Project, seqId: string): { cut: Sequence; label: string; handoff: number } | null {
  for (const s of Object.values(p.sequences)) { const v = s.openings?.variants.find((x) => x.sequenceId === seqId); if (v) return { cut: s, label: v.label, handoff: s.openings!.handoff }; }
  return null;
}

/** Sounds and backgrounds that CUT draws itself can be any length, so a ripple through them shortens them instead of cutting them. */
const isElastic = (c: Clip): boolean => c.kind === 'texture' || c.kind === 'adjustment' || c.kind === 'shape' || c.kind === 'image' || c.kind === 'particles' || (c.kind === 'synth' && (c.generator === 'bed' || c.generator === 'room'));
/** Travels with a clip through splits, so its pieces can be recognised afterwards. `held` is set for locked music: how it was before, see `joinPieces`. */
interface Tag { id: string; params?: SynthClip['params']; held?: { duration: number; length: number } }
type Tagged = Clip & { __piece?: Tag };

const contentEnd = (s: Sequence): number => Math.max(1, ...s.tracks.map((t) => Math.max(0, ...t.clips.map(clipEnd))));

/** Wraps an edit of one sequence with the rules that hold whatever the edit does. */
export function onTimeline(seqId: string, recipe: (seq: Sequence, p: Project) => void, o: { ripple?: boolean } = {}): (p: Project) => void {
  return (p) => {
    const seq = p.sequences[seqId];
    if (!seq) throw new Error('This timeline is no longer in the project.');
    const fixed = openingOf(p, seqId)?.handoff, fitted = contentEnd(seq) === seq.duration;
    const opening = seq.openings && findClip(seq, seq.openings.clipId)?.clip, place = opening && [opening.start, opening.duration];
    for (const t of seq.tracks) for (const c of t.clips) {
      if (!isElastic(c)) continue;
      const held = c.kind === 'synth' && lockAt(seq, t, c.start, clipEnd(c), 'music') ? { duration: c.duration, length: Number(c.params.length) || framesToSec(c.duration, seq.fps) } : undefined;
      if (o.ripple || held) (c as Tagged).__piece = { id: c.id, ...(held && { held }), ...(c.kind === 'synth' && { params: { ...c.params } }) };
    }
    const notes = o.ripple ? holdNotes(seq, p) : null, cues = new Map(seq.tracks.flatMap((t) => (t.kind === 'caption' ? t.clips.map((c) => [c.id, c.duration] as const) : [])));
    if (o.ripple) withCutFrames(p, seq, () => recipe(seq, p)); else recipe(seq, p);
    notes?.();
    if (seq.openings && place) {
      const c = findClip(seq, seq.openings.clipId)?.clip;
      if (!c || c.start !== place[0] || c.duration !== place[1]) throw new Error(OPENING_FIXED);
    }
    joinPieces(seq);
    if (o.ripple) dropRemovedWords(seq, cues);
    stretchSounds(seq);
    if (fixed !== undefined) seq.duration = fixed; else if (fitted) refreshDuration(seq);
  };
}

/** A comment belongs to a moment of a shot, not to a time on the clock, so it follows that moment when time is added or taken out. */
function holdNotes(seq: Sequence, p: Project): (() => void) | null {
  const mine = p.comments.filter((c) => c.sequenceId === seq.id).flatMap((note) => {
    const under = seq.tracks.flatMap((t) => t.clips.filter((c) => note.frame >= c.start && note.frame < clipEnd(c))), lead = under.find((c) => c.kind === 'video' || c.kind === 'capture') ?? under.find((c) => c.kind === 'audio') ?? under.find((c) => 'transform' in c);
    return lead ? [{ note, id: lead.id, at: note.frame - lead.start, sec: lead.kind === 'video' || lead.kind === 'audio' ? sourceTimeAt(lead, note.frame - lead.start, seq.fps) : null, asset: 'assetId' in lead ? lead.assetId : null, kind: lead.kind }] : [];
  });
  if (!mine.length) return null;
  return () => {
    for (const { note, id, at, sec, asset, kind } of mine) {
      const all = seq.tracks.flatMap((t) => t.clips);
      if (sec === null) { const c = all.find((x) => x.id === id); if (c) note.frame = c.start + Math.min(at, c.duration - 1); }
      // After a cut the moment may be in the other half, which is a clip with a new name.
      else for (const c of all) if (c.kind === kind && (c.kind === 'video' || c.kind === 'audio') && c.assetId === asset) { const a = sourceTimeAt(c, 0, seq.fps), b = sourceTimeAt(c, c.duration, seq.fps); if (sec >= a - 1e-6 && sec < b) { note.frame = c.start + Math.min(c.duration - 1, Math.round(((sec - a) / (b - a)) * c.duration)); break; } }
      if (note.frame >= seq.duration) note.frame = Math.max(0, seq.duration - 1);
    }
  };
}

/**
 * Without the marks of a cut a bed arranges itself for its new length, ending included. Under a lock that would change music somebody
 * approved, so there it is cut like a recording: the arrangement stays, and only plays on across time that was added.
 */
function joinPieces(seq: Sequence): void {
  for (const track of seq.tracks) {
    const groups = new Map<string, Tagged[]>();
    for (const c of track.clips as Tagged[]) if (c.__piece) groups.set(c.__piece.id, [...(groups.get(c.__piece.id) ?? []), c]);
    for (const pieces of groups.values()) {
      const first = pieces[0], last = pieces[pieces.length - 1], { held } = first.__piece!, alone = !track.clips.some((c) => !pieces.includes(c) && c.start < clipEnd(last) && clipEnd(c) > first.start);
      if (held) {
        if (first.duration !== held.duration) for (const c of pieces as SynthClip[]) c.params.length ??= held.length;
        if (alone) pieces.slice(1).forEach((next, i) => { const c = pieces[i] as SynthClip, left = Math.floor((held.length - (Number(c.params.offset) || 0)) * fpsNumber(seq.fps) + 1e-6); c.duration = Math.max(c.duration, Math.min(next.start - c.start, left)); });
        continue;
      }
      if (pieces.length < 2 || !alone) continue;
      first.duration = clipEnd(last) - first.start;
      if (first.kind === 'synth') { first.params = first.__piece!.params!; first.fadeOut = (last as SynthClip).fadeOut; }
      if ('out' in last && last.out) (first as { out?: unknown }).out = last.out;
      track.clips = track.clips.filter((c) => !pieces.includes(c as Tagged) || c === first);
    }
    for (const c of track.clips as Tagged[]) delete c.__piece;
  }
}
/** A piece of a generated sound that is made longer than the sound it came from needs more of that sound. */
function stretchSounds(seq: Sequence): void {
  for (const t of seq.tracks) for (const c of t.clips) {
    if (c.kind !== 'synth' || c.params.length === undefined) continue;
    const end = Number(c.params.offset ?? 0) + framesToSec(c.duration, seq.fps);
    if (end > Number(c.params.length) + 1e-6) c.params.length = end;
  }
}
/** When time is taken out of the middle of a subtitle, the words spoken in it go too. `was` holds the lengths from before the edit. */
function dropRemovedWords(seq: Sequence, was: Map<string, number>): void {
  for (const t of seq.tracks) {
    if (t.kind !== 'caption') continue;
    for (const c of [...t.clips]) {
      if (c.kind !== 'caption' || !c.words.length || was.get(c.id) === c.duration) continue;
      const kept = c.words.filter((w) => w.f0 + w.f1 > 0 && (w.f0 + w.f1) / 2 < c.duration);
      if (kept.length === c.words.length) continue;
      if (!kept.length) { t.clips.splice(t.clips.indexOf(c), 1); continue; }
      const tokens = c.text.split(/\s+/).filter(Boolean);
      c.text = tokens.length === c.words.length ? tokens.filter((_, i) => kept.includes(c.words[i])).join(' ') : kept.map((w) => w.text).join(' ');
      c.words = kept;
    }
  }
}

// ───────────── locks ─────────────

const isMusic = (c: Clip): boolean => (c.kind === 'audio' || c.kind === 'synth') && c.bus === 'music';
export type ChangeOf = 'timing' | 'framing' | 'words' | 'sound' | 'style';
/** Which kinds of lock stand in the way of a change. */
function scopes(c: Clip, what: ChangeOf): LockScope[] {
  if (what === 'timing') return ['trims', ...(isMusic(c) ? ['music' as const] : []), ...(c.kind === 'caption' ? ['captions' as const] : [])];
  if (what === 'framing') return ['framing'];
  if (what === 'words') return [c.kind === 'caption' ? 'captions' : 'all'];
  return [isMusic(c) ? 'music' : c.kind === 'caption' ? 'captions' : 'all'];
}
/** `from` and `to` narrow the check to the part of the clip that would change. */
export function assertFree(seq: Sequence, track: Track, clip: Clip, what: ChangeOf, from = clip.start, to = clipEnd(clip)): void {
  for (const s of scopes(clip, what)) assertUnlocked(seq, track, clip, from, to, s);
}
/** Null when the clip may be changed, otherwise why not. */
export function lockReason(seq: Sequence, track: Track, clip: Clip, what: ChangeOf): string | null {
  try { assertFree(seq, track, clip, what); return null; } catch (e) { return (e as Error).message; }
}

// ───────────── groups ─────────────

export interface Placed { track: Track; clip: Clip }
export function pick(seq: Sequence, ids: Iterable<string>): Placed[] {
  const want = new Set(ids);
  return seq.tracks.flatMap((track) => track.clips.filter((c) => want.has(c.id)).map((clip) => ({ track, clip })));
}
/** The clips themselves plus everything linked to them. */
export function withLinks(seq: Sequence, ids: Iterable<string>): Placed[] {
  const chosen = pick(seq, ids), links = new Set(chosen.map((g) => g.clip.linkId).filter(Boolean)), mine = new Set(chosen.map((g) => g.clip.id));
  return seq.tracks.flatMap((track) => track.clips.filter((c) => mine.has(c.id) || (c.linkId && links.has(c.linkId))).map((clip) => ({ track, clip })));
}
const sort = (t: Track): void => { t.clips.sort((a, b) => a.start - b.start); };
const copyOf = (c: Clip): Clip => JSON.parse(JSON.stringify(c)) as Clip;
/** New ids throughout, keeping links between the copies. */
export function duplicate(clips: Clip[]): Clip[] {
  const links = new Map<string, string>();
  return clips.map((c) => {
    const n = copyOf(c);
    n.id = newId('clip');
    if (n.linkId) { if (!links.has(n.linkId)) links.set(n.linkId, newId('link')); n.linkId = links.get(n.linkId); }
    delete (n as Tagged).__piece;
    return n;
  });
}

// ───────────── edits ─────────────

/** How long a clip may be before its recording runs out, in frames. */
export function sourceRoom(p: Project, seq: Sequence, c: Clip): number {
  if ((c.kind !== 'video' && c.kind !== 'audio') || c.timeMap) return Infinity;
  const a = p.assets[c.assetId], sec = c.kind === 'video' ? a?.video?.durationSec : a?.audio?.durationSec ?? a?.video?.durationSec;
  return sec === undefined ? Infinity : Math.max(1, Math.floor(((sec - c.sourceIn) / c.speed) * fpsNumber(seq.fps) + 1e-6));
}

export interface Move { delta: number; /** Tracks to move by, counted among tracks of the same kind. */ lanes?: number; laneKind?: Track['kind']; copy?: boolean; solo?: boolean }
/** Moves a whole selection at once; whatever lies under it at the destination is overwritten. */
export function moveClips(seq: Sequence, ids: string[], m: Move): string[] {
  const group = m.solo ? pick(seq, ids) : withLinks(seq, ids);
  if (!group.length) return [];
  const delta = Math.max(Math.round(m.delta), -Math.min(...group.map((g) => g.clip.start)));
  const lanes = seq.tracks.filter((t) => t.kind === m.laneKind), mine = new Set(ids);
  const shifting = group.filter((g) => m.lanes && g.track.kind === m.laneKind && mine.has(g.clip.id)).map((g) => lanes.indexOf(g.track));
  const shift = shifting.length ? Math.max(-Math.min(...shifting), Math.min(lanes.length - 1 - Math.max(...shifting), m.lanes ?? 0)) : 0;
  const plan = group.map((g) => ({ ...g, to: shift && g.track.kind === m.laneKind && mine.has(g.clip.id) ? lanes[lanes.indexOf(g.track) + shift] : g.track }));
  if (!delta && !shift) return ids;
  for (const g of plan) {
    if (!m.copy) assertFree(seq, g.track, g.clip, 'timing');
    if (g.to.locked) throw new LockedError(`Track “${g.to.name}”`);
    const l = lockAt(seq, g.to, g.clip.start + delta, clipEnd(g.clip) + delta);
    if (l) throw new LockedError(l.reason ? `This part (${l.reason})` : 'This part of the timeline', l.id);
  }
  const moving = m.copy ? duplicate(plan.map((g) => g.clip)) : plan.map((g) => g.clip), links: Links = new Map();
  if (!m.copy) for (const g of plan) g.track.clips.splice(g.track.clips.findIndex((c) => c.id === g.clip.id), 1);
  plan.forEach((g, i) => clearRange(seq, g.to, moving[i].start + delta, clipEnd(moving[i]) + delta, links));
  plan.forEach((g, i) => { moving[i].start += delta; g.to.clips.push(moving[i]); sort(g.to); seq.duration = Math.max(seq.duration, clipEnd(moving[i])); });
  return m.copy ? moving.map((c) => c.id) : ids;
}

/** Frames the edge may move back before the clip runs out of recording. */
const headroom = (seq: Sequence, c: Clip): number => (c.kind === 'sequence' ? c.sourceIn : (c.kind === 'video' || c.kind === 'audio') && !c.timeMap ? Math.floor((c.sourceIn / c.speed) * fpsNumber(seq.fps) + 1e-6) : Infinity);
/** Only the stretch the edge passes over has to be unlocked: the rest of the clip stays exactly as it was. */
export function trim(seq: Sequence, p: Project, id: string, edge: 'in' | 'out', delta: number, o: { ripple?: boolean; solo?: boolean } = {}): void {
  const { track, clip } = mustFindClip(seq, id), group = o.solo ? [{ track, clip }] : withLinks(seq, [id]);
  let d = Math.round(delta);
  for (const g of group) {
    const others = g.track.clips.filter((c) => c !== g.clip), end = clipEnd(g.clip);
    if (edge === 'in') {
      d = Math.max(Math.min(d, g.clip.duration - 1), -headroom(seq, g.clip));
      if (!o.ripple) d = Math.max(d, Math.max(0, ...others.filter((c) => c.start < g.clip.start).map(clipEnd)) - g.clip.start);
    } else {
      d = Math.min(Math.max(d, 1 - g.clip.duration), Math.max(0, sourceRoom(p, seq, g.clip) - g.clip.duration));
      if (!o.ripple) d = Math.min(d, Math.min(Infinity, ...others.filter((c) => c.start >= end).map((c) => c.start)) - end);
    }
  }
  if (!d) return;
  for (const g of group) { const at = edge === 'in' ? g.clip.start : clipEnd(g.clip); assertFree(seq, g.track, g.clip, 'timing', Math.min(at, at + d), Math.max(at, at + d)); }
  if (o.ripple) { trimClip(seq, id, edge, d, o); return; }
  for (const { clip: c } of group) {
    c.duration += edge === 'in' ? -d : d;
    if (edge === 'out') { seq.duration = Math.max(seq.duration, clipEnd(c)); continue; }
    if (c.kind === 'sequence') c.sourceIn += d; else if ((c.kind === 'video' || c.kind === 'audio') && !c.timeMap) c.sourceIn += framesToSec(d, seq.fps) * c.speed;
    else if (c.kind === 'synth') { const was = Number(c.params.offset) || 0; c.params.length = Number(c.params.length) || was + framesToSec(c.duration + d, seq.fps); c.params.offset = Math.max(0, was + framesToSec(d, seq.fps)); }
    shiftLocalTimes(c, -d);
    c.start += d;
  }
}
export function split(seq: Sequence, ids: string[], frame: number): string[] {
  const made: string[] = [], done = new Set<string>();
  for (const id of ids) {
    if (done.has(id)) continue;
    const r = findClip(seq, id);
    if (!r || frame <= r.clip.start || frame >= clipEnd(r.clip)) continue;
    const group = withLinks(seq, [id]);
    for (const g of group) { assertFree(seq, g.track, g.clip, 'timing'); done.add(g.clip.id); }
    made.push(...splitClip(seq, id, frame));
  }
  return made;
}
export function remove(seq: Sequence, ids: string[], ripple: boolean): void {
  for (const g of withLinks(seq, ids)) {
    if (g.clip.id === seq.openings?.clipId) throw new Error(OPENING_FIXED);
    assertFree(seq, g.track, g.clip, 'timing');
  }
  removeClips(seq, ids, { ripple });
}
/** Limits a slip to what the recording holds. */
export function slip(seq: Sequence, p: Project, id: string, seconds: number): void {
  let s = seconds;
  for (const g of withLinks(seq, [id])) {
    if (g.clip.kind !== 'video' && g.clip.kind !== 'audio') continue;
    assertFree(seq, g.track, g.clip, 'timing');
    if (g.clip.timeMap) continue;
    const room = framesToSec(sourceRoom(p, seq, g.clip) - g.clip.duration, seq.fps) * g.clip.speed;
    s = Math.max(-g.clip.sourceIn, Math.min(Math.max(0, room), s));
  }
  if (s) slipClip(seq, id, s);
}
/** Moves a cut point. Linked sound with the same cut point follows. */
export function roll(seq: Sequence, p: Project, leftId: string, rightId: string, delta: number, solo = false): void {
  const l = mustFindClip(seq, leftId), r = mustFindClip(seq, rightId), pairs: [Placed, Placed][] = [[l, r]];
  if (!solo) for (const a of withLinks(seq, [leftId])) for (const b of withLinks(seq, [rightId])) if (a.clip.id !== leftId && b.clip.id !== rightId && a.track === b.track && clipEnd(a.clip) === b.clip.start) pairs.push([a, b]);
  let d = Math.round(delta);
  for (const [a, b] of pairs) {
    assertFree(seq, a.track, a.clip, 'timing'); assertFree(seq, b.track, b.clip, 'timing');
    d = Math.min(d, b.clip.duration - 1, Math.max(0, sourceRoom(p, seq, a.clip) - a.clip.duration));
    d = Math.max(d, 1 - a.clip.duration);
    if ((b.clip.kind === 'video' || b.clip.kind === 'audio') && !b.clip.timeMap) d = Math.max(d, -Math.floor((b.clip.sourceIn / b.clip.speed) * fpsNumber(seq.fps) + 1e-6));
    if (b.clip.kind === 'sequence') d = Math.max(d, -b.clip.sourceIn);
  }
  if (d) for (const [a, b] of pairs) rollEdit(seq, a.clip.id, b.clip.id, d);
}
/** Retimes a clip. With ripple the rest of the timeline follows its new length, otherwise it stops at the next clip. */
export function retime(seq: Sequence, p: Project, id: string, speed: number, ripple: boolean): void {
  const group = withLinks(seq, [id]).filter((g) => g.clip.kind === 'video' || g.clip.kind === 'audio');
  for (const g of group) assertFree(seq, g.track, g.clip, 'timing');
  const { clip } = mustFindClip(seq, id);
  if (clip.kind !== 'video' && clip.kind !== 'audio') return;
  const s = Math.min(8, Math.max(0.1, speed)), was = clipEnd(clip), grow = Math.max(1, Math.round((clip.duration * clip.speed) / s)) - clip.duration;
  if (ripple && grow > 0) insertTime(seq, was, grow);
  setSpeed(seq, id, s);
  if (ripple && grow < 0) rippleDelete(seq, was + grow, was);
  for (const g of group) {
    const next = Math.min(Infinity, ...g.track.clips.filter((c) => c.start > g.clip.start).map((c) => c.start));
    g.clip.duration = Math.max(1, Math.min(g.clip.duration, next - g.clip.start, sourceRoom(p, seq, g.clip)));
  }
}

/** Puts clips on the timeline together, clearing or opening room for them. Each entry names the track it belongs to. */
export function place(seq: Sequence, items: { trackId: string; clip: Clip }[], mode: 'overwrite' | 'ripple'): void {
  if (!items.length) return;
  const from = Math.min(...items.map((i) => i.clip.start)), to = Math.max(...items.map((i) => clipEnd(i.clip)));
  if (mode === 'ripple') insertTime(seq, from, to - from);
  const links: Links = new Map();
  for (const { trackId, clip } of items) {
    const t = seq.tracks.find((x) => x.id === trackId);
    if (!t) throw new Error('That track no longer exists.');
    assertUnlocked(seq, t, null, clip.start, clipEnd(clip));
    clearRange(seq, t, clip.start, clipEnd(clip), links);
    t.clips.push(clip); sort(t);
    seq.duration = Math.max(seq.duration, clipEnd(clip));
  }
}
/** A track of this kind with room for [from,to), topmost first; made when there is none. */
export function freeTrack(seq: Sequence, kind: Track['kind'], name: string, from: number, to: number, prefer?: (t: Track) => boolean): Track {
  const open = seq.tracks.filter((t) => t.kind === kind && !t.locked && !t.clips.some((c) => c.start < to && clipEnd(c) > from) && !lockAt(seq, t, from, to));
  const hit = (prefer && open.find(prefer)) ?? (prefer ? undefined : open.at(-1));
  if (hit) return hit;
  const t = makeTrack(kind, name), last = seq.tracks.findLastIndex((x) => x.kind === kind || (kind === 'visual' && x.kind !== 'audio' && x.kind !== 'caption'));
  addTrack(seq, t, last + 1);
  return seq.tracks[last + 1];
}

/** Source second under the playhead for footage and sound, for display. */
export const sourceSecond = (seq: Sequence, c: Clip, frame: number): number | null => (c.kind === 'video' || c.kind === 'audio' ? sourceTimeAt(c, frame - c.start, seq.fps) : null);
