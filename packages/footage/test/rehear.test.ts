import { describe, expect, it } from 'vitest';
import type { Transcript, Word } from '@cut/core';
import { hearAgain, hearingBudget, keepBeats, lineUp } from '../src/rehear.ts';
import { isWord, likeliest } from '../src/words.ts';

/** Words from a line of text. A number in brackets is the silence before the next word, `~` marks a word that was hard to hear. */
const said = (text: string, speaker = 's1', from = 0): Word[] => {
  const out: Word[] = []; let t = from;
  for (const w of text.split(' ')) { const gap = /^\((\d.*)\)$/.exec(w); if (gap) { t += Number(gap[1]); continue; } out.push({ t0: t, t1: t + 0.25, text: w.replace('~', ''), speaker, conf: w.startsWith('~') ? 0.4 : 0.97 }); t += 0.27; }
  return out;
};
const transcript = (words: Word[], lang = 'en'): Transcript => ({ id: 'tr', assetId: 'a', lang, engine: 'first (test)', words, sentences: [], speakers: {}, imported: false });
const text = (t: Transcript) => t.words.map((w) => w.text).join(' ');
/** A second listen that hears these sentences, timed like the first. */
const hears = (...views: string[]) => async (from: number, _to: number, model: string) => said(views[Math.min(views.length - 1, ['first', 'asr-parakeet-v2', 'asr-parakeet-v3'].indexOf(model))] ?? views[0], 's1', from + 0.14);

describe('words that do not exist', () => {
  it('knows real words, forms of them and numbers', () => {
    for (const w of ['bread', 'croissants', 'kneading', "baker's", '2014', 'mm', 'colour']) expect(isWord(w), w).toBe(true);
    for (const w of ['quasas', 'gleeb', 'brobbing']) expect(isWord(w), w).toBe(false);
  });
  it('only suggests a word when one sounds much more like it than any other', () => {
    expect(likeliest(['quasas', 'quasers'])).toBe('croissants');
    expect(likeliest(['kubectl'])).toBeNull();
    expect(likeliest(['gound'])).toBeNull();
  });
  it('puts in the word that sounds the same, keeps what was heard, and says so', async () => {
    const r = await hearAgain(transcript(said('We sold forty quasas before noon.')), '', { listen: hears('We sold forty quasas before noon.', 'We sold forty quasers before noon.') }), w = r.transcript.words[3];
    expect([w.text, w.original]).toEqual(['croissants', 'quasas']); expect(w.flags).toContain('uncertain');
    expect(r.doubts).toEqual([expect.objectContaining({ heard: 'quasas', wrote: 'croissants', name: false })]);
  });
  it('takes a real word another listen heard instead', async () => {
    const r = await hearAgain(transcript(said('The brobbing was loose.')), '', { listen: hears('The brobbing was loose.', 'The bearing was loose.') });
    expect(text(r.transcript)).toBe('The bearing was loose.');
  });
  it('never guesses a name', async () => {
    const r = await hearAgain(transcript(said('I work with ~Eneise in Lyon.')), '', { listen: hears('I work with Enise in Lyon.', 'I work with Inez in Lyon.') });
    expect(r.transcript.words[3].text).toBe('Eneise'); expect(r.doubts).toEqual([expect.objectContaining({ wrote: null, name: true })]);
  });
  it('leaves words a person has typed alone, and imported transcripts', async () => {
    const words = said('We sold forty quasas before noon.'); words[3].flags = ['edited'];
    expect(text((await hearAgain(transcript(words), '', { listen: hears('We sold forty croissants before noon.') })).transcript)).toContain('quasas');
    const t = { ...transcript(said('We sold forty quasas.')), imported: true };
    expect((await hearAgain(t, '', { listen: hears('') })).transcript).toBe(t);
  });
});

describe('pauses that were written without punctuation', () => {
  it('takes punctuation most listens agree on', async () => {
    const r = await hearAgain(transcript(said('There are ten boats (0.2) no (0.15) sorry (0.15) eight.')), '', { listen: hears('There are ten boats. No, sorry, eight.') });
    expect(text(r.transcript)).toBe('There are ten boats. No, sorry, eight.');
  });
  it('hears an echo that goes up at the end as a question', async () => {
    const words = [...said('Then wait one hour.', 's2'), ...said('An hour (0.2) nobody waits an hour.', 's1', 1.6)], listen = async (from: number) => (from > 1 ? said('An hour (0.2) nobody waits an hour.', 's1', from + 0.14) : []);
    expect(text((await hearAgain(transcript(words), '', { listen, rises: async () => true })).transcript)).toContain('An hour? Nobody waits an hour.');
    expect(text((await hearAgain(transcript(words), '', { listen, rises: async () => false })).transcript)).toContain('An hour. Nobody waits an hour.');
  });
  it('does not cut a sentence in two at a breath', async () => {
    const line = 'So now (0.3) you just turn the valve.', r = await hearAgain(transcript(said(line)), '', { listen: hears(line) });
    expect(text(r.transcript)).toBe('So now you just turn the valve.');
  });
  it('keeps a word said twice for effect, and still marks a stumble', () => {
    const beat = said('Watch. (1.4) One, (0.1) one boat left.'), slip = said('Watch the the boat.');
    beat[1].flags = ['repeat']; slip[1].flags = ['repeat'];
    expect(keepBeats(beat)[1].flags).toBeUndefined(); expect(keepBeats(slip)[1].flags).toEqual(['repeat']);
  });
  it('lines two hearings up word by word', () => { expect(lineUp(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd'])).toEqual([0, 1, 2, 3]); expect(lineUp(['a', 'b', 'c'], ['a', 'c'])).toEqual([0, -1, 1]); });
});

describe('a second listen that has to stay short', () => {
  const lines = ['We sold forty quasas.', 'The brobbing was loose.', 'It stood there (0.3) nobody moved.', 'The gleeb fell off.'], words = () => { let t = 0; return lines.flatMap((l) => { const w = said(l, 's1', t); t = w.at(-1)!.t1 + 1; return w; }); };
  /** Hears everything as it was, writes down what it was asked, and takes `sec` for each. */
  const slow = (sec: number) => { let clock = 0; const asked: string[] = []; return { asked, o: { now: () => clock, listen: async (from: number, to: number, model: string) => { clock += sec; asked.push(model); return words().filter((w) => w.t0 >= from && w.t1 <= to); } } }; };
  it('hears all passages with one recogniser before it loads the next', async () => {
    const s = slow(1), r = await hearAgain(transcript(words()), '', { ...s.o, budgetSec: 999 });
    expect(r.left).toBe(0); expect(r.heard).toHaveLength(4);
    expect(s.asked.filter((m, i) => m !== s.asked[i - 1])).toHaveLength(new Set(s.asked).size);
  });
  it('stops when its time is over, says how many are left, and has done the most useful ones', async () => {
    const s = slow(10), r = await hearAgain(transcript(words()), '', { ...s.o, budgetSec: 30 });
    expect(r.left).toBeGreaterThan(0); expect(r.heard.length + r.left).toBe(4);
    // The pause without an invented word matters least. Words nobody will hear again are marked.
    expect(r.heard.some(([a, z]) => words().some((w) => w.text === 'nobody' && w.t0 > a && w.t1 < z))).toBe(false);
    const open = r.transcript.words.filter((w) => /quasas|brobbing|gleeb/.test(w.text) && !r.heard.some(([a, z]) => w.t0 > a && w.t1 < z)); expect(open.length).toBeGreaterThan(0); expect(open.every((w) => w.flags?.includes('uncertain'))).toBe(true);
  });
  it('starts with what a story uses', async () => {
    const last = words().find((w) => w.text === 'gleeb')!, s = slow(10), r = await hearAgain(transcript(words()), '', { ...s.o, budgetSec: 15, matters: (a, z) => (last.t0 >= a && last.t1 <= z ? 1 : 0) });
    expect(r.heard.some(([a, z]) => last.t0 > a && last.t1 < z)).toBe(true);
  });
  it('goes on with the rest when somebody asks again, and never repeats a piece it has', async () => {
    const first = await hearAgain(transcript(words()), '', { ...slow(10).o, budgetSec: 30 }), s = slow(1), rest = await hearAgain(first.transcript, '', { ...s.o, budgetSec: 999, heard: first.heard });
    expect(rest.left).toBe(0); expect(rest.heard).toHaveLength(4);
    const store = new Map<string, unknown>(), pieces = { get: <T,>(k: string) => store.get(k) as T | undefined, put: (k: string, v: unknown) => void store.set(k, v) }, a = slow(1), b = slow(1);
    const x = await hearAgain(transcript(words()), '', { ...a.o, pieces }), y = await hearAgain(transcript(words()), '', { ...b.o, pieces });
    expect(b.asked).toEqual([]); expect(y).toEqual(x);
  });
  it('may take a small part of the recording, never less than a minute and a half', () => { expect(hearingBudget(130)).toBe(90); expect(hearingBudget(2748)).toBeCloseTo(220, 0); expect(hearingBudget(20000)).toBe(420); });
});
