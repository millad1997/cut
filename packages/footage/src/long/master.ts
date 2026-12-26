/**
 * The whole recording as one timeline: picture, its own sound, subtitles, chapters. Cleaning it up is a list of single
 * removals, each with its reason and its source seconds, so any of them can be put back without touching the others.
 */
import {
  captionClips, CUE_PRESETS, framesToSec, makeSequence, makeTrack, newId, secToFrames,
  type Asset, type AudioClip, type Brief, type CaptionClip, type Project, type Rational, type Sequence, type TextStyle, type Transcript, type VideoClip, type Word,
} from '@cut/core';
import { trim } from '../assemble.ts';
import { clock, type Reel } from '../material.ts';
import type { Story } from '../stories.ts';
import { masterCut, syncFlags, takeOut, editLongform, putAllBack, type Chapter, type MasterInfo, type Removal, type RemovalKind } from './model.ts';

const RATES: Rational[] = [{ num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 }, { num: 30, den: 1 }];
/** The recording's own rate, or half of it for 50 and 60 pictures a second. A variable rate gets the nearest usual one. */
export function rateOf(a: Pick<Asset, 'video'>): Rational { const f = a.video?.fps ?? 30, want = f > 40 ? f / 2 : f; return RATES.reduce((x, y) => (Math.abs(y.num / y.den - want) < Math.abs(x.num / x.den - want) ? y : x)); }
/** Full HD in the recording's own shape. */
export function sizeOf(a: Pick<Asset, 'video'>): { width: number; height: number } {
  const w = a.video?.width ?? 1920, h = a.video?.height ?? 1080, k = 1080 / Math.min(w, h), even = (n: number) => Math.round(n / 2) * 2, long = (Math.max(w, h) * k);
  return long > 2600 ? { width: even((w / Math.max(w, h)) * 1920), height: even((h / Math.max(w, h)) * 1920) } : { width: even(w * k), height: even(h * k) };
}
export const SUBTITLE: TextStyle = { family: 'Noto Sans', weight: 600, italic: false, size: 44, lineHeight: 1.26, tracking: -0.004, color: '#FFFFFF', align: 'center', uppercase: false, box: { color: '#0C0D0DCC', padX: 16, padY: 4, radius: 4, mode: 'line' }, highlight: { mode: 'none' } };
export const subtitleStyle = (w: number, h: number): TextStyle => { const k = Math.min(w, h) / 1080; return { ...SUBTITLE, size: Math.round(SUBTITLE.size * k), box: { ...SUBTITLE.box!, padX: Math.round(16 * k), padY: Math.round(4 * k) } }; };
export const subtitleTrack = (seq: { width: number; height: number }, clips: CaptionClip[], lang: string, name = 'Subtitles') => makeTrack('caption', name, clips, { lang, captionStyle: subtitleStyle(seq.width, seq.height), captionY: Math.round(seq.height * (seq.width > seq.height ? 0.885 : 0.76)), captionMaxWidth: Math.round(seq.width * (seq.width > seq.height ? 0.54 : 0.86)) });

/** Subtitles for spoken words, two short lines at a time, tinted per voice so that people can be told apart without the picture. */
export function subtitlesFor(words: Word[], fps: Rational, t: Transcript | null): CaptionClip[] {
  const said = words.filter((w) => w.text.trim()), voices = new Set(said.map((w) => w.speaker));
  const clips = captionClips(said.map(({ t0, t1, text, speaker }) => ({ t0, t1, text, speaker })), fps, { ...CUE_PRESETS.subtitle, maxChars: 72, maxWords: 15, minSec: 1.1 });
  const main = t && voices.size > 1 ? Object.keys(t.speakers)[0] : undefined;
  return clips.map((c) => ({ ...c, ...(main && c.speaker !== main && t!.speakers[c.speaker ?? '']?.color && { style: { color: t!.speakers[c.speaker!].color! } }) }));
}

export interface MasterPlan { sequence: Sequence; info: MasterInfo }
export function planMaster(a: Asset, t: Transcript | null, chapters: Chapter[]): MasterPlan {
  if (!a.video && !a.audio) throw new Error('This file has neither picture nor sound to open.');
  const fps = rateOf(a), size = sizeOf(a), seconds = Math.max(a.video?.durationSec ?? 0, a.video ? 0 : a.audio?.durationSec ?? 0), duration = Math.max(1, Math.floor((seconds * fps.num) / fps.den + 1e-6)), linkId = newId('link');
  const base = { start: 0, duration, locked: false, enabled: true, name: a.name, linkId, assetId: a.id, sourceIn: 0, speed: 1 };
  const picture: VideoClip | null = a.video ? { ...base, id: newId('clip'), kind: 'video', box: [size.width, size.height], fit: 'cover', transform: { x: size.width / 2, y: size.height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] } : null;
  const sound: AudioClip | null = a.audio ? { ...base, duration: Math.min(duration, Math.max(1, Math.floor((a.audio.durationSec * fps.num) / fps.den + 1e-6))), id: newId('clip'), kind: 'audio', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [], clean: false, channel: 'both' } : null;
  const pics = makeTrack('visual', 'Picture', picture ? [picture] : []), snd = makeTrack('audio', 'Sound', sound ? [sound] : []), caps = subtitleTrack(size, t ? subtitlesFor(t.words.filter((w) => w.t0 < seconds), fps, t) : [], t?.lang ?? 'en');
  const sequence = makeSequence({ name: `${a.name}, full length`, ...size, fps, duration, role: 'master', tracks: [pics, caps, snd] });
  return { sequence, info: { assetId: a.id, pictureTrack: pics.id, soundTrack: snd.id, captionTrack: caps.id, level: 'none', removals: [], chapters } };
}
/** Adds a planned master to the project, with its entry in the list of films. */
export function insertMaster(d: Project, plan: MasterPlan, what: { shots: string; sound: string }): string {
  d.sequences[plan.sequence.id] = plan.sequence;
  editLongform(d).masters[plan.sequence.id] = plan.info;
  if (!d.cuts.some((c) => c.sequenceId === plan.sequence.id)) d.cuts.push(masterCut(plan.sequence, plan.sequence.name, what));
  syncFlags(d);
  return plan.sequence.id;
}

// ───────────────────────────── cleaning up ─────────────────────────────

const KIND: [RegExp, RemovalKind][] = [[/^Hesitation/, 'hesitation'], [/^Said twice/, 'repeat'], [/^False start/, 'false-start'], [/pause, shortened$/, 'pause'], [/^A restart|^Said again/, 'restart'], [/^An earlier take/, 'take'], [/asked to leave/, 'asked']];
const kindOf = (why: string): RemovalKind => KIND.find(([re]) => re.test(why))?.[1] ?? 'pause';
/** Pauses that are part of the telling: before the line a story comes to, after a question that was hard to answer, and around laughter. */
export function heldPauses(r: Reel, stories: Story[]): { t: number; why: string }[] {
  const out: { t: number; why: string }[] = [], at = (id: string) => r.lines.findIndex((l) => l.id === id);
  for (const s of stories) {
    if (s.assetIds[0] !== r.asset.id || s.weak) continue;
    const paid = s.beats.find((b) => b.evidenceId === s.payoffId), last = s.beats.at(-1);
    for (const b of [paid, last]) { const l = b?.lines.at(-1), i = l ? at(l.id) : -1; if (l && i > 0 && l.gap >= 0.5 && l.gap <= 2.6) out.push({ t: l.t0 - 0.05, why: 'before the line this story comes to' }); }
  }
  for (const e of r.analysis.sound?.events ?? []) if (['laughter', 'applause', 'cheering', 'gasp'].includes(e.label)) out.push({ t: (e.t0 + e.t1) / 2, why: `because of the ${e.label}` });
  return out;
}

/** What a light or a tight cleanup would take out of a recording. Breaths, the pause before a punchline, laughter and anything that is not talk stay in. */
export function planCleanup(r: Reel, level: 'light' | 'tight', stories: Story[] = []): Removal[] {
  if (!r.transcript) return [];
  const held = heldPauses(r, stories), sound = r.analysis.sound, words = r.transcript.words, kept = r.lines.filter((l) => !l.off), out: Omit<Removal, 'id' | 'out'>[] = [];
  const busy = (a: number, z: number) => (sound?.passages ?? []).some((p) => p.t0 < z && p.t1 > a) || r.analysis.actions.some((x) => x.t0 < z && x.t1 > a) || (sound?.events ?? []).some((e) => ['laughter', 'applause', 'cheering', 'gasp', 'click', 'impact'].includes(e.label) && e.t0 < z && e.t1 > a);
  const { removed } = trim(r.transcript, kept, r.analysis, { cleanup: level satisfies Brief['cleanup'], pace: level === 'tight' ? 'even' : 'calm', keepPauses: held.map((h) => h.t) });
  for (const x of removed) { const kind = kindOf(x.why); if (x.why === 'Not needed for this cut' || x.to - x.from < 0.08 || (kind === 'pause' && (busy(x.from, x.to) || x.to - x.from < 0.16))) continue; out.push({ from: x.from, to: x.to, kind, why: x.why, ...(x.text && { text: x.text }) }); }
  // Restarts, earlier takes, and what somebody asked to leave out go as whole sentences, with the quiet in front of them.
  for (let i = 0; i < r.lines.length; i++) {
    const l = r.lines[i];
    if (!l.off || l.off.kind === 'excluded' || l.off.kind === 'filler') continue;
    let j = i; while (r.lines[j + 1]?.off && r.lines[j + 1].off!.kind === l.off.kind) j++;
    const last = r.lines[j], before = words[l.w0 - 1]?.t1 ?? 0, after = words[last.w1]?.t0 ?? r.analysis.durationSec;
    out.push({ from: Math.max(before + Math.min(0.25, (l.t0 - before) / 2), l.t0 - 0.4), to: Math.min(after - Math.min(0.18, (after - last.t1) / 2), last.t1 + 0.5), kind: kindOf(l.off.why), why: l.off.why, text: r.lines.slice(i, j + 1).map((x) => x.text).join(' ') });
    i = j;
  }
  const list = out.sort((a, b) => a.from - b.from), merged: typeof out = [];
  for (const x of list) { const p = merged.at(-1); if (p && x.from < p.to + 0.04) { if (x.to > p.to) p.to = x.to; if (p.kind === 'pause' && x.kind !== 'pause') Object.assign(p, { kind: x.kind, why: x.why, text: x.text }); else if (x.text && p.text !== x.text && x.kind === p.kind) p.text = [p.text, x.text].filter(Boolean).join(' '); } else merged.push({ ...x }); }
  return merged.map((x, i) => ({ id: `cut${i + 1}`, ...x, from: r3(x.from), to: r3(x.to), out: false }));
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface CleanupResult { removed: number; seconds: number; kept: { removal: Removal; why: string }[] }
/** Brings the master to a level. What a person put back at the same place stays in; going back to "none" puts everything back. */
export function applyCleanup(d: Project, seqId: string, level: MasterInfo['level'], plan: Removal[]): CleanupResult {
  const m = editLongform(d).masters[seqId], seq = d.sequences[seqId];
  if (!m || !seq) throw new Error('That master is no longer in the project.');
  // What somebody put back stays in. When everything is back in, choosing a level starts afresh.
  const refused = !m.removals.some((r) => r.out) ? [] : m.removals.filter((r) => !r.out && m.level !== 'none').map((r) => [r.from, r.to]);
  putAllBack(d, seqId, m.removals.filter((r) => r.out).map((r) => r.id));
  m.level = level;
  m.removals = level === 'none' ? [] : plan.map((r) => ({ ...r }));
  if (level === 'none') { syncFlags(d); return { removed: 0, seconds: 0, kept: [] }; }
  const own = (r: Removal) => refused.some(([a, z]) => Math.min(z, r.to) - Math.max(a, r.from) > 0.6 * Math.min(z - a, r.to - r.from));
  const list = m.removals.filter((r) => !own(r)), missed = takeOut(d, seqId, list), kept = missed.map((removal) => ({ removal, why: `The master was changed by hand at ${clock(removal.from)}.` }));
  return { removed: list.length - missed.length, seconds: m.removals.filter((r) => r.out).reduce((n, r) => n + r.to - r.from, 0), kept };
}
export const removedSeconds = (m: MasterInfo): number => m.removals.reduce((n, r) => n + (r.out ? r.to - r.from : 0), 0);
export { framesToSec, secToFrames };
