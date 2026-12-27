/**
 * Long recordings: what has been decided about them, and the edits that keep those decisions true.
 *
 * Decisions live in `project.settings.longform`, so they are saved, undone and versioned like everything else. This file knows
 * nothing about Node: the studio page and the server make the same edits with the same functions. Each function changes the
 * draft it is given, so callers wrap it in an ordinary project edit.
 */
import {
  clipEnd, framesToSec, LockedError, lockAt, makeTrack, newId, secToFrames, shiftLocalTimes,
  type AudioClip, type CaptionClip, type Clip, type Cut, type Project, type Sequence, type Track, type Transcript, type Vec4, type VideoClip, type Word,
} from '@cut/core';

// ───────────────────────────── what is kept ─────────────────────────────

export interface SelectRequest {
  count: number;
  /** Seconds, shortest and longest wanted. */
  targetSec: [number, number];
  /** Topics or names to stay away from. */
  exclude: string[];
  /** Stretches of a recording that may not be used. */
  avoid: { assetId: string; t0: number; t1: number }[];
  /** Empty means every recording with speech. */
  assetIds: string[];
}
export type SelectStatus = 'proposed' | 'approved' | 'rejected';
export interface Select {
  id: string;
  /** The story it was found as; the same file and place always give the same key. */
  key: string;
  assetId: string;
  /** Source seconds. `found` is what CUT proposed, `t0` and `t1` include what was nudged since. */
  t0: number; t1: number; found: [number, number];
  title: string;
  /** Verbatim: the line that opens it, and the line it comes to. */
  opens: string; pays: string;
  /** Why it can stand alone, as sentences about this passage. */
  why: string[];
  /** What to listen for before using it. */
  cautions: string[];
  strength: number;
  status: SelectStatus;
  /** Subjects, for telling near-identical clips apart. */
  about: string[];
  /** Cuts already made from it. */
  cutIds: string[];
  /** Chosen by hand, so it is used as it is, even when somebody asked to leave it out. */
  own?: boolean;
}
export interface LeftOut { assetId: string; t0: number; t1: number; quote: string; why: string; kind: 'asked' | 'excluded' | 'thin' }
export interface SelectList {
  request: SelectRequest; foundAt: string;
  /** Shown, best first. */
  items: Select[];
  /** Next best, best first. */
  bench: Select[];
  aside: LeftOut[];
  /** How many were strong enough, and what is missing when that is fewer than asked. */
  strong: number; note: string[];
}

export type RemovalKind = 'pause' | 'hesitation' | 'repeat' | 'false-start' | 'restart' | 'take' | 'asked';
export interface Removal {
  id: string; from: number; to: number; kind: RemovalKind; why: string; text?: string;
  /** True while it is out of the master. */
  out: boolean;
  /** How the join it leaves behind is softened after a tight cleanup. */
  soft?: Softening;
}
export interface Softening {
  /** A slightly closer framing of the same shot, for the piece after the join, and the source second up to which it is right. */
  near?: Vec4; until?: number;
  /** A nearer view of the same thing, filmed separately, that can cover the join. */
  cover?: { assetId: string; from: number; sec: number };
}
export interface Chapter { id: string; /** Source or event second at which it begins. */ t: number; title: string }
export interface MasterInfo {
  /** The recording whose sound carries the master. For several angles, the one that was chosen for sound. */
  assetId: string; groupId?: string;
  pictureTrack: string; soundTrack: string; captionTrack: string;
  level: 'none' | 'light' | 'tight'; removals: Removal[]; chapters: Chapter[];
  /** What the picture track looked like when CUT last laid it, so that cuts somebody made by hand are noticed and kept. */
  laid?: string;
  /** The track that holds the cutaways CUT put over joins. */
  coverTrack?: string;
}

/** One recording of an event. `t = rate * event + offset` gives its own seconds for a moment of the event. */
export interface Angle {
  assetId: string; label: string; offset: number; rate: number;
  /** Largest difference that is left between this recording's sound and the event's, milliseconds. */
  errorMs: number; confidence: number;
  /** Voices of the event whose face this angle shows, and how large, 0..1 of the picture's height. */
  shows: Record<string, number>;
  /** Everyone together, seen from further away. */
  wide: boolean;
  sound: { floorDb: number; voiceDb: number; topHz: number; score: number };
}
export interface AngleOverride { id: string; /** Event seconds. */ from: number; to: number; assetId: string }
export interface AngleGroup {
  id: string; name: string;
  /** The recording whose clock is the event's clock. */
  refId: string; soundId: string;
  angles: Angle[]; overrides: AngleOverride[];
  options: { minShot: number; reactions: boolean };
  masterId?: string;
}
export interface Translation { lang: string; from: string; engine: string; machine: boolean; at: string; /** Cues to look at first: caption clip id and what was noticed. */ check: Record<string, string[]>; reviewed: boolean }

export interface Longform { version: 1; selects: SelectList | null; masters: Record<string, MasterInfo>; groups: Record<string, AngleGroup>; translations: Record<string, Translation> }
const EMPTY: Longform = { version: 1, selects: null, masters: {}, groups: {}, translations: {} };
/** Reading never writes: a project without long-form work gives an empty record. */
export function longform(p: Pick<Project, 'settings'>): Longform { const s = p.settings.longform as Longform | undefined; return s?.version === 1 ? s : EMPTY; }
/** The record inside a draft, made when it is missing. */
export function editLongform(d: Project): Longform {
  if ((d.settings.longform as Longform | undefined)?.version !== 1) d.settings.longform = structuredClone(EMPTY);
  return d.settings.longform as Longform;
}

// ───────────────────────────── selects ─────────────────────────────

const shared = (a: { t0: number; t1: number }, b: { t0: number; t1: number }) => Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0);
export const STRONG = 0.68;
export const strengthWord = (s: number): string => (s >= 0.86 ? 'Very strong' : s >= STRONG ? 'Strong' : s >= 0.45 ? 'Fair' : 'Weak');

/** Other selects that use the same seconds, and other selects about the same thing. */
export function clashes(list: Select[], s: Select): { with: Select; seconds: number; same: boolean }[] {
  return list.flatMap((o) => {
    if (o.id === s.id || o.status === 'rejected') return [];
    const seconds = o.assetId === s.assetId ? shared(s, o) : 0, common = s.about.filter((w) => o.about.includes(w)).length, same = common >= 4 && common / Math.min(s.about.length, o.about.length) > 0.6;
    return seconds > 0.5 || same ? [{ with: o, seconds: Math.max(0, seconds), same }] : [];
  });
}
const place = (l: SelectList, id: string): Select => { const s = l.items.find((x) => x.id === id); if (!s) throw new Error('That select is no longer in the list.'); return s; };

export function setStatus(d: Project, id: string, status: SelectStatus): void { const l = editLongform(d).selects; if (l) place(l, id).status = status; syncFlags(d); }

/** The best passage that is not in the list, does not share seconds with it and was not turned down before. */
export function nextBest(l: SelectList, forId?: string): Select | null {
  const others = l.items.filter((x) => x.id !== forId && x.status !== 'rejected');
  return l.bench.find((b) => b.status !== 'rejected' && !clashes(others, b).length) ?? l.bench.find((b) => b.status !== 'rejected' && !clashes(others, b).some((c) => c.seconds > 0.5)) ?? null;
}
/** Puts the next best passage in the place of this one. What was swapped out goes to the end of the bench and is not offered again. */
export function swapSelect(d: Project, id: string): Select {
  const l = editLongform(d).selects;
  if (!l) throw new Error('There is no list of selects yet.');
  const next = nextBest(l, id), i = l.items.findIndex((x) => x.id === id);
  if (i < 0) throw new Error('That select is no longer in the list.');
  if (!next) throw new Error('There is nothing else to swap in. Every other passage was turned down, is too thin, or uses the same seconds.');
  const old = l.items[i];
  l.bench.splice(l.bench.findIndex((x) => x.id === next.id), 1);
  l.items[i] = { ...next, status: 'proposed' };
  l.bench.push({ ...old, status: 'rejected' });
  syncFlags(d);
  return l.items[i];
}
/** Adds a passage from the bench without taking another one away. */
export function addFromBench(d: Project, id: string): void { const l = editLongform(d).selects, i = l?.bench.findIndex((x) => x.id === id) ?? -1; if (!l || i < 0) return; const [s] = l.bench.splice(i, 1); l.items.push({ ...s, status: 'proposed' }); syncFlags(d); }

/** A passage somebody picked in the transcript, or took back from what was left out. It counts as approved. */
export function addOwn(d: Project, assetId: string, t0: number, t1: number, caution?: string): Select {
  const l = editLongform(d), a = d.assets[assetId], t = a?.transcriptId ? d.transcripts[a.transcriptId] : undefined;
  if (!t?.words.length) throw new Error('This recording has no transcript to choose from.');
  const [first, last] = wordRange(t.words, t0, t1), lines = linesIn(t, t.words[first].t0, t.words[last].t1), from = round(inBefore(t.words, first)), to = round(outAfter(t.words, last, a.audio?.durationSec)), id = newId('sel');
  const same = l.selects?.items.find((x) => x.own && x.assetId === assetId && Math.abs(x.t0 - from) < 0.05 && Math.abs(x.t1 - to) < 0.05);
  if (same) return same;
  const s: Select = { id, key: `own:${Math.round(from * 10)}:${Math.round(to * 10)}`, assetId, t0: from, t1: to, found: [from, to], title: (lines[0]?.text ?? t.words[first].text).replace(/[.!]$/, ''), opens: lines[0]?.text ?? '', pays: lines.at(-1)?.text ?? '', why: ['You chose this passage yourself.'], cautions: caution ? [caution] : [], strength: 0.6, /* What somebody asked to leave out is approved on purpose, never in passing. */ status: caution ? 'proposed' : 'approved', about: [], cutIds: [], own: true };
  l.selects ??= { request: { count: 5, targetSec: [25, 60], exclude: [], avoid: [], assetIds: [] }, foundAt: new Date().toISOString(), items: [], bench: [], aside: [], strong: 0, note: [] };
  l.selects.items.push(s);
  syncFlags(d);
  return s;
}

/** Room kept before the first and after the last word, seconds. */
const HEAD = 0.12, TAIL = 0.22;
export const inBefore = (words: Word[], i: number): number => Math.max(0, i ? (words[i - 1].t1 + words[i].t0) / 2 : 0, words[i].t0 - HEAD);
export const outAfter = (words: Word[], i: number, end = Infinity): number => Math.min(words[i].t1 + TAIL, i + 1 < words.length ? (words[i].t1 + words[i + 1].t0) / 2 + 0.02 : end);
/** First and last word of a stretch. */
export function wordRange(words: Word[], t0: number, t1: number): [number, number] {
  let a = 0, z = words.length;
  while (a < z) { const m = (a + z) >> 1; if ((words[m].t0 + words[m].t1) / 2 < t0) a = m + 1; else z = m; }
  const first = Math.min(a, words.length - 1);
  z = words.length;
  while (a < z) { const m = (a + z) >> 1; if ((words[m].t0 + words[m].t1) / 2 <= t1) a = m + 1; else z = m; }
  return [first, Math.max(first, a - 1)];
}
const closes = (w: Word) => /[.!?…]["”’)]?$/.test(w.text);
/** Moves one end by a word or a sentence. Ends always lie in the quiet between words. */
export function nudgeSelect(d: Project, id: string, edge: 'in' | 'out', by: 'word' | 'sentence', dir: 1 | -1): void {
  const l = editLongform(d).selects;
  if (!l) return;
  const s = place(l, id), a = d.assets[s.assetId], t = a?.transcriptId ? d.transcripts[a.transcriptId] : undefined;
  if (!t?.words.length) throw new Error('This recording has no transcript to move along.');
  const w = t.words, [first, last] = wordRange(w, s.t0, s.t1), least = 3;
  if (edge === 'in') {
    let i = first + dir;
    if (by === 'sentence') { if (dir > 0) while (i < w.length && !closes(w[i - 1])) i++; else while (i > 0 && !closes(w[i - 1])) i--; }
    s.t0 = round(inBefore(w, Math.max(0, Math.min(i, last - least))));
  } else {
    let i = last + dir;
    if (by === 'sentence') { if (dir > 0) while (i < w.length - 1 && !closes(w[i])) i++; else while (i > 0 && !closes(w[i])) i--; }
    s.t1 = round(outAfter(w, Math.min(w.length - 1, Math.max(i, first + least)), a.audio?.durationSec));
  }
  syncFlags(d);
}
/** Puts an end at a moment, on the nearest gap between words. */
export function setEdge(d: Project, id: string, edge: 'in' | 'out', sec: number): void {
  const l = editLongform(d).selects;
  if (!l) return;
  const s = place(l, id), a = d.assets[s.assetId], w = (a?.transcriptId && d.transcripts[a.transcriptId]?.words) || [];
  if (!w.length) { if (edge === 'in') s.t0 = round(Math.min(sec, s.t1 - 1)); else s.t1 = round(Math.max(sec, s.t0 + 1)); } else {
    const [first, last] = wordRange(w, s.t0, s.t1);
    const at = (f: (i: number) => number, lo: number, hi: number) => { let best = lo; for (let i = lo; i <= hi; i++) if (Math.abs(f(i) - sec) < Math.abs(f(best) - sec)) best = i; return best; };
    if (edge === 'in') s.t0 = round(inBefore(w, at((i) => inBefore(w, i), 0, Math.max(0, last - 3)))); else s.t1 = round(outAfter(w, at((i) => outAfter(w, i), Math.min(w.length - 1, first + 3), w.length - 1), a.audio?.durationSec));
  }
  syncFlags(d);
}
export function resetSelect(d: Project, id: string): void { const l = editLongform(d).selects; if (!l) return; const s = place(l, id); [s.t0, s.t1] = s.found; syncFlags(d); }
const round = (x: number) => Math.round(x * 1000) / 1000;

// ───────────────────────────── the master ─────────────────────────────

export const mastersOf = (p: Project): { sequence: Sequence; info: MasterInfo }[] => Object.entries(longform(p).masters).flatMap(([id, info]) => (p.sequences[id] ? [{ sequence: p.sequences[id], info }] : []));
export const masterFor = (p: Project, assetId: string): { sequence: Sequence; info: MasterInfo } | null => {
  const g = Object.values(longform(p).groups);
  return mastersOf(p).find((m) => m.info.assetId === assetId || g.some((x) => x.id === m.info.groupId && x.angles.some((a) => a.assetId === assetId))) ?? null;
};
const soundOf = (seq: Sequence, m: MasterInfo): AudioClip[] => (seq.tracks.find((t) => t.id === m.soundTrack)?.clips ?? []).filter((c): c is AudioClip => c.kind === 'audio' && c.assetId === m.assetId);

/** Reads the sound of a master once, for asking many times where a second went. */
export function clockOf(seq: Sequence, m: MasterInfo) {
  const { num, den } = seq.fps, rate = num / den, end = seq.duration, l = soundOf(seq, m).map((c) => ({ start: c.start, duration: c.duration, sourceIn: c.sourceIn, speed: c.speed }));
  const frame = (sec: number): number | null => { for (const c of l) { const f = ((sec - c.sourceIn) / c.speed) * rate; if (f >= -0.5 && f < c.duration - 0.01) return c.start + Math.max(0, Math.round(f)); } return null; };
  return { frame, near: (sec: number): number => { const at = frame(sec); if (at !== null) return at; let best = end, first = Infinity; for (const c of l) if (c.sourceIn >= sec && c.sourceIn < first) { first = c.sourceIn; best = c.start; } return best; } };
}
/** The master's frame that plays a source second, or null while that second is taken out. */
export const frameOf = (seq: Sequence, m: MasterInfo, sec: number): number | null => clockOf(seq, m).frame(sec);
/** The same, or the first moment after it that is still in the master. */
export const frameNear = (seq: Sequence, m: MasterInfo, sec: number): number => clockOf(seq, m).near(sec);
export function secondAt(seq: Sequence, m: MasterInfo, frame: number): number | null { const c = soundOf(seq, m).find((x) => frame >= x.start && frame < clipEnd(x)); return c ? c.sourceIn + framesToSec(frame - c.start, seq.fps) * c.speed : null; }

/** Writes chapters and selects onto the masters as marks, and the chapter list into the master's description. */
export function syncFlags(d: Project): void {
  const l = editLongform(d);
  for (const [id, m] of Object.entries(l.masters)) {
    const seq = d.sequences[id];
    if (!seq) { delete l.masters[id]; continue; }
    const at = clockOf(seq, m), kept = seq.markers.filter((x) => !x.data?.chapter && !x.data?.select), marks: Sequence['markers'] = [];
    for (const c of m.chapters) { const f = at.near(c.t); if (f < seq.duration) marks.push({ id: `mk_${c.id}`, frame: f, label: c.title, kind: 'note', data: { chapter: true, t: c.t } }); }
    const group = m.groupId ? l.groups[m.groupId] : undefined;
    for (const s of l.selects?.items ?? []) {
      if (s.status === 'rejected') continue;
      const [t0, t1] = onClock(m, group, s) ?? [];
      if (t0 === undefined || t1 === undefined) continue;
      marks.push({ id: `mk_${s.id}`, frame: Math.min(seq.duration - 1, at.near(t0)), label: `${s.status === 'approved' ? 'Approved' : 'Select'}: ${s.title}`, kind: 'beat', data: { select: s.id, status: s.status, to: Math.min(seq.duration, at.near(t1)) } });
    }
    const next = [...kept, ...marks.sort((a, b) => a.frame - b.frame)];
    if (JSON.stringify(next) !== JSON.stringify(seq.markers)) seq.markers = next;
    const cut = d.cuts.find((c) => c.sequenceId === id), text = chapterText(seq, m);
    if (cut && cut.post.caption !== text) cut.post.caption = text;
    // Excerpts point back at the frames that hold their source now, wherever the master has moved them.
    for (const s of Object.values(d.sequences)) if (s.parent?.sequenceId === id && s.id !== id) { const span = sourceSpan(s), on = span && onClock(m, group, span); if (on) { const from = at.near(on[0]), to = Math.max(from + 1, at.near(on[1])); if (from !== s.parent.from || to !== s.parent.to) s.parent = { sequenceId: id, from, to }; } }
  }
}
/** A stretch of one recording in the seconds of the master's sound. Null when it is another recording altogether. */
function onClock(m: MasterInfo, g: AngleGroup | undefined, s: { assetId: string; t0: number; t1: number }): [number, number] | null {
  if (s.assetId === m.assetId) return [s.t0, s.t1];
  const from = g?.angles.find((a) => a.assetId === s.assetId), to = g?.angles.find((a) => a.assetId === m.assetId);
  if (!from || !to) return null;
  const move = (t: number) => ((t - from.offset) / from.rate) * to.rate + to.offset;
  return [move(s.t0), move(s.t1)];
}
/** Which part of which recording an excerpt was made from: written into it when it was made, and never changed by the master. */
export function sourceSpan(seq: Sequence): { assetId: string; t0: number; t1: number } | null { const d = seq.markers.find((m) => m.data?.excerpt)?.data?.excerpt as { assetId: string; t0: number; t1: number } | undefined; return d ?? null; }

const stamp = (s: number) => { const t = Math.floor(s + 1e-6), h = Math.floor(t / 3600), p = (n: number) => String(n).padStart(2, '0'); return h ? `${h}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}` : `${Math.floor(t / 60)}:${p(t % 60)}`; };
/** Where each chapter begins in the master as it is now. The first always starts at zero, which video sites ask for. */
export function chapterTimes(seq: Sequence, m: MasterInfo): { sec: number; title: string }[] {
  const out: { sec: number; title: string }[] = [], at = clockOf(seq, m);
  for (const c of m.chapters) { const f = at.near(c.t), sec = out.length ? framesToSec(f, seq.fps) : 0; if (f >= seq.duration) continue; const last = out.at(-1); if (last && sec - last.sec < 10) continue; out.push({ sec, title: c.title }); }
  return out;
}
export const chapterText = (seq: Sequence, m: MasterInfo): string => chapterTimes(seq, m).map((c) => `${stamp(c.sec)} ${c.title}`).join('\n');

/** The sequence as the video it is: what the exporter and the film list work with. */
export function masterCut(seq: Sequence, name: string, o: { shots: string; sound: string }): Cut {
  return {
    id: `cut_${seq.id.replace(/^seq_/, '')}`, ideaId: 'long:master', destination: 'web', sequenceId: seq.id, name, look: 'source',
    direction: { opening: 'Starts where the recording starts.', shots: o.shots, sound: o.sound, text: 'Subtitles for everything that is said.', ending: 'Ends where the recording ends.', voice: 'source' },
    post: { caption: '', title: name, searchPhrases: [], hashtags: [] }, covers: [], testPlan: [], warnings: [], approved: false, createdAt: new Date().toISOString(),
  };
}

const pictureOf = (seq: Sequence, m: MasterInfo): string => (seq.tracks.find((t) => t.id === m.pictureTrack)?.clips ?? []).map((c) => `${c.start}+${c.duration}${c.kind === 'video' ? c.assetId.slice(-6) : c.kind}`).join();
/** True when the picture was cut by hand since CUT laid it. */
export const cutByHand = (seq: Sequence, m: MasterInfo): boolean => m.laid !== undefined && m.laid !== pictureOf(seq, m);
/** Remembers the picture as CUT's own work. */
export function noteLaid(seq: Sequence, m: MasterInfo): void { m.laid = pictureOf(seq, m); }

// ── taking out and putting back ──

/** Frames of a master that belong to a stretch of source time. Null when it is not there in one piece. */
function framesFor(seq: Sequence, m: MasterInfo, r: { from: number; to: number }): [number, number] | null {
  const rate = seq.fps.num / seq.fps.den;
  for (const c of soundOf(seq, m)) { const a = Math.round(((r.from - c.sourceIn) / c.speed) * rate), z = Math.round(((r.to - c.sourceIn) / c.speed) * rate); if (a >= 0 && z <= c.duration && z > a) return [c.start + a, c.start + z]; }
  return null;
}
const guard = (seq: Sequence, from: number, to: number) => { for (const t of seq.tracks) { if (t.locked && t.clips.some((c) => clipEnd(c) > from)) throw new LockedError(`Track “${t.name}”`); const l = lockAt(seq, t, from, to); if (l) throw new LockedError(l.reason ? `This part (${l.reason})` : 'This part of the master', l.id); const own = t.clips.find((c) => c.locked && clipEnd(c) > from); if (own) throw new LockedError(`“${own.name || own.kind}”`); } };

/**
 * Takes stretches out of the master on every track in one pass and closes the gaps. Subtitles are moved, not split: a cue that
 * runs over a shortened pause stays one cue. Returns the removals that could not be made, because a hand edit is in the way.
 */
export function takeOut(d: Project, seqId: string, list: Removal[]): Removal[] {
  const m = editLongform(d).masters[seqId], old = d.sequences[seqId], spans: [number, number][] = [], refused: Removal[] = [];
  if (!m || !old) throw new Error('That is not a master.');
  const seq = plain(old), rate = seq.fps.num / seq.fps.den, done: { r: Removal; from: number; to: number }[] = [];
  for (const r of list) {
    const f = framesFor(seq, m, r);
    if (!f || spans.some(([a, z]) => f[0] < z && f[1] > a)) { refused.push(r); continue; }
    const c = soundOf(seq, m).find((x) => f[0] >= x.start && f[1] <= clipEnd(x))!;
    // The exact seconds that left, on the frame grid, so that putting them back fits to the frame.
    done.push({ r, from: c.sourceIn + ((f[0] - c.start) / rate) * c.speed, to: c.sourceIn + ((f[1] - c.start) / rate) * c.speed });
    spans.push(f);
  }
  if (!spans.length) return refused;
  spans.sort((a, b) => a[0] - b[0]);
  guard(seq, spans[0][0], seq.duration);
  const own = m.laid !== undefined && !cutByHand(seq, m);
  unsoften(seq, m);
  const next = without(seq, spans);
  d.sequences[seqId] = next;
  if (own) noteLaid(next, m);
  for (const x of done) { const r = m.removals.find((y) => y.id === x.r.id); if (r) { r.out = true; r.from = x.from; r.to = x.to; } }
  soften(d, next, m);
  syncFlags(d);
  return refused;
}
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The sequence without these stretches (sorted, apart). */
export function without(seq: Sequence, spans: [number, number][]): Sequence {
  const gone = [0]; for (const [a, z] of spans) gone.push(gone[gone.length - 1] + z - a);
  /** Where a frame ends up; frames inside a removed stretch move to its place. */
  const move = (f: number) => { let i = 0, hi = spans.length; while (i < hi) { const k = (i + hi) >> 1; if (spans[k][1] <= f) i = k + 1; else hi = k; } return i < spans.length && f > spans[i][0] ? spans[i][0] - gone[i] : f - gone[i]; };
  const within = (f: number) => { let i = 0, hi = spans.length; while (i < hi) { const k = (i + hi) >> 1; if (spans[k][1] <= f) i = k + 1; else hi = k; } return i < spans.length && f >= spans[i][0]; };
  const links = new Map<string, string>(), link = (id: string | undefined, part: number) => { if (!id || !part) return id; const k = `${id}/${part}`; let n = links.get(k); if (!n) links.set(k, (n = newId('link'))); return n; };
  const tracks = seq.tracks.map((t): Track => ({ ...t, clips: t.clips.flatMap((c): Clip[] => {
    const end = clipEnd(c), hit = spans.filter(([a, z]) => a < end && z > c.start);
    if (!hit.length) return [{ ...c, start: move(c.start) }];
    if (c.kind === 'caption') return captionWithout(c, move, within);
    // Everything that is not recorded material only gets shorter: a title or a bed is not cut into pieces.
    if (c.kind !== 'video' && c.kind !== 'audio') { const a = move(c.start), z = move(end); return z > a ? [{ ...c, start: a, duration: z - a }] : []; }
    const out: Clip[] = [], keep: [number, number][] = [];
    let at = c.start; for (const [a, z] of hit) { if (a > at) keep.push([at, a]); at = Math.max(at, z); } if (at < end) keep.push([at, end]);
    keep.forEach(([a, z], part) => {
      const k = plain(c) as VideoClip | AudioClip, by = a - c.start;
      if (part) k.id = newId('clip');
      if (by) { if (k.timeMap) shiftLocalTimes(k, -by); else { k.sourceIn += framesToSec(by, seq.fps) * k.speed; shiftLocalTimes(k, -by); } }
      k.start = move(a); k.duration = z - a; k.linkId = link(c.linkId, part + (keep[0][0] > c.start ? 1 : 0));
      // The mixer ramps every edge, so a join in the room's own quiet needs no fade of its own.
      if (k.kind === 'audio') { if (a > c.start) k.fadeIn = 0; if (z < end) k.fadeOut = 0; } else { if (a > c.start) delete k.in; if (z < end) delete k.out; }
      out.push(k);
    });
    return out;
  }) }));
  return { ...seq, tracks, duration: Math.max(1, seq.duration - gone[gone.length - 1]), markers: seq.markers.map((x) => ({ ...x, frame: move(x.frame) })), locks: seq.locks.map((l) => ({ ...l, from: move(l.from), to: move(l.to) })) };
}
function captionWithout(c: CaptionClip, move: (f: number) => number, within: (f: number) => boolean): CaptionClip[] {
  if (!c.words.length) { const a = move(c.start), z = move(clipEnd(c)); return z - a > 2 ? [{ ...c, start: a, duration: z - a }] : []; }
  const kept = c.words.filter((w) => !within(Math.round(c.start + (w.f0 + w.f1) / 2)));
  if (!kept.length) return [];
  const start = move(c.start + Math.max(0, Math.round(kept[0].f0))), end = Math.max(start + 1, move(clipEnd(c)));
  return [{ ...c, start, duration: end - start, text: kept.length === c.words.length ? c.text : sentence(kept.map((w) => w.text).join(' '), c.text), words: kept.map((w) => { const a = move(Math.round(c.start + w.f0)) - start; return { text: w.text, f0: Math.max(0, a), f1: Math.max(a + 1, move(Math.round(c.start + w.f1)) - start) }; }) }];
}
const sentence = (s: string, like: string) => (/^\p{Lu}/u.test(like) ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Puts one removal back where it was, with its picture, its sound and its words. */
export const putBack = (d: Project, seqId: string, removalId: string): void => putAllBack(d, seqId, [removalId]);
/** The same for many. From the end, so that every place still has the neighbours it had when it was taken out. */
export function putAllBack(d: Project, seqId: string, ids: string[]): void {
  const m = editLongform(d).masters[seqId], old = d.sequences[seqId];
  if (!m || !old) throw new Error('That is not a master.');
  const list = ids.map((id) => { const r = m.removals.find((x) => x.id === id); if (!r) throw new Error('That removal is no longer listed.'); return r; }).filter((r) => r.out).sort((a, b) => b.from - a.from);
  if (!list.length) return;
  const seq = plain(old), own = m.laid !== undefined && !cutByHand(seq, m);
  unsoften(seq, m);
  for (const r of list) { open(seq, m, r); captionsBack(d, seq, m, r); }
  d.sequences[seqId] = seq;
  if (own) noteLaid(seq, m);
  for (const r of list) r.out = false;
  soften(d, seq, m);
  syncFlags(d);
}

// ── hiding the joins ──

/** Seconds of a cutaway that are seen before the join it covers. */
const EARLY = 0.5;
const coverName = (r: Removal) => `Covers a join (${r.id})`;
const isCover = (c: Clip, m: MasterInfo): c is VideoClip => c.kind === 'video' && !c.locked && m.removals.some((r) => r.soft?.cover && c.name === coverName(r) && c.assetId === r.soft.cover.assetId && Math.abs(c.sourceIn - r.soft.cover.from) < 1e-3 && !c.crop);
/** Takes CUT's own closer framings and cutaways off again. What somebody changed since is theirs and stays. */
function unsoften(seq: Sequence, m: MasterInfo): void {
  const near = new Set(m.removals.flatMap((r) => (r.soft?.near ? [JSON.stringify(r.soft.near)] : [])));
  for (const c of seq.tracks.find((t) => t.id === m.pictureTrack)?.clips ?? []) if (c.kind === 'video' && !c.locked && c.crop && near.has(JSON.stringify(c.crop))) delete c.crop;
  const covers = seq.tracks.find((t) => t.id === m.coverTrack);
  if (!covers || covers.locked) return;
  covers.clips = covers.clips.filter((c) => !isCover(c, m));
  if (!covers.clips.length) { seq.tracks = seq.tracks.filter((t) => t !== covers); delete m.coverTrack; }
}
/**
 * After a tight cleanup the same shot jumps at every join. As in the short cuts, the picture changes between its whole width and a
 * slightly closer framing there, or a nearer view of the same thing covers the join. It is worked out afresh whenever something is
 * taken out or put back, so a join and its softening come and go together. A light cleanup is left as it is.
 */
export function soften(d: Project, seq: Sequence, m: MasterInfo): void {
  const track = seq.tracks.find((t) => t.id === m.pictureTrack);
  if (m.level !== 'tight' || m.groupId || !track || track.locked) return;
  const fps = seq.fps, slack = 0.75 / (fps.num / fps.den), clips = track.clips.filter((c): c is VideoClip => c.kind === 'video').sort((a, b) => a.start - b.start), covers: VideoClip[] = [], mine = seq.tracks.find((t) => t.id === m.coverTrack);
  const endOf = (c: VideoClip) => c.sourceIn + framesToSec(c.duration, fps) * c.speed, joins = m.removals.filter((r) => r.out && r.soft).sort((a, b) => a.from - b.from);
  let close = false;
  for (let i = 1; i < clips.length; i++) {
    const p = clips[i - 1], c = clips[i], r = p.assetId === c.assetId && clipEnd(p) === c.start && !p.timeMap && !c.timeMap ? joins.find((x) => Math.abs(x.from - endOf(p)) < slack && Math.abs(x.to - c.sourceIn) < slack) : undefined;
    if (!r || c.crop || c.locked || (p.crop && !close)) { close = false; continue; }
    const cover = r.soft!.cover, from = c.start - secToFrames(EARLY, fps), size = cover ? secToFrames(cover.sec, fps) : 0;
    if (cover && d.assets[cover.assetId]?.video && from >= 0 && from + size <= seq.duration && ![...covers, ...(mine?.clips ?? [])].some((x) => x.start < from + size && clipEnd(x) > from)) {
      covers.push({ ...plain(c), id: newId('clip'), linkId: undefined, name: coverName(r), assetId: cover.assetId, start: from, duration: size, sourceIn: cover.from, speed: 1, effects: [] });
      // The picture under it keeps the framing it had, so the join is only seen once: when the cutaway ends.
      if (close && p.crop && fitsIn(c, r, endOf(c))) c.crop = plain(p.crop); else close = false;
      continue;
    }
    close = !close && !!r.soft!.near && fitsIn(c, r, endOf(c));
    if (close) c.crop = [...r.soft!.near!] as Vec4;
  }
  if (!covers.length) return;
  if (mine) { mine.clips = [...mine.clips, ...covers].sort((a, b) => a.start - b.start); return; }
  const t = makeTrack('visual', 'Cutaways', covers.sort((a, b) => a.start - b.start)), at = seq.tracks.indexOf(track);
  m.coverTrack = t.id;
  seq.tracks = [...seq.tracks.slice(0, at + 1), t, ...seq.tracks.slice(at + 1)];
}
/** A closer framing belongs to one shot. A piece that runs on into the next one is shown whole. */
const fitsIn = (c: VideoClip, r: Removal, end: number): boolean => !c.timeMap && end <= (r.soft?.until ?? Infinity) + 0.05;

function open(seq: Sequence, m: MasterInfo, r: Removal): void {
  const fps = seq.fps, n = secToFrames(r.to - r.from, fps), near = 0.5 / (fps.num / fps.den), sound = soundOf(seq, m);
  const left = sound.find((c) => Math.abs(c.sourceIn + framesToSec(c.duration, fps) * c.speed - r.from) < near), right = sound.find((c) => Math.abs(c.sourceIn - r.to) < near);
  if (!left && !right) throw new Error('This place in the master was changed by hand, so CUT cannot tell where it belongs. Undo that change first, or trim the clip there.');
  if (left && right && clipEnd(left) !== right.start) throw new Error('Something else was put into this place in the master. Take it out first.');
  const at = left ? clipEnd(left) : right!.start;
  guard(seq, at, seq.duration);
  for (const t of seq.tracks) {
    for (const c of t.clips) if (c.start >= at) c.start += n; else if (clipEnd(c) > at) { c.duration += n; if (c.kind === 'caption') for (const w of c.words) if (c.start + w.f0 >= at) { w.f0 += n; w.f1 += n; } }
    if (t.id !== m.soundTrack && t.id !== m.pictureTrack) continue;
    const a = t.clips.find((c) => clipEnd(c) === at && (c.kind === 'video' || c.kind === 'audio')) as VideoClip | AudioClip | undefined, z = t.clips.find((c) => c.start === at + n && (c.kind === 'video' || c.kind === 'audio')) as VideoClip | AudioClip | undefined;
    // A framing somebody gave to one side stays on that side.
    const runs = a && z && a.assetId === z.assetId && !a.timeMap && !z.timeMap && JSON.stringify('crop' in a ? a.crop : null) === JSON.stringify('crop' in z ? z.crop : null) && Math.abs(a.sourceIn + framesToSec(a.duration + n, fps) * a.speed - z.sourceIn) < near * 2;
    if (a) { a.duration += n; if (a.kind === 'audio') a.fadeOut = 0; } else if (z) { z.start -= n; z.duration += n; if (!z.timeMap) z.sourceIn -= framesToSec(n, fps) * z.speed; if (z.kind === 'audio') z.fadeIn = 0; }
    if (runs) { a.duration += z.duration; if (a.kind === 'audio' && z.kind === 'audio') a.fadeOut = z.fadeOut; t.clips = t.clips.filter((c) => c !== z); if (z.linkId) for (const o of seq.tracks) for (const c of o.clips) if (c.linkId === z.linkId) c.linkId = a.linkId; }
  }
  seq.duration += n;
  for (const x of seq.markers) if (x.frame >= at) x.frame += n;
  for (const l of seq.locks) if (l.from >= at) { l.from += n; l.to += n; }
}
/** Words that came back get their subtitles back: into the cue they were taken from, or as a cue of their own. */
function captionsBack(d: Project, seq: Sequence, m: MasterInfo, r: Removal): void {
  const track = seq.tracks.find((t) => t.id === m.captionTrack), a = d.assets[m.assetId], words = (a?.transcriptId ? d.transcripts[a.transcriptId]?.words : undefined)?.filter((w) => (w.t0 + w.t1) / 2 >= r.from && (w.t0 + w.t1) / 2 < r.to);
  if (!track || !words?.length) return;
  const at = clockOf(seq, m), own = words.map((w) => ({ text: w.text, f0: at.near(w.t0), f1: Math.max(at.near(w.t0) + 1, at.near(w.t1)) })), first = own[0].f0, last = own[own.length - 1].f1;
  const host = track.clips.find((c): c is CaptionClip => c.kind === 'caption' && c.start <= first && clipEnd(c) >= last && words.length <= 3);
  if (host) {
    host.words = [...host.words, ...own.map((w) => ({ text: w.text, f0: w.f0 - host.start, f1: w.f1 - host.start }))].sort((x, y) => x.f0 - y.f0);
    host.text = host.words.map((w) => w.text).join(' ');
    return;
  }
  for (let i = 0; i < own.length; i += 10) {
    const w = own.slice(i, i + 10), start = w[0].f0, stop = Math.min(Math.max(w[w.length - 1].f1, start + 1), ...track.clips.filter((c) => c.start > start).map((c) => c.start));
    if (track.clips.some((c) => c.start <= start && clipEnd(c) > start)) continue;
    track.clips.push({ id: newId('cap'), kind: 'caption', name: '', start, duration: Math.max(1, stop - start), locked: false, enabled: true, text: w.map((x) => x.text).join(' '), speaker: words[i].speaker, words: w.map((x) => ({ text: x.text, f0: x.f0 - start, f1: x.f1 - start })) });
  }
  track.clips.sort((x, y) => x.start - y.start);
}

// ───────────────────────────── angles ─────────────────────────────

/** Seconds of one angle for a moment of the event, and back. */
export const toAngle = (a: Pick<Angle, 'offset' | 'rate'>, event: number): number => a.rate * event + a.offset;
export const toEvent = (a: Pick<Angle, 'offset' | 'rate'>, own: number): number => (own - a.offset) / a.rate;
/**
 * Where a picture of `frames` frames starts in its camera's file. The middle of the first frame of the film counts, not its
 * beginning: a camera whose frames fall between those of the film would otherwise be shown up to a whole frame late.
 */
export function pictureIn(p: Pick<Project, 'assets'>, a: Angle, event: number, frames: number, fps: Sequence['fps']): number {
  const own = toAngle(a, event), half = (0.5 * fps.den * a.rate) / fps.num, len = p.assets[a.assetId]?.video?.durationSec ?? Infinity;
  return Math.max(0, Math.min(own + half, Math.max(own, len - framesToSec(frames, fps) * a.rate)));
}
/** The part of the event an angle recorded. */
export function covers(p: Pick<Project, 'assets'>, a: Angle): [number, number] { const v = p.assets[a.assetId], len = v?.video?.durationSec ?? v?.audio?.durationSec ?? 0; return [toEvent(a, 0), toEvent(a, len)]; }

/** Shows another angle between two frames of the master. Only the picture changes: the sound decides which moment each frame shows. */
export function setAngle(d: Project, seqId: string, from: number, to: number, assetId: string): void {
  const l = editLongform(d), m = l.masters[seqId], g = m?.groupId ? l.groups[m.groupId] : undefined, seq = d.sequences[seqId], angle = g?.angles.find((a) => a.assetId === assetId);
  if (!m || !g || !seq || !angle) throw new Error('This master has no other angles.');
  const event = (f: number) => { const s = secondAt(seq, m, f), ref = g.angles.find((a) => a.assetId === m.assetId)!; return s === null ? null : toEvent(ref, s); };
  const track = seq.tracks.find((t) => t.id === m.pictureTrack);
  if (!track) return;
  // A choice that ends a few frames beside a join or beside the next shot would leave a flicker there, so it settles on it.
  const few = Math.round((0.2 * seq.fps.num) / seq.fps.den), sound = soundOf(seq, m).map((c) => c.start), edges = track.clips.flatMap((c) => [c.start, clipEnd(c)]);
  const settle = (f: number, out: 1 | -1) => sound.filter((x) => Math.abs(x - f) <= few).sort((x, y) => Math.abs(x - f) - Math.abs(y - f))[0] ?? edges.filter((x) => (x - f) * out >= 0 && Math.abs(x - f) <= few).sort((x, y) => Math.abs(x - f) - Math.abs(y - f))[0] ?? f;
  let a = Math.max(0, Math.round(from)), z = Math.min(seq.duration, Math.round(to));
  if (z - a > few * 3) { a = settle(a, -1); z = settle(z, 1); }
  if (z - a < 1) return;
  const lock = lockAt(seq, track, a, z);
  if (track.locked || lock) throw new LockedError('This part of the picture', lock?.id);
  const [c0, c1] = covers(d, angle), e0 = event(a), e1 = event(z - 1);
  if (e0 === null || e1 === null || e0 < c0 - 0.02 || e1 > c1 + 0.02) throw new Error(`“${angle.label}” was not recording during all of this.`);
  const out: Clip[] = [], fps = seq.fps;
  let base: VideoClip | null = null;
  for (const c of track.clips) {
    if (clipEnd(c) <= a || c.start >= z || c.kind !== 'video') { out.push(c); continue; }
    if (c.locked) throw new LockedError(`“${c.name || c.kind}”`);
    base ??= c;
    if (c.start < a) out.push({ ...plain(c), duration: a - c.start });
    if (clipEnd(c) > z) { const r = plain(c); r.id = newId('clip'); r.sourceIn += framesToSec(z - c.start, fps) * c.speed; r.duration = clipEnd(c) - z; r.start = z; out.push(r); }
  }
  if (!base) return;
  // Where the master skips part of the recording, the new angle skips it too.
  const joins = [a, ...soundOf(seq, m).flatMap((c) => [c.start, clipEnd(c)]).filter((f) => f > a && f < z), z].filter((f, i, all) => all.indexOf(f) === i).sort((x, y) => x - y);
  for (let i = 0; i + 1 < joins.length; i++) { const e = event(joins[i]); if (e === null) continue; const { in: _in, out: _out, crop: _crop, ...rest } = plain(base) as VideoClip; out.push({ ...rest, id: newId('clip'), linkId: undefined, start: joins[i], duration: joins[i + 1] - joins[i], assetId, sourceIn: pictureIn(d, angle, e, joins[i + 1] - joins[i], seq.fps), speed: angle.rate, angle: assetId, name: angle.label }); }
  const own = !cutByHand(seq, m), end = e1 + framesToSec(1, fps);
  track.clips = out.sort((x, y) => x.start - y.start);
  if (own) noteLaid(seq, m);
  g.overrides = [...g.overrides.flatMap((o) => (o.to <= e0 || o.from >= end ? [o] : [...(o.from < e0 - 0.05 ? [{ ...o, to: e0 }] : []), ...(o.to > end + 0.05 ? [{ ...o, id: newId('ovr'), from: end }] : [])])), { id: newId('ovr'), from: e0, to: end, assetId }].sort((x, y) => x.from - y.from);
}

// ───────────────────────────── excerpts ─────────────────────────────

export const EXCERPT_PARTS = ['trims', 'captions', 'music', 'framing'] as const;
export type ExcerptPart = (typeof EXCERPT_PARTS)[number];
export const PART_NAME: Record<ExcerptPart, string> = { trims: 'Edit points', captions: 'Subtitles', music: 'Music', framing: 'Framing' };
export const excerptsOf = (p: Project): { cut: Cut; sequence: Sequence; source: { assetId: string; t0: number; t1: number } }[] => p.cuts.flatMap((cut) => { const sequence = p.sequences[cut.sequenceId], source = sequence && sourceSpan(sequence); return sequence && source ? [{ cut, sequence, source }] : []; });
/** Which parts of an excerpt are approved, from the locks on its timeline. */
export function keptParts(seq: Sequence): ExcerptPart[] { return EXCERPT_PARTS.filter((k) => seq.locks.some((l) => l.what.includes('all') || l.what.includes(k))); }
const isBed = (c: Clip) => (c.kind === 'audio' || c.kind === 'synth') && c.bus === 'music', isShot = (c: Clip) => ['video', 'image', 'capture', 'sequence'].includes(c.kind);
/** The tracks a part of an excerpt lives on. */
const tracksOf = (seq: Sequence, k: ExcerptPart) => seq.tracks.filter((t) => (k === 'captions' ? t.kind === 'caption' : k === 'music' ? t.clips.some(isBed) : k === 'framing' ? t.clips.some(isShot) : t.clips.some(isShot) || (t.kind === 'audio' && t.clips.some((c) => c.kind === 'audio' && !isBed(c))))).map((t) => t.id);
/** Approves or frees one part of an excerpt as a whole, its openings included. Subtitles and framing sit on the edit points, so holding them holds those too. */
export function keepPart(d: Project, seqId: string, part: ExcerptPart, on: boolean): void {
  const main = d.sequences[seqId], all = main ? [main, ...(main.openings?.variants ?? []).map((v) => d.sequences[v.sequenceId]).filter((s) => !!s)] : [];
  const with_: ExcerptPart[] = on ? (part === 'captions' || part === 'framing' ? ['trims', part] : [part]) : part === 'trims' ? ['trims', 'captions', 'framing'] : [part];
  for (const seq of all) for (const k of with_) {
    const id = `lock_${k}_${seq.id}`;
    seq.locks = seq.locks.filter((l) => l.id !== id && !(!on && l.what.length === 1 && l.what[0] === k));
    const trackIds = tracksOf(seq, k);
    // Approving a cut without music means that none may be added, which a lock on every track says.
    if (on && (trackIds.length || (k === 'music' && seq === main))) seq.locks.push({ id, from: 0, to: seq.duration, trackIds, what: [k], reason: `${PART_NAME[k].toLowerCase()} approved` });
  }
}

/** What one part of a timeline consists of, without ids and names. Two timelines agree in a part when these are equal. */
function contentOf(seq: Sequence, part: ExcerptPart): unknown[] {
  const pick = (c: Clip, keys: string[]) => Object.fromEntries(keys.map((k) => [k, (c as Record<string, unknown>)[k]])), clips = seq.tracks.flatMap((t) => t.clips);
  if (part === 'captions') return seq.tracks.filter((t) => t.kind === 'caption').map((t) => [t.captionStyle, t.captionY, t.captionMaxWidth, t.clips.map((c) => ({ ...pick(c, ['start', 'duration', 'text', 'words', 'style', 'y', 'speaker']) }))]);
  if (part === 'music') return clips.filter(isBed).map((c) => pick(c, ['kind', 'start', 'duration', 'assetId', 'sourceIn', 'generator', 'params', 'seed', 'gain', 'fadeIn', 'fadeOut']));
  if (part === 'framing') return clips.filter((c) => isShot(c) && c.kind !== 'sequence').map((c) => pick(c, ['start', 'duration', 'transform', 'box', 'fit', 'crop']));
  return clips.filter((c) => (isShot(c) && c.kind !== 'sequence') || (c.kind === 'audio' && !isBed(c))).map((c) => pick(c, ['kind', 'start', 'duration', 'assetId', 'sourceIn', 'speed', 'timeMap', 'enabled']));
}
/** Compares two versions of an excerpt part by part, openings included. */
export function compareExcerpt(a: Project, b: Project, seqId: string): Record<ExcerptPart, 'same' | 'changed'> {
  const whole = (p: Project, k: ExcerptPart) => { const s = p.sequences[seqId], all = s ? [s, ...(s.openings?.variants ?? []).map((v) => p.sequences[v.sequenceId])].map((x) => x && contentOf(x, k)) : null;
    // Another opening without music is not another piece of music.
    return JSON.stringify(k === 'music' && all ? all.filter((x) => x?.length) : all); };
  return Object.fromEntries(EXCERPT_PARTS.map((k) => [k, whole(a, k) === whole(b, k) ? 'same' : 'changed'])) as Record<ExcerptPart, 'same' | 'changed'>;
}

/** True when the music is the same piece at the same level, however long the cut under it became. */
export function sameMusic(a: Sequence, b: Sequence): boolean {
  const of = (s: Sequence) => JSON.stringify(contentOf(s, 'music').map((c) => ({ ...(c as object), duration: 0 })));
  return of(a) === of(b);
}

/** Sentences of a transcript inside a stretch, for showing what is said. */
export const linesIn = (t: Transcript | undefined, t0: number, t1: number): Transcript['sentences'] => t?.sentences.filter((s) => s.t1 > t0 + 0.05 && s.t0 < t1 - 0.05) ?? [];
