import type { CaptionClip, Project, Rational, Transcript, Word } from './schema.ts';
import { flattenCaptions } from './flatten.ts';
import { newId } from './ids.ts';
import { framesToSec, secToFrames } from './time.ts';

export interface TimedWord { t0: number; t1: number; text: string; speaker?: string }
export interface CueOptions { maxChars: number; maxWords: number; maxSec: number; minSec: number; gapSec: number }
export const CUE_PRESETS: Record<'punchy' | 'standard' | 'subtitle', CueOptions> = {
  punchy: { maxChars: 18, maxWords: 3, maxSec: 1.4, minSec: 0.3, gapSec: 0.45 },
  standard: { maxChars: 34, maxWords: 7, maxSec: 2.8, minSec: 0.6, gapSec: 0.6 },
  subtitle: { maxChars: 76, maxWords: 16, maxSec: 6, minSec: 1, gapSec: 0.8 },
};

/** Groups words into cues at pauses, speaker changes and sentence ends, so a cue never straddles two thoughts. */
export function wordsToCues(words: TimedWord[], o: CueOptions): TimedWord[][] {
  const cues: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  const flush = () => { if (cur.length) cues.push(cur); cur = []; };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const chars = cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
      const ended = /[.!?…]["'”’)]?$/.test(prev.text);
      const comma = /[,;:]$/.test(prev.text) && chars > o.maxChars * 0.6;
      if (ended || comma || w.t0 - prev.t1 > o.gapSec || w.speaker !== prev.speaker || chars > o.maxChars || cur.length >= o.maxWords || w.t1 - cur[0].t0 > o.maxSec) flush();
    }
    cur.push(w);
  }
  flush();
  return cues;
}

/** Caption clips from words whose times are already in sequence seconds. Cues never overlap. */
export function captionClips(words: TimedWord[], fps: Rational, o: CueOptions = CUE_PRESETS.standard, id: (p: string) => string = newId): CaptionClip[] {
  const cues = wordsToCues(words, o);
  return cues.map((c, i) => {
    const start = secToFrames(c[0].t0, fps);
    const nextStart = i + 1 < cues.length ? secToFrames(cues[i + 1][0].t0, fps) : Infinity;
    const natural = Math.max(secToFrames(c[c.length - 1].t1, fps), start + secToFrames(o.minSec, fps));
    // Bridge short gaps so captions do not flicker between phrases.
    const end = Math.max(start + 1, nextStart - natural < secToFrames(0.25, fps) ? nextStart : Math.min(natural, nextStart));
    return {
      id: id('cap'), kind: 'caption', name: '', start, duration: end - start, locked: false, enabled: true, text: c.map((w) => w.text).join(' '), speaker: c[0].speaker,
      words: c.map((w) => ({ text: w.text, f0: secToFrames(w.t0, fps) - start, f1: Math.max(secToFrames(w.t0, fps) - start + 1, secToFrames(w.t1, fps) - start) })),
    };
  });
}

export const wordsIn = (t: Transcript, t0: number, t1: number): Word[] => t.words.filter((w) => (w.t0 + w.t1) / 2 >= t0 && (w.t0 + w.t1) / 2 < t1);

const p2 = (n: number, w = 2) => String(n).padStart(w, '0');
function stamp(sec: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  return `${p2(Math.floor(ms / 3_600_000))}:${p2(Math.floor(ms / 60_000) % 60)}:${p2(Math.floor(ms / 1000) % 60)}${sep}${p2(ms % 1000, 3)}`;
}
export interface Cue { t0: number; t1: number; text: string; speaker?: string }
export function sequenceCues(p: Project, seqId: string, lang?: string): Cue[] {
  const fps = p.sequences[seqId].fps;
  return flattenCaptions(p, seqId, lang).map((c) => ({ t0: framesToSec(c.from, fps), t1: framesToSec(c.to, fps), text: c.clip.text, speaker: c.clip.speaker }));
}
export const toSRT = (cues: Cue[]): string => cues.map((c, i) => `${i + 1}\n${stamp(c.t0, ',')} --> ${stamp(c.t1, ',')}\n${c.text}\n`).join('\n');
export const toVTT = (cues: Cue[]): string => `WEBVTT\n\n${cues.map((c) => `${stamp(c.t0, '.')} --> ${stamp(c.t1, '.')}\n${c.speaker ? `<v ${c.speaker.replace(/[<>&]/g, '')}>` : ''}${c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}\n`).join('\n')}`;

/** Reads SRT or VTT. Bad timings are repaired where the intent is clear and reported either way. */
export function parseSubtitles(src: string): { cues: Cue[]; problems: string[] } {
  const cues: Cue[] = [], problems: string[] = [];
  const time = (s: string) => { const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/.exec(s); return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000 : NaN; };
  for (const block of src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const t0 = time(a), t1 = time(b);
    let text = lines.slice(i + 1).join(' ').trim();
    const speaker = /^<v(?:\.[^ >]*)? ([^>]+)>/.exec(text)?.[1];
    text = text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    if (Number.isNaN(t0) || Number.isNaN(t1)) { problems.push(`Skipped a cue with an unreadable time: “${lines[i].trim()}”`); continue; }
    if (text) cues.push({ t0, t1, text, speaker });
  }
  const sorted = [...cues].sort((x, y) => x.t0 - y.t0);
  if (sorted.some((c, i) => c !== cues[i])) problems.push('Cues were out of order and have been sorted.');
  sorted.forEach((c, i) => {
    const next = sorted[i + 1];
    if (c.t1 <= c.t0) { const t1 = Math.min(next?.t0 ?? Infinity, c.t0 + Math.max(0.7, c.text.length / 17)); problems.push(`Cue ${i + 1} ended before it began; its end was moved to ${t1.toFixed(2)}s.`); c.t1 = t1; }
    if (next && c.t1 > next.t0) { problems.push(`Cue ${i + 1} overlapped the next one and was shortened.`); c.t1 = Math.max(c.t0 + 0.05, next.t0); }
  });
  return { cues: sorted, problems };
}
