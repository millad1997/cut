import { describe, expect, it } from 'vitest';
import type { DiarizeReply } from '../src/engine/protocol.ts';
import { guessLanguage } from '../src/listen/language.ts';
import { onsets, soundEvents } from '../src/listen/sounds.ts';
import { assignSpeakers, matchVoices } from '../src/listen/speakers.ts';
import { summarise } from '../src/listen/denoise.ts';
import { nextChunk, splitAtWordGap, type Span } from '../src/listen/transcribe.ts';

describe('nextChunk', () => {
  const all = (speech: Span[]) => { const out = []; for (let c = nextChunk(0, speech); c; c = nextChunk(c.next, speech)) out.push(c); return out; };
  it('never ends inside speech when there is a pause, and covers every region once', () => {
    const speech: Span[] = Array.from({ length: 40 }, (_, i) => [i * 3 + 0.5, i * 3 + 3.1 + (i % 3) * 0.1]);
    const chunks = all(speech);
    for (const c of chunks) { expect(c.forced).toBe(false); expect(c.to - c.from).toBeLessThanOrEqual(20.5); expect(speech.some(([a, b]) => c.to > a && c.to < b)).toBe(false); }
    for (const [a, b] of speech) expect(chunks.filter((c) => c.from <= a && c.to >= b)).toHaveLength(1);
  });
  it('skips long silence instead of transcribing it', () => {
    expect(all([[1, 4], [300, 304]]).map((c) => [c.from, c.to])).toEqual([[0.75, 4.25], [299.75, 304.25]]);
  });
  it('says when there was no pause to stop at', () => {
    expect(nextChunk(0, [[0, 60]])).toMatchObject({ forced: true, to: 20 });
  });
  it('a forced end moves back to the widest gap between words', () => {
    const words = [0, 14, 15, 16.5, 17.1, 19.8].map((t0, i) => ({ t0, t1: t0 + (i === 2 ? 0.4 : 0.55), text: `w${i}` }));
    const s = splitAtWordGap(words, 20);
    expect(s.keep.map((w) => w.text)).toEqual(['w0', 'w1', 'w2', 'w3', 'w4']);
    expect(s.next).toBeCloseTo((17.65 + 19.8) / 2);
  });
});

describe('speakers', () => {
  const block = (from: number, speakers: [number, number[]][]): { from: number; r: DiarizeReply } => ({ from, r: { segments: speakers.map(([id], i) => ({ t0: i * 10, t1: i * 10 + 9, speaker: id })), voices: Object.fromEntries(speakers) } });
  it('recognises the same voices in a later block, whatever number they got there', () => {
    const turns = matchVoices([block(0, [[0, [1, 0, 0.1]], [1, [0, 1, 0.1]]]), block(100, [[0, [0.05, 1, 0]], [1, [1, 0.1, 0]], [2, [0, 0, 1]]])]);
    expect(turns.map((t) => [t.t0, t.speaker])).toEqual([[0, 's1'], [10, 's2'], [100, 's2'], [110, 's1'], [120, 's3']]);
  });
  it('gives words to the speaker who overlaps them, and smooths a stray word inside a phrase', () => {
    const turns = [{ t0: 0, t1: 2.05, speaker: 's1' }, { t0: 2.05, t1: 2.2, speaker: 's2' }, { t0: 2.2, t1: 4, speaker: 's1' }, { t0: 5, t1: 6, speaker: 's2' }];
    const words = [[1.7, 2], [2.02, 2.2], [2.2, 2.5], [5, 5.4], [6.2, 6.4]].map(([t0, t1], i) => ({ t0, t1, text: `w${i}` }));
    expect(assignSpeakers(words, turns).map((w) => w.speaker)).toEqual(['s1', 's1', 's1', 's2', 's2']);
  });
});

describe('sound events', () => {
  const names = ['Speech', 'Laughter', 'Snicker', 'Music', 'Bang', 'Clicking'];
  const row = (o: Record<string, number>) => names.map((n) => o[n] ?? 0);
  it('turns overlapping windows into one event and trims it to the sound', () => {
    const rows = Array.from({ length: 20 }, (_, i) => row(i >= 7 && i <= 11 ? { Laughter: 0.4, Snicker: 0.4 } : { Speech: 0.9 }));
    const level = Array.from({ length: 1000 }, (_, k) => (k >= 510 && k < 600 ? -20 : -60));
    const e = soundEvents(names, rows, level, 10);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ label: 'laughter', t0: 5.1, t1: 6 });
    expect(e[0].score).toBeCloseTo(0.64);
  });
  it('places a hit on its onset and reports it once', () => {
    const level = Array.from({ length: 600 }, (_, k) => (k >= 312 && k < 320 ? -15 : -60)), rows = Array.from({ length: 12 }, (_, i) => row(i >= 3 && i <= 6 ? { Bang: 0.8, Clicking: 0.5 } : {}));
    expect(soundEvents(names, rows, level, 6)).toEqual([{ label: 'impact', t0: 3.12, t1: expect.any(Number), score: 0.8 }]);
  });
  it('calls an unwavering tone a hum, not music', () => {
    const rows = Array.from({ length: 16 }, () => row({ Music: 0.8 }));
    expect(soundEvents(names, rows, Array(800).fill(-30), 8)[0].label).toBe('hum');
    expect(soundEvents(names, rows, Array.from({ length: 800 }, (_, k) => -30 + 8 * Math.sin(k / 9)), 8)[0].label).toBe('music');
  });
  it('separates hits that follow each other', () => {
    const level = Array(300).fill(-60); for (const k of [50, 51, 52, 110, 111, 200, 201, 202]) level[k] = -12;
    expect(onsets(level, 0, 3).map((h) => h.t0)).toEqual([0.5, 1.1, 2]);
  });
});

it('measures the background between words, not during them', () => {
  const level = Array.from({ length: 1000 }, (_, k) => (k >= 200 && k < 500 ? -20 : -45));
  expect(summarise(level, [[2, 5]])).toEqual({ noise: -45, voice: -20 });
});

it.each([
  ['en', 'So I opened the back and looked for a bad connection'], ['de', 'Ich habe das nicht gewusst und wir sind auch nicht da'], ['fr', 'Je ne sais pas ce que vous avez dans la main'],
  ['es', 'Pero no sé qué es lo que está en la mesa'], ['ru', 'Я не знаю, что это было'], ['uk', 'Я не знаю, що це було її'], ['el', 'Δεν ξέρω τι είναι αυτό'], ['und', 'Mississippi Kyoto'],
])('guesses %s', (lang, text) => expect(guessLanguage(text.split(' '))).toBe(lang));
