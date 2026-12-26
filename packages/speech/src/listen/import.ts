/** Transcripts from elsewhere: subtitles, plain text and the JSON written by common transcription tools. */
import type { Transcript, Word } from '@cut/core';
import { newId, parseSubtitles } from '@cut/core';
import { throwIfAborted } from '../errors.ts';
import { withWav } from '../engine/wav-file.ts';
import { alignText, fill } from './align.ts';
import { guessLanguage } from './language.ts';
import { recogniseSpeech } from './transcribe.ts';
import { flagWords, round3, settle, toSentences } from './words.ts';

export type TranscriptFormat = 'srt' | 'vtt' | 'txt' | 'json';
export interface ImportedTranscript { transcript: Transcript; problems: string[] }
interface Line { text: string; speaker?: string; t0?: number; t1?: number; words?: Word[] }

/**
 * Reads a transcript. Word times inside a subtitle cue are spread over the cue by word length; text without any times is
 * spread over the whole recording and every word marked uncertain. `alignTranscript` replaces both with measured times.
 */
export function importTranscript(src: string, format: TranscriptFormat, assetId: string, durationSec: number): ImportedTranscript {
  const problems: string[] = [];
  let lines: Line[], lang = 'und', timed = true;
  if (format === 'json') ({ lines, lang } = readJson(src));
  else if (format === 'txt') {
    lines = readText(src, durationSec);
    timed = lines.some((l) => l.t0 !== undefined);
    if (timed) placeUntimed(lines, durationSec);
    else problems.push('This text has no times, so every word was placed by estimate. Matching it to the recording gives real times.');
  } else {
    const r = parseSubtitles(src);
    problems.push(...r.problems);
    lines = r.cues;
  }
  const names = new Map<string, string>();
  let words: Word[] = [];
  for (const l of lines) {
    const speaker = l.speaker ? names.get(l.speaker) ?? names.set(l.speaker, `s${names.size + 1}`).get(l.speaker) : undefined;
    // Some tools put two words in one entry; times are kept per word.
    const own = l.words?.flatMap((w) => (/\s/.test(w.text) ? spread(w.text, w.t0, w.t1).map((x) => ({ ...w, ...x })) : [w])) ?? (timed ? spread(l.text, l.t0!, l.t1!) : l.text.split(/\s+/).filter(Boolean).map((text) => ({ text, t0: 0, t1: 0 })));
    words.push(...own.map((w) => (speaker ? { ...w, speaker } : w)));
  }
  if (!words.length) problems.push('No words were found in this file.');
  if (!timed) words = spread(words.map((w) => w.text).join(' '), 0, durationSec).map((w, i) => ({ ...words[i], t0: w.t0, t1: w.t1, flags: ['uncertain'] }));
  const late = words.findIndex((w) => w.t0 >= durationSec);
  if (late >= 0) {
    problems.push(`This transcript runs past the end of the recording (${clock(durationSec)}). Words left out: ${words.length - late}. It may belong to a different version.`);
    words = words.slice(0, late);
  }
  words = settle(words.map((w) => ({ ...w, t1: Math.min(w.t1, durationSec) }))).map((w) => ({ ...w, t0: round3(w.t0), t1: round3(w.t1) }));
  if (lang === 'und') lang = guessLanguage(words.map((w) => w.text));
  return { transcript: build(assetId, lang, `imported ${format.toUpperCase()}`, words, Object.fromEntries([...names].map(([label, id]) => [id, { label }]))), problems };
}

const build = (assetId: string, lang: string, engine: string, words: Word[], speakers: Transcript['speakers']): Transcript => {
  const flagged = flagWords(words);
  return { id: newId('tr'), assetId, lang, engine, words: flagged, sentences: toSentences(flagged), speakers, imported: true };
};
const spread = (text: string, t0: number, t1: number): Word[] => { const w = text.split(/\s+/).filter(Boolean); return fill(w, w.map(() => null), t0, t1); };

const STAMP = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`, NAME = String.raw`([\p{Lu}][\p{L}\p{M}.'’-]*(?: [\p{Lu}\d][\p{L}\p{M}\d.'’-]*){0,3})`;
const seconds = (m: RegExpExecArray, at: number): number => Number(m[at] ?? 0) * 3600 + Number(m[at + 1]) * 60 + Number(m[at + 2]) + (m[at + 3] ? Number(`0.${m[at + 3]}`) : 0);
const LEADING = new RegExp(String.raw`^([\[(]?)${STAMP}[\])]?(?:\s*[-–—:])?(?:\s+|$)`), LABEL = new RegExp(`^${NAME}:(?:\\s+|$)`, 'u'), HEADING = new RegExp(String.raw`^${NAME}\s+[\[(]?${STAMP}[\])]?$`, 'u');

/** Paragraphs, optionally with times in front (“[00:01:02]”), names in front (“Ana:”), or both above them (“Ana  0:12”). */
function readText(src: string, durationSec: number): Line[] {
  const rows = src.replace(/^\uFEFF/, '').split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean), out: Line[] = [];
  // A single bare “3:30 …” is part of what was said, not a time code.
  const codes = rows.filter((r) => LEADING.test(r)).length;
  let speaker: string | undefined, t0: number | undefined;
  for (const row of rows) {
    const heading = HEADING.exec(row);
    if (heading) { speaker = heading[1]; t0 = seconds(heading, 2); continue; }
    let text = row;
    const code = () => { const m = LEADING.exec(text); if (m && (m[1] || codes > 1) && seconds(m, 2) <= durationSec + 1) { t0 = seconds(m, 2); text = text.slice(m[0].length); } };
    code();
    const name = LABEL.exec(text);
    if (name) { speaker = name[1]; text = text.slice(name[0].length); code(); }
    if (text) { out.push({ text, speaker, t0 }); t0 = undefined; }
  }
  return out;
}

/** Paragraph starts are known for some lines; each line then runs to the next known start, at no more than an unhurried reading pace. */
function placeUntimed(lines: Line[], durationSec: number): void {
  if (lines[0].t0 === undefined) lines[0].t0 = 0;
  for (let i = 0; i < lines.length; i++) {
    let j = i + 1;
    while (j < lines.length && lines[j].t0 === undefined) j++;
    const end = lines[j]?.t0 ?? durationSec, group = lines.slice(i, j), chars = group.reduce((n, l) => n + l.text.length, 0);
    const span = Math.min(Math.max(0.2, end - group[0].t0!), Math.max(1, chars / 11));
    let t = group[0].t0!;
    for (const l of group) { l.t0 = t; t += (span * l.text.length) / chars; l.t1 = t; }
    i = j - 1;
  }
}

/** CUT’s own transcripts, Whisper (`segments`, with or without `words`) and whisper.cpp (`transcription`). */
function readJson(src: string): { lines: Line[]; lang: string } {
  let j: any;
  try { j = JSON.parse(src); } catch { throw new Error('This file is not valid JSON.'); }
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const word = (w: any): Word | null => {
    const text = str(w?.text ?? w?.word ?? w?.punctuated_word), t0 = num(w?.t0 ?? w?.start), t1 = num(w?.t1 ?? w?.end), conf = num(w?.conf ?? w?.probability ?? w?.confidence ?? w?.score);
    return text && t0 !== undefined ? { text, t0, t1: Math.max(t0, t1 ?? t0), ...(conf !== undefined && conf <= 1 ? { conf } : {}) } : null;
  };
  const lang = str(j?.lang ?? j?.language ?? j?.result?.language).slice(0, 2).toLowerCase() || 'und';
  const labels = j?.speakers && typeof j.speakers === 'object' ? j.speakers : {};
  const who = (x: any): string | undefined => { const id = str(x?.speaker) || (typeof x?.speaker === 'number' ? `Speaker ${x.speaker + 1}` : ''); return str(labels[id]?.label) || id || undefined; };
  const list: any[] = Array.isArray(j?.segments) ? j.segments : Array.isArray(j?.transcription) ? j.transcription : [];
  const lines = list.flatMap((s): Line[] => {
    const words = Array.isArray(s?.words) ? s.words.map(word).filter((w: Word | null): w is Word => !!w) : [];
    const t0 = num(s?.start) ?? (num(s?.offsets?.from) ?? NaN) / 1000, t1 = num(s?.end) ?? (num(s?.offsets?.to) ?? NaN) / 1000, text = str(s?.text);
    if (words.length) return [{ text, speaker: who(s), words }];
    return text && !Number.isNaN(t0) ? [{ text, speaker: who(s), t0, t1: Math.max(t0 + 0.1, Number.isNaN(t1) ? t0 + text.length / 14 : t1) }] : [];
  });
  if (!lines.length && Array.isArray(j?.words)) for (const w of j.words) { const x = word(w); if (x) lines.push({ text: x.text, speaker: who(w), words: [x] }); }
  if (!lines.length) throw new Error('This JSON does not contain a transcript CUT recognises. Whisper, whisper.cpp and CUT’s own files work; SRT and VTT always do.');
  return { lines, lang };
}
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Times an imported transcript from the recording itself. The wording stays exactly as imported. */
export async function alignTranscript(wav: string, t: Transcript, o: { signal?: AbortSignal; onProgress?(done: number): void } = {}): Promise<{ transcript: Transcript; matched: number; problems: string[] }> {
  throwIfAborted(o.signal);
  const { words: heard } = await recogniseSpeech(wav, { lang: t.lang === 'und' ? undefined : t.lang, signal: o.signal, onProgress: (p) => o.onProgress?.(p.progress ?? 0) });
  const a = alignText(t.words.map((w) => w.text).join(' '), heard, 0, withWav(wav, (w) => w.seconds));
  const lost = new Set(a.unheard), matched = t.words.length ? 1 - lost.size / t.words.length : 0;
  if (matched < 0.4) return { transcript: t, matched, problems: [`Only ${Math.round(matched * 100)}% of this text was heard in the recording, so its times were left alone. Check that it belongs to this file.`] };
  const words = flagWords(settle(t.words.map((w, i) => {
    const flags = (w.flags ?? []).filter((f) => f !== 'uncertain'), { flags: _, ...rest } = w;
    return { ...rest, t0: round3(a.words[i].t0), t1: round3(a.words[i].t1), ...(lost.has(i) ? { flags: [...flags, 'uncertain' as const] } : flags.length ? { flags } : {}) };
  })));
  return { transcript: { ...t, words, sentences: toSentences(words) }, matched, problems: lost.size ? [`Words not heard clearly: ${lost.size} of ${t.words.length}. Their times are estimates and they are marked uncertain.`] : [] };
}
