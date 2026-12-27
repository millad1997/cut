import { describe, expect, it } from 'vitest';
import type { Word } from '@cut/core';
import { bondsOf } from '../src/bond.ts';
import { align } from '../src/match.ts';
import { corrected, correctionIn, countsIn, leansOn, mend, readSpeech } from '../src/speech.ts';
import { readLines } from '@cut/footage';
import { script } from '../../footage/test/helpers.ts';
import { invented, NONE, TALK, type Script } from './invented.ts';

const words = (s: string) => s.split(' ');
const speech = (text: string, gap = 0.3) => { const t = script('x', [['a', text, gap]]); return readSpeech(readLines(t)[0], t.words); };
const kinds = (b: { matches: { moment: { kind: string }; speech: { text: string } }[] }) => Object.fromEntries(b.matches.map((m) => [m.moment.kind, m.speech.text]));

describe('counts in a sentence', () => {
  it('knows what is being counted', () => {
    expect(countsIn(words('One shift left for all four of us.')).map((c) => [c.value, c.noun])).toEqual([[1, 'shift'], [4, 'people']]);
    expect(countsIn(words('The one planning it asked no one.'))).toEqual([]);
  });
  it('finds a number that was taken back, and what replaced it', () => {
    const t = words('There are seven shifts here, no wait five.'), c = correctionIn(t, countsIn(t))!;
    expect([c.wrong.value, c.right.value, c.right.noun]).toEqual([7, 5, 'shifts']);
    const plain = words('We need seven shifts and five people.');
    expect(correctionIn(plain, countsIn(plain))).toBeNull();
  });
  it('cuts the mistake out, and gives up when the words leave no room for a cut', () => {
    expect(corrected(speech('There are seven shifts here, no wait five shifts.')).speech!.text).toBe('There are five shifts.');
    const s = speech('There are seven shifts here, no wait five shifts.');
    s.words[2].t0 = s.words[1].t1;
    expect(corrected(s)).toEqual({ speech: null, why: 'close' });
  });
  it('does not leave a number without the thing it counts', () => {
    expect(corrected(speech('There are seven shifts here, no wait five.'))).toEqual({ speech: null, why: 'bare' });
  });
});

describe('a sentence on its own', () => {
  it('leans on the one before it when a pronoun comes before anything it could stand for', () => {
    for (const s of ['It took three weeks of messages.', 'That was the week I gave up.', 'They all said no.', 'So it went on for days.', 'We booked it that night.', 'This took an hour.']) expect(leansOn(words(s)), s).toBe(true);
    for (const s of ['Last year six of us tried to pick one weekend.', 'That week my car broke down.', 'Watch what happens when I add Sam.', 'It turns out bread freezes well.', 'Sam still has not replied.', 'You just tap the friends who are coming.']) expect(leansOn(words(s)), s).toBe(false);
  });
});

describe('the transcript, mended for cutting', () => {
  const at = (list: [string, number, number, Partial<Word>?][]) => ({ id: 't', assetId: 'x', lang: 'en', engine: 'test', sentences: [], speakers: {}, imported: false, words: list.map(([text, t0, t1, o]) => ({ text, t0, t1, conf: 0.8, ...o })) });
  it('spells a name the way the site does, and leaves other words alone', () => {
    const { transcript, spellings } = mend(at([['Rotary.', 0, 0.4], ['Hotels', 0.5, 0.9], ['Shiftbord', 1, 1.4]]), ['Shiftboard']);
    expect(transcript.words.map((w) => w.text)).toEqual(['Rotary.', 'Hotels', 'Shiftboard']);
    expect(spellings).toEqual([{ t: 1, heard: 'Shiftbord', site: 'Shiftboard' }]);
  });
  it('keeps "One. One shift": after a pause that is emphasis', () => {
    const { transcript } = mend(at([['Ollie.', 0, 0.4], ['one,', 1.6, 1.9, { flags: ['repeat'] }], ['one', 2, 2.2], ['the', 3, 3.1, { flags: ['repeat'] }], ['the', 3.2, 3.3]]), []);
    expect(transcript.words.map((w) => w.flags?.length ?? 0)).toEqual([0, 0, 0, 1, 0]);
  });
  it('hears the full stop in "one, one shift left" when the voice stops there, and only then', () => {
    const said = (gap: number, level?: number[]) => mend(at([['Ollie.', 0, 0.4], ['one,', 1.6, 1.9], ['one', 1.9 + gap, 2.4], ['shift', 2.4, 2.8]]), [], level && { level, floor: -60 }).transcript.words.map((w) => w.text).slice(1, 3);
    expect(said(0.3)).toEqual(['One.', 'One']); expect(said(0.05)).toEqual(['one,', 'one']);
    // The recogniser let the word run on into the silence; the sound knows better.
    expect(said(0.05, Array.from({ length: 300 }, (_, i) => (i > 174 && i < 196 ? -58 : -20)))).toEqual(['One.', 'One']);
  });
});

describe('a page that answers differently after a change', () => {
  const step = (id: string, name: string, value: string, said: string, t: number) => ({ id, label: `Type ${value}`, action: 'type', name, value, t0: t, t1: t + 0.5, said });
  const small = 'The small tin is cheaper.', big = 'The big tin is cheaper.', ev = (id: string, roles: string[]) => ({ id, studio: 'website', kind: 'interaction', roles, claim: id, basis: 'observed', source: { captureId: 'c', t0: 0, t1: 1 }, strength: 0.8, context: [], data: {} }) as never;
  const steps = [step('a', 'Price', '3', 'Fill it in.', 1), step('b', 'Weight', '200', small, 2), step('c', 'Price', '6', big, 4)];
  const shown = { facts: { demoId: 'tins', kind: 'input', title: 'Tins', angle: 'phone', repeatable: true, varies: false, inputs: null, options: null, steps, outcome: { type: 'value', names: [], said: big, before: 'Fill it in.', t0: 4, t1: 6, anchor: 'result', consistent: true }, contrast: null, without: [] }, film: {}, second: null, main: ev('main', ['payoff']), trials: [ev('first', ['attempt'])], narrows: false } as never;
  const told = (last: string) => { const t = script('x', [['a', 'Here you type the price and the weight.'], ['a', small, 0.8], ['a', 'Now change the price.', 0.8], ['a', last, 0.8]]); return align(readLines(t), t.words, shown); };
  it('puts each sentence on its own answer', () => {
    expect(told('And now the big tin is cheaper.').matches.map((m) => [m.moment.kind, m.moment.rank])).toEqual([['act', 1], ['answer', 2], ['act', 3], ['answer', 4]]);
  });
  it('does not show an answer that is no longer true', () => {
    const a = told('And the small tin is cheaper again.');
    expect(a.matches).toHaveLength(3); expect(a.troubles).toMatchObject([{ kind: 'contradicts', shown: '“The big tin is cheaper”' }]);
  });
});

describe('what is said and what the product was filmed doing', () => {
  it('puts each sentence on its moment, in order, with reasons', async () => {
    const [b] = (await bondsOf(await invented())).bonds, k = kinds(b);
    expect(k.run).toMatch(/pick the volunteers/); expect(k.drop).toBe(k.run);
    expect(k.last).toMatch(/add Ollie/); expect(k.answer).toMatch(/One shift left/); expect(k.start).toBe('There are seven shifts here, no wait five.');
    expect(b.matches.every((m) => m.score >= 0.55 && m.reasons.length > 0)).toBe(true);
    expect(b.roles.problem.map((s) => s.text)).toEqual(['Last month four of us argued about one shift.', 'It went on for nine days.']);
    expect(b.roles.punch!.text).toBe('Ollie still has not said yes.'); expect(b.roles.who).toBe('Dara, who built Rota');
  });
  it('does not take a story about last month for a description of the page', async () => {
    const [b] = (await bondsOf(await invented())).bonds;
    expect(b.matches.some((m) => /Last month|We sent it/.test(m.speech.text))).toBe(false);
  });
  it('notices when the page no longer shows what is said, and what leaned on it', async () => {
    const talk: Script = TALK.map(([s, t, g]) => [s, t === 'We sent it to everybody.' ? 'We booked it that night.' : t, g]);
    const [b] = (await bondsOf(await invented({ site: NONE, talk }))).bonds, left = b.troubles.filter((t) => t.kind !== 'corrected').map((t) => t.speech.text);
    expect(left).toEqual(['One. One shift left for all four of us.', 'We booked it that night.', 'Ollie still has not said yes.']);
    expect(b.speech.some((s) => left.includes(s.text))).toBe(false); expect(kinds(b).answer).toBeUndefined();
    // The last line was about a booking that never happened, so it goes with the result it leaned on.
    expect(b.roles.punch).toBeNull(); expect(b.roles.after).toEqual([]);
  });
  it('sets aside a sentence that points at something the film does not have', async () => {
    const talk: Script = [...TALK.slice(0, 5), ['a', 'Now I add Tamsin to the same list here.', 0.6], ...TALK.slice(5)], [b] = (await bondsOf(await invented({ talk }))).bonds;
    expect(b.troubles.find((t) => t.kind === 'unshown')).toMatchObject({ why: 'The film has no “Tamsin”.' });
  });
  it('finds nothing in a recording about something else, even when a number is shared', async () => {
    const talk: Script = [['a', 'For the first year I opened the bakery at seven.'], ['a', 'Then one nurse knocked on the window.'], ['a', 'By the end of that month five loaves were never enough.'], ['a', 'I never opened at seven again.']];
    const [b] = (await bondsOf(await invented({ talk }))).bonds;
    expect(b.strength).toBe(0); expect(b.matches).toEqual([]);
  });
});
