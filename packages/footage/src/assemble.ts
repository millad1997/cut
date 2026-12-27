/**
 * Text-based editing: from sentences to source ranges. Hesitations, false starts and dead air come out; breaths, the pause
 * before a punchline, natural reactions and any sound the story needs stay in. Cuts land in real quiet, never inside a word.
 * Everything taken out is listed with its reason and its source times, so it can be put back.
 */
import type { Brief, Transcript, Word } from '@cut/core';
import type { Line } from './lines.ts';
import type { FootageAnalysis } from './types.ts';

export interface Removed { assetId: string; from: number; to: number; why: string; text?: string }
export interface Piece {
  assetId: string; from: number; to: number; words: Word[]; speaker?: string;
  /** Source seconds missing between the previous piece and this one; 0 when it runs on. */
  jump: number;
}
export interface TrimOptions {
  cleanup: Brief['cleanup'];
  /** A quick edit shortens pauses sooner; a calm one leaves more of them. */
  pace?: 'calm' | 'even' | 'quick';
  /** Silence kept before the first and after the last word, seconds. */
  head?: number; tail?: number;
  /** Source moments whose surrounding pause is part of the performance. */
  keepPauses?: number[];
}
/** Longest pause left alone, and how much of a longer one is kept. */
const PAUSE = { none: { over: Infinity, keep: Infinity }, light: { over: 0.75, keep: 0.42 }, tight: { over: 0.42, keep: 0.24 } } as const;
const FLAG_WHY = { filler: 'Hesitation', repeat: 'Said twice', 'false-start': 'False start' } as const;

type Sound = Pick<NonNullable<FootageAnalysis['sound']>, 'level' | 'floor'> | null | undefined;
/** The quietest instant between two times, where a cut is least likely to be heard. Prefers the side given by `lean` (0 start, 1 end). */
export function quietest(sound: Sound, a: number, b: number, lean = 0.5): number {
  if (b <= a) return (a + b) / 2;
  if (!sound?.level.length) return a + (b - a) * lean;
  let best = a + (b - a) * lean, cost = Infinity;
  for (let i = Math.ceil(a * 100); i <= Math.floor(b * 100); i++) {
    const near = Math.max(sound.level[i - 1] ?? -120, sound.level[i] ?? -120, sound.level[i + 1] ?? -120), c = Math.max(near, sound.floor) + Math.abs(i / 100 - (a + (b - a) * lean)) * 12;
    if (c < cost - 0.01) { cost = c; best = i / 100; }
  }
  return best;
}

/** Turns consecutive sentences of one recording into pieces to play one after another. */
export function trim(t: Transcript, lines: Line[], analysis: FootageAnalysis, o: TrimOptions): { pieces: Piece[]; removed: Removed[] } {
  const { words } = t, sound = analysis.sound, factor = o.pace === 'quick' ? 0.68 : o.pace === 'calm' ? 1.25 : 1, limit = { over: PAUSE[o.cleanup].over * factor, keep: PAUSE[o.cleanup].keep * factor }, removed: Removed[] = [], pieces: Piece[] = [], assetId = t.assetId;
  const kept: number[] = [];
  for (const l of lines) for (let i = l.w0; i < l.w1; i++) {
    const w = words[i], flag = w.flags?.find((f): f is keyof typeof FLAG_WHY => f in FLAG_WHY);
    // A hesitation glued to its neighbours is left in: taking it out would clip a word that matters.
    const room = (i === 0 || w.t0 - words[i - 1].t1 > 0.03 || i === l.w0) && (i === words.length - 1 || words[i + 1].t0 - w.t1 > 0.03 || i === l.w1 - 1);
    if (o.cleanup !== 'none' && flag && (room || flag !== 'filler')) removed.push({ assetId, from: w.t0, to: w.t1, why: FLAG_WHY[flag], text: w.text }); else kept.push(i);
  }
  if (!kept.length) return { pieces, removed };
  const before = words[kept[0] - 1]?.t1 ?? 0, after = words[kept[kept.length - 1] + 1]?.t0 ?? analysis.durationSec;
  let from = Math.max(before + 0.02, words[kept[0]].t0 - (o.head ?? 0.1), 0), own: Word[] = [], jump = 0;
  const close = (to: number) => { pieces.push({ assetId, from, to, words: own, speaker: own[0]?.speaker, jump }); own = []; };
  kept.forEach((i, k) => {
    const w = words[i], p = kept[k - 1], prev = p === undefined ? null : words[p];
    if (prev) {
      const gap = w.t0 - prev.t1, skipped = i - p! > 1, protect = o.keepPauses?.some((x) => x >= prev.t1 - 0.05 && x <= w.t0 + 0.05);
      // Two voices are two pieces, even when nothing is taken out between them: each is levelled and framed on its own.
      if (prev.speaker !== w.speaker && !skipped && (gap <= limit.over || protect)) { const mid = quietest(sound, prev.t1, w.t0); close(mid); jump = 0; from = mid; own.push(w); return; }
      const over = skipped ? gap > 0.12 : gap > limit.over && !protect;
      if (over) {
        const keep = skipped ? Math.min(0.34, gap) : limit.keep, room = Math.max(0.06, keep / 2);
        // The breath before a sentence belongs to it, so more of the pause is kept in front of the next word.
        const out = Math.min(quietest(sound, prev.t1 + 0.04, prev.t1 + Math.max(0.1, room * 0.9), 0.8), skipped ? words[p! + 1].t0 : w.t0 - 0.05), into = Math.max(quietest(sound, w.t0 - Math.max(0.1, room * 1.2), w.t0 - 0.03, 0.3), skipped ? words[i - 1].t1 : out + 0.02);
        if (into - out > 0.08) {
          close(out);
          if (!skipped) removed.push({ assetId, from: out, to: into, why: `A ${gap.toFixed(1)} s pause, shortened` });
          jump = into - out; from = into;
        }
      }
    }
    own.push(w);
  });
  const last = words[kept[kept.length - 1]];
  close(Math.min(after - 0.02 > last.t1 ? after - 0.02 : last.t1 + 0.02, last.t1 + (o.tail ?? 0.16), analysis.durationSec));
  // What was left out between sentences that were not chosen is part of the record too.
  lines.forEach((l, i) => { const next = lines[i + 1]; if (next && next.index > l.index + 1) removed.push({ assetId, from: l.t1, to: next.t0, why: 'Not needed for this cut' }); });
  return { pieces: joinRuns(pieces), removed: removed.sort((a, b) => a.from - b.from) };
}
/** Pieces that touch are one piece. */
function joinRuns(p: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const x of p) { const last = out.at(-1); if (last && x.from - last.to < 0.03 && last.speaker === x.speaker) { last.to = x.to; last.words.push(...x.words); } else out.push(x); }
  return out;
}
export const seconds = (p: Pick<Piece, 'from' | 'to'>[]): number => p.reduce((s, x) => s + x.to - x.from, 0);

/** Decibels to add per voice so that people sound equally close. Never more than 6 dB either way. */
export function levelVoices(t: Transcript | null, sound: Sound): Map<string, number> {
  const out = new Map<string, number>();
  if (!t || !sound?.level.length) return out;
  const loud = new Map<string, number[]>();
  for (const w of t.words) if (w.speaker) { const l = loud.get(w.speaker) ?? []; for (let i = Math.ceil(w.t0 * 100); i < w.t1 * 100; i++) if (sound.level[i] > sound.floor + 10) l.push(sound.level[i]); loud.set(w.speaker, l); }
  const typical = [...loud].map(([s, l]) => [s, l.sort((a, b) => a - b)[Math.floor(l.length * 0.7)]] as const).filter(([, v]) => v !== undefined), target = Math.max(...typical.map(([, v]) => v));
  for (const [s, v] of typical) out.set(s, Math.round(Math.min(6, (target - v) * 0.85) * 10) / 10);
  return out;
}

/** The longest quiet stretch, for laying the room's own sound under a gap. */
export function roomTone(analysis: FootageAnalysis): [number, number] | null {
  const s = analysis.sound;
  if (!s || s.floor < -100) return null;
  let best: [number, number] | null = null;
  for (let i = 0; i < s.level.length; i++) { if (s.level[i] > s.floor + 8 || s.level[i] < -100) continue; const a = i; while (i < s.level.length && s.level[i] <= s.floor + 8 && s.level[i] >= -100) i++; if (i - a > 45 && (!best || i - a > (best[1] - best[0]) * 100)) best = [(a + 8) / 100, (i - 8) / 100]; }
  return best;
}
