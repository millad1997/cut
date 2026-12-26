import { describe, expect, it } from 'vitest';
import type { Transcript, Word } from '@cut/core';
import { hearAgain, keepBeats, lineUp } from '../src/rehear.ts';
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
