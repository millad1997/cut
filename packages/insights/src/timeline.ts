/** Reads a sequence the way a viewer meets it: what is on screen, what is said, what is heard and where it changes. */
import { at, flattenAudio, flattenCaptions, framesToSec, isAnimated, mapTime, sourceTimeAt, unmapTime, walk, type Clip, type Cut, type FlatAudio, type Project, type Rational, type Sequence, type TextClip, type Track } from '@cut/core';

export interface Shown { clip: Clip; from: number; to: number; /** Root frame of the clip's first frame. */ origin: number; sequenceId: string; trackId: string }
export interface Span { from: number; to: number }
export interface Spoken extends Span { text: string }
export interface Changed { frame: number; what: 'cut' | 'text' | 'action' | 'screen' | 'graphic'; label: string }
export interface Timeline {
  project: Project; seqId: string; fps: Rational; duration: number; width: number; height: number;
  pictures: Shown[]; texts: (Shown & { clip: TextClip })[]; captions: Spoken[]; audio: FlatAudio[];
  /** Words with times, from the subtitles where there are any, otherwise from transcripts of the sound in use. */
  words: Spoken[];
  changes: Changed[]; motions: Span[];
  /** `frame` is when the result can be seen; from and to are the shot it happens in. */
  payoff: (Span & { frame: number; how: string }) | null;
}

export const PICTURE_KINDS = new Set(['video', 'image', 'capture', 'scene3d']);
/** Music and room tone run underneath the edit instead of belonging to a moment in it. */
export const isBed = (c: Clip): boolean => (c.kind === 'audio' || c.kind === 'synth') && (c.bus === 'music' || (c.kind === 'synth' && (c.generator === 'bed' || c.generator === 'room')));
export const secs = (n: number): string => `${Math.round(n * 10) / 10} s`;
export const clipLabel = (p: Project, c: Clip): string => c.name || (c.kind === 'text' || c.kind === 'caption' ? `“${short(c.text)}”` : 'assetId' in c ? p.assets[c.assetId]?.name ?? 'a clip' : c.kind === 'capture' ? p.captures[c.captureId]?.name ?? 'a capture' : c.kind === 'synth' ? c.generator : c.kind);
export const short = (s: string, n = 70): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** What somebody did on a filmed page, in words. Labels already say it when there is one ("Tap Anna"). */
const eventLabel = (type: string, label?: string): string => { const l = label && short(label, 40); return type === 'change' ? `${l ?? 'something on the page'} changes` : l && l.toLowerCase().includes(type) ? l : `${type}${l ? ` on ${l}` : ''}`; };

/** Ranges in which any keyframed or scripted framing value is moving, in clip-relative frames. */
function moving(c: Clip): Span[] {
  const out: Span[] = [];
  const visit = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (isAnimated(v)) { const k = (v as { keys?: { f: number }[] }).keys; if (!k) out.push({ from: 0, to: c.duration }); else if (k.length > 1) out.push({ from: k[0].f, to: k[k.length - 1].f }); return; }
    Object.values(v).forEach(visit);
  };
  if ('transform' in c) visit(c.transform);
  if ('crop' in c) visit(c.crop);
  if (c.kind === 'capture') visit(c.view);
  if (c.kind === 'scene3d') { visit(c.camera); visit(c.planes); }
  return out;
}

export function findPayoff(p: Project, seq: Sequence, pictures: Shown[], cut?: Cut | null): Timeline['payoff'] {
  const holding = (f: number, how: string) => { const s = pictures.filter((x) => x.from <= f && x.to > f).pop(); return { frame: f, from: s?.from ?? f, to: s?.to ?? Math.min(seq.duration, f + 1), how }; };
  if (cut?.promise && cut.sequenceId === seq.id && cut.promise.paidAtFrame < seq.duration) return holding(cut.promise.paidAtFrame, 'the frame this cut marks as paying off its promise');
  const m = seq.markers.find((x) => x.kind === 'payoff');
  if (m && m.frame < seq.duration) return holding(m.frame, 'the payoff marker');
  const beat = pictures.find((x) => /payoff|proof|result/i.test(x.clip.beat ?? '') || (x.clip.evidenceId && p.evidence[x.clip.evidenceId]?.roles.some((r) => r === 'payoff' || r === 'proof')));
  return beat ? { frame: beat.from, from: beat.from, to: beat.to, how: 'the shot labelled as the result' } : null;
}

export function readTimeline(p: Project, seqId: string, cut?: Cut | null): Timeline {
  const seq = p.sequences[seqId];
  if (!seq) throw new Error('That cut’s timeline is missing from the project.');
  const pictures: Shown[] = [], texts: Timeline['texts'] = [], changes: Changed[] = [], motions: Span[] = [], hidden: (Span & { id: string })[] = [];
  walk(p, seqId, (clip, track: Track, s, offset, from, to) => {
    if (track.kind !== 'visual') return;
    if (track.hidden || hidden.some((h) => h.id === s.id && from >= h.from && to <= h.to)) { if (clip.kind === 'sequence') hidden.push({ from, to, id: clip.sequenceId }); return; }
    const origin = offset + clip.start, shown = { clip, from, to, origin, sequenceId: s.id, trackId: track.id };
    const inside = (f: number) => f >= from && f < to;
    for (const m of moving(clip)) { const a = Math.max(from, origin + m.from), b = Math.min(to, origin + m.to); if (b > a) motions.push({ from: a, to: b }); }
    if (clip.kind === 'text') { texts.push({ ...shown, clip }); changes.push({ frame: from, what: 'text', label: `the text “${short(clip.text, 40)}” appears` }, { frame: to, what: 'text', label: `the text “${short(clip.text, 40)}” leaves` }); return; }
    if (!PICTURE_KINDS.has(clip.kind)) { if (clip.kind !== 'sequence' && clip.kind !== 'adjustment') changes.push({ frame: from, what: 'graphic', label: `${clipLabel(p, clip)} appears` }); return; }
    pictures.push(shown);
    changes.push({ frame: from, what: 'cut', label: `cut to ${clipLabel(p, clip)}` });
    if (clip.kind !== 'capture') return;
    const cap = p.captures[clip.captureId];
    for (const e of cap?.events ?? []) { if (e.type === 'settle') continue; const f = unmapTime(clip.timeMap, e.t); if (f !== null && inside(origin + Math.round(f))) changes.push({ frame: origin + Math.round(f), what: 'action', label: eventLabel(e.type, e.label) }); }
    for (const st of (cap?.frames ?? []).slice(1)) { const f = unmapTime(clip.timeMap, st.t); if (f !== null && inside(origin + Math.round(f))) changes.push({ frame: origin + Math.round(f), what: 'screen', label: 'the page changes' }); }
  });
  // During a transition two shots overlap. The cut is where the new one starts, so the old one's tail does not count as its time.
  for (const x of pictures) for (const y of pictures) if (x !== y && x.trackId === y.trackId && x.sequenceId === y.sequenceId && y.from > x.from && y.from < x.to) x.to = y.from;
  const audio = flattenAudio(p, seqId);
  // Only one language is on screen; translations would repeat every line.
  const all = flattenCaptions(p, seqId), lang = all[0]?.track.lang, cues = all.filter((c) => c.track.lang === lang);
  const captions = cues.map((c) => ({ from: c.from, to: c.to, text: c.clip.text }));
  // A bracketed line describes a sound, as in “[door closes]”. Nobody says it.
  let words: Spoken[] = cues.filter((c) => c.clip.words.length || !/^\s*[[(♪].*[\])♪]\s*$/s.test(c.clip.text)).flatMap((c) => (c.clip.words.length ? c.clip.words.map((w) => ({ from: c.origin + w.f0, to: c.origin + w.f1, text: w.text })) : [{ from: c.from, to: c.to, text: c.clip.text }]));
  if (!words.length) words = audio.flatMap((a) => {
    const c = a.clip;
    if (c.kind !== 'audio' || isBed(c)) return [];
    const t = p.transcripts[p.assets[c.assetId]?.transcriptId ?? ''];
    const map = c.timeMap ?? [{ f: 0, s: c.sourceIn }, { f: c.duration, s: c.sourceIn + framesToSec(c.duration, seq.fps) * c.speed }];
    return (t?.words ?? []).flatMap((w) => { const f0 = unmapTime(map, w.t0), f1 = unmapTime(map, w.t1); return f0 === null || f1 === null || a.origin + f0 < a.from || a.origin + f1 > a.to ? [] : [{ from: Math.round(a.origin + f0), to: Math.round(a.origin + f1), text: w.text }]; });
  });
  words.sort((a, b) => a.from - b.from);
  changes.sort((a, b) => a.frame - b.frame);
  return { project: p, seqId, fps: seq.fps, duration: seq.duration, width: seq.width, height: seq.height, pictures, texts, captions, audio, words, changes, motions, payoff: findPayoff(p, seq, pictures, cut) };
}

/** Longest stretch around `frame` with no cut, text, action or camera move on the timeline. */
export function stillStretch(t: Timeline, frame: number): Span {
  if (t.motions.some((m) => m.from <= frame && m.to > frame)) return { from: frame, to: frame };
  const marks = [0, ...t.changes.map((c) => c.frame), ...t.motions.flatMap((m) => [m.from, m.to]), t.duration];
  return { from: Math.max(...marks.filter((f) => f <= frame)), to: Math.min(...marks.filter((f) => f > frame), t.duration) };
}

/** Ranges with nothing said, no effect, and no new text still being read. Music and untranscribed recordings do not count as something being said. */
export function quietRanges(t: Timeline, from: number, to: number): Span[] {
  const reading = t.texts.map((x) => ({ from: x.from, to: Math.min(x.to, x.from + Math.round((x.clip.text.length / 15) * (t.fps.num / t.fps.den))) }));
  const heard = [...t.words, ...reading, ...t.audio.filter((a) => !isBed(a.clip) && (a.clip.kind === 'synth' || (a.clip.bus === 'sfx')))].map((x) => ({ from: x.from, to: x.to })).sort((a, b) => a.from - b.from);
  const out: Span[] = [];
  let f = from;
  for (const h of heard) { if (h.to <= f) continue; if (h.from >= to) break; if (h.from > f) out.push({ from: f, to: h.from }); f = Math.max(f, h.to); }
  if (f < to) out.push({ from: f, to });
  return out;
}

export function gainAt(a: FlatAudio, frame: number, fps: Rational): number {
  return at(a.clip.gain, frame - a.origin, { fps: fps.num / fps.den, duration: a.clip.duration });
}

export interface Moment {
  frame: number; sec: number;
  /** Two seconds either side, for replaying the moment. */
  replay: Span;
  picture: { clipId: string; sequenceId: string; name: string; kind: string; beat: string | null; source: { name: string; sec: number } | null }[];
  /** What is said or subtitled at the frame, or the closest to it while people were leaving. */
  line: { text: string; word: string | null; sec: number } | null;
  /** Everything said while they were leaving. */
  lines: { text: string; sec: number }[];
  onScreenText: { clipId: string; text: string }[];
  sound: { clipId: string; name: string; bus: string; gainDb: number; sourceSec: number | null }[];
  edits: (Changed & { sec: number })[];
  /** Whether the result had been shown yet. Null when CUT does not know where the result is. */
  payoffShown: boolean | null;
}

/** Everything on the timeline at one moment, and the edits between `from` and `to`. */
export function momentAt(t: Timeline, frame: number, from = frame, to = frame): Moment {
  const f = Math.max(0, Math.min(t.duration - 1, Math.round(frame))), p = t.project, on = (x: Span) => x.from <= f && x.to > f;
  const reach = Math.round(2 * (t.fps.num / t.fps.den)), near = Math.round(0.25 * (t.fps.num / t.fps.den));
  const during = (x: Span) => x.from < Math.max(to, f + 1) + near && x.to > Math.min(from, f) - near, away = (x: Span) => Math.max(0, x.from - f, f - x.to + 1);
  const cue = t.captions.filter(during).sort((a, b) => away(a) - away(b))[0], spoken = t.words.some(during) ? t.words.filter((w) => Math.abs(w.from - f) < reach) : [];
  const src = (s: Shown) => { const c = s.clip, l = f - s.origin; return c.kind === 'video' ? { name: p.assets[c.assetId]?.name ?? c.assetId, sec: sourceTimeAt(c, l, t.fps) } : c.kind === 'capture' ? { name: p.captures[c.captureId]?.name ?? c.captureId, sec: mapTime(c.timeMap, l) } : null; };
  return {
    frame: f, sec: framesToSec(f, t.fps), replay: { from: Math.max(0, from - reach), to: Math.min(t.duration, to + reach) },
    picture: t.pictures.filter(on).reverse().map((s) => ({ clipId: s.clip.id, sequenceId: s.sequenceId, name: clipLabel(p, s.clip), kind: s.clip.kind, beat: s.clip.beat ?? null, source: src(s) })),
    line: cue ? { text: cue.text, word: t.words.find(on)?.text ?? null, sec: framesToSec(cue.from, t.fps) } : spoken.length && !t.captions.length ? { text: spoken.map((w) => w.text).join(' '), word: t.words.find(on)?.text ?? null, sec: framesToSec(spoken[0].from, t.fps) } : null,
    lines: t.captions.length ? t.captions.filter(during).map((c) => ({ text: c.text, sec: framesToSec(c.from, t.fps) })) : spoken.length ? [{ text: spoken.map((w) => w.text).join(' '), sec: framesToSec(spoken[0].from, t.fps) }] : [],
    onScreenText: t.texts.filter(on).map((x) => ({ clipId: x.clip.id, text: x.clip.text })),
    sound: t.audio.filter(on).map((a) => ({ clipId: a.clip.id, name: clipLabel(p, a.clip), bus: a.bus, gainDb: Math.round(gainAt(a, f, t.fps) * 10) / 10, sourceSec: a.clip.kind === 'audio' ? sourceTimeAt(a.clip, f - a.origin, t.fps) : null })),
    edits: t.changes.filter((c) => c.frame >= from - near && c.frame <= to + near && c.frame > 0).map((c) => ({ ...c, sec: framesToSec(c.frame, t.fps) })),
    payoffShown: t.payoff ? t.payoff.frame <= f : null,
  };
}
