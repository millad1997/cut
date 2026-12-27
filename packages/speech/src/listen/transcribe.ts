import type { Transcript, Word } from '@cut/core';
import { newId, type Progress } from '@cut/core';
import { throwIfAborted, SpeechError } from '../errors.ts';
import { listener } from '../engine/listen.ts';
import type { AsrReply } from '../engine/protocol.ts';
import { withWav } from '../engine/wav-file.ts';
import { modelStatus, requireModel } from '../models/install.ts';
import { modelSpec, SPEECH_LANGUAGES } from '../models/registry.ts';
import { guessLanguage } from './language.ts';
import { piece, type Pieces } from './pieces.ts';
import { assignSpeakers, findTurns, speakerLabels } from './speakers.ts';
import { flagWords, round3, snapToSound, toSentences, tokensToWords } from './words.ts';

export type Span = [number, number];
export interface TranscribeOptions {
  assetId: string;
  /** Two-letter code. Leave it out and CUT works it out from the words. */
  lang?: string;
  /** Default true. Without the speaker models the transcript has no speaker labels. */
  diarize?: boolean;
  /** Where speech is, when `detectSpeech` has run already. */
  speech?: Span[];
  /** Keeps finished pieces, so that a second call goes on where the first one stopped. */
  pieces?: Pieces;
  /** Tells speakers apart in a second process while the first one writes down the words. Needs about 1 GB more memory. */
  beside?: boolean;
  signal?: AbortSignal; onProgress?: Progress;
}

const VAD_BLOCK = 300;
/** Speech regions in seconds, with short pauses (under about 0.2 s) treated as part of the speech. */
export async function detectSpeech(wav: string, o: { pieces?: Pieces; signal?: AbortSignal; onProgress?(done: number): void } = {}): Promise<Span[]> {
  requireModel('vad-silero');
  const seconds = withWav(wav, (w) => w.seconds), out: Span[] = [];
  for (let from = 0; from < seconds; from += VAD_BLOCK) {
    // Each block starts two seconds early, so a word that crosses the join is heard whole.
    const start = Math.max(0, from - 2);
    for (const [a, b] of await piece(o.pieces, `speech:${from}`, () => listener().call<Span[]>('speech', { wav, from: start, to: Math.min(seconds, from + VAD_BLOCK) }, o.signal))) {
      const last = out.at(-1), t0 = round3(start + a), t1 = round3(Math.min(seconds, start + b));
      if (t1 <= from && from) continue;
      if (last && t0 - last[1] < 0.18) last[1] = Math.max(last[1], t1); else out.push([t0, t1]);
    }
    o.onProgress?.(Math.min(1, (from + VAD_BLOCK) / seconds));
  }
  return out;
}

const PAD = 0.25, MIN = 8, MAX = 20;
export interface Chunk { from: number; to: number; /** Where the next chunk may start. */ next: number; /** No pause was available, so the end falls inside speech. */ forced: boolean }
/** The next stretch to recognise: up to 20 s, ending at the longest available pause. Null when nothing is left to hear. */
export function nextChunk(pos: number, speech: Span[]): Chunk | null {
  let i = speech.findIndex(([, b]) => b > pos + 0.05);
  if (i < 0) return null;
  const from = Math.max(pos, speech[i][0] - PAD);
  let best: Chunk | null = null, widest = 0;
  for (; i < speech.length && speech[i][1] <= from + MAX; i++) {
    const end = speech[i][1], start = speech[i + 1]?.[0] ?? Infinity, gap = start - end;
    const chunk = { from, to: end + Math.min(PAD, gap / 2), next: Math.max(end + gap / 2, start - PAD), forced: false };
    if (gap === Infinity || gap > 1.5) return { ...chunk, next: gap === Infinity ? end + PAD : chunk.next };
    // Early pauses are only a fallback; from 8 s on, the longest one wins.
    if (!best || end - from < MIN || gap >= widest || best.to - from < MIN) { best = chunk; widest = gap; }
  }
  return best ?? { from, to: from + MAX, next: from + MAX, forced: true };
}

/** After a forced split: the widest gap between words in the last seconds. Nothing is ever cut inside a word. */
export function splitAtWordGap(words: Word[], end: number): { keep: Word[]; next: number } {
  let at = -1, best = -1;
  for (let i = 1; i < words.length; i++) {
    if (words[i - 1].t1 < end - 7) continue;
    const gap = words[i].t0 - words[i - 1].t1 + (/[,.!?]$/.test(words[i - 1].text) ? 0.1 : 0);
    if (gap >= best) { best = gap; at = i; }
  }
  // Without a choice, drop the final word: it may be incomplete.
  if (at < 0) at = words.length - 1;
  if (at <= 0) return { keep: words, next: end };
  return { keep: words.slice(0, at), next: (words[at - 1].t1 + words[at].t0) / 2 };
}

/** Uses the English-only model for English when it is installed, because it makes fewer mistakes. */
export function pickRecogniser(lang?: string): string {
  const code = lang?.slice(0, 2).toLowerCase(), has = (id: string) => modelStatus(id).state === 'ready';
  if (code && code !== 'un' && !SPEECH_LANGUAGES.includes(code)) {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
    throw new SpeechError(`CUT cannot transcribe ${name} on this computer.`, { hint: 'Import a subtitle file (SRT or VTT) for this recording instead. Every other part of CUT works with it.' });
  }
  const order = code === 'en' ? ['asr-parakeet-v2', 'asr-parakeet-v3', 'asr-parakeet-110m'] : code && code !== 'un' ? ['asr-parakeet-v3'] : ['asr-parakeet-v3', 'asr-parakeet-v2', 'asr-parakeet-110m'];
  const id = order.find(has);
  if (!id) requireModel('asr-parakeet-v3');
  return id!;
}

/** Every word that was heard, without speakers or flags. */
export async function recogniseSpeech(wav: string, o: Pick<TranscribeOptions, 'lang' | 'speech' | 'pieces' | 'signal' | 'onProgress'> = {}): Promise<{ words: Word[]; lang: string; model: string; seconds: number }> {
  const { signal } = o, say: Progress = o.onProgress ?? (() => {});
  throwIfAborted(signal);
  let model = pickRecogniser(o.lang), lang = o.lang?.slice(0, 2).toLowerCase();
  const seconds = withWav(wav, (w) => w.seconds);
  const speech = o.speech ?? await detectSpeech(wav, { pieces: o.pieces, signal, onProgress: (p) => say({ stage: 'speech', label: 'Finding speech', progress: p }) });
  const hear = (c: Chunk) => piece(o.pieces, `words:${model}:${round3(c.from)}:${round3(c.to)}`, () => recogniseChunk(wav, c, model, signal));
  const words = await recogniseRegions(speech, async (c, sofar) => {
    const heard = await hear(c);
    if (lang) return heard;
    const guess = guessLanguage([...sofar, ...heard].map((w) => w.text));
    if (guess === 'und') return heard;
    lang = guess;
    const better = SPEECH_LANGUAGES.includes(guess) ? pickRecogniser(guess) : model;
    if (better === model) return heard;
    model = better;
    return hear(c);
  }, (pos) => say({ stage: 'words', label: 'Transcribing', progress: Math.min(1, pos / seconds), detail: `${clock(Math.min(pos, seconds))} of ${clock(seconds)}` }));
  return { words, lang: lang ?? 'und', model, seconds };
}

export async function transcribe(wav: string, o: TranscribeOptions): Promise<Transcript> {
  const { signal } = o, say: Progress = o.onProgress ?? (() => {});
  const apart = o.diarize !== false && ['diar-pyannote', 'spk-titanet'].every((id) => modelStatus(id).state === 'ready');
  const speakers = () => findTurns(wav, withWav(wav, (w) => w.seconds), { pieces: o.pieces, beside: o.beside, signal, onProgress: (p) => say({ stage: 'speakers', label: 'Telling speakers apart', progress: p }) });
  // Started first when there is room for both. Its failure is reported once the words are there, not before.
  const early = apart && o.beside ? speakers() : null;
  early?.catch(() => undefined);
  const r = await recogniseSpeech(wav, o);
  let words = r.words;
  if (words.length && apart) words = assignSpeakers(words, await (early ?? speakers()));
  else if (words.length && o.diarize !== false) say({ stage: 'speakers', label: 'Speaker labels skipped', progress: null, detail: 'The speaker models are not installed. Download “Speaker changes” and “Voice matching” in Settings.' });
  words = flagWords(words);
  return {
    id: newId('tr'), assetId: o.assetId, lang: r.lang, engine: `${modelSpec(r.model).id} (on this computer)`,
    words, sentences: toSentences(words), speakers: speakerLabels(words), imported: false,
  };
}

/** Walks through the speech in chunks. Repeats nothing and splits no word, whether or not there was a pause to stop at. */
async function recogniseRegions(speech: Span[], hear: (c: Chunk, sofar: Word[]) => Promise<Word[]>, onDone?: (pos: number) => void): Promise<Word[]> {
  const words: Word[] = [];
  let pos = 0;
  for (let c = nextChunk(pos, speech); c; c = nextChunk(pos, speech)) {
    let heard = await hear(c, words);
    if (c.forced) { const s = splitAtWordGap(heard, c.to); heard = s.keep; pos = Math.max(s.next, c.from + 1); } else pos = c.next;
    words.push(...heard.filter((w) => !words.length || w.t0 > words[words.length - 1].t0));
    onDone?.(pos);
  }
  return words;
}
async function recogniseChunk(wav: string, c: { from: number; to: number }, model: string, signal?: AbortSignal): Promise<Word[]> {
  const r = await listener().call<AsrReply>('recognise', { wav, from: c.from, to: c.to, model }, signal);
  return snapToSound(tokensToWords(r, c.from), r.level, c.from).map((w) => ({ ...w, t0: round3(w.t0), t1: round3(w.t1) }));
}
/** Words between two points that are known to hold speech throughout, such as one narrated line. */
export const recogniseSpan = (wav: string, from: number, to: number, model: string, signal?: AbortSignal): Promise<Word[]> => {
  const a = Math.max(0, from);
  return to - a <= MAX ? recogniseChunk(wav, { from: a, to }, model, signal) : recogniseRegions([[a, to]], (c) => recogniseChunk(wav, c, model, signal));
};

const clock = (s: number): string => { const m = Math.floor(s / 60), h = Math.floor(m / 60), p = (n: number) => String(n).padStart(2, '0'); return h ? `${h}:${p(m % 60)}:${p(Math.floor(s % 60))}` : `${m}:${p(Math.floor(s % 60))}`; };
