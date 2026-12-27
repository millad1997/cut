import { describe, expect, it } from 'vitest';
import type { Word } from '@cut/core';
import { flagWords, snapToSound, tokensToWords, toSentences } from '../src/listen/words.ts';

/** Words 0.3 s long, 0.02 s apart; “|” adds a 0.4 s pause. */
function say(text: string, speaker?: string): Word[] {
  let t = 0;
  return text.split(' ').flatMap((w) => { if (w === '|') { t += 0.4; return []; } const word = { t0: t, t1: t + 0.3, text: w, ...(speaker ? { speaker } : {}) }; t += 0.32; return [word]; });
}
const flagged = (text: string) => flagWords(say(text)).map((w) => (w.flags ? `${w.text}{${w.flags.join()}}` : w.text)).join(' ');

describe('tokensToWords', () => {
  const words = (tokens: string[], logProb = tokens.map(() => -0.01)) => tokensToWords({ tokens, t: tokens.map((_, i) => i * 0.1), d: tokens.map(() => 0.08), logProb }, 10);
  it('starts a word at each leading space and attaches punctuation', () => {
    expect(words([' h', 'ums', '.', ' Six']).map((w) => w.text)).toEqual(['hums.', 'Six']);
  });
  it('separates a number that follows a lone space token', () => {
    expect(words([' A', 'round', ' ', '4', '0', '.']).map((w) => w.text)).toEqual(['Around', '40.']);
  });
  it('shifts times by the offset, clamps overlaps and scores confidence from the letters only', () => {
    const [a, b] = tokensToWords({ tokens: [' one', '.', ' two'], t: [0, 0.1, 0.2], d: [0.5, 0.1, 0.1], logProb: [Math.log(0.9), Math.log(0.1), Math.log(0.4)] }, 10);
    expect(a.t0).toBe(10); expect(a.t1).toBe(b.t0); expect(b.t0).toBeCloseTo(10.2);
    expect(a.conf).toBeCloseTo(0.9); expect(b.conf).toBeCloseTo(0.4);
  });
});

describe('snapToSound', () => {
  // 1 s silence, 0.5 s sound, 0.5 s silence, 0.5 s sound, 0.5 s silence, in 10 ms steps.
  const level = [...Array(100).fill(-60), ...Array(50).fill(-20), ...Array(50).fill(-60), ...Array(50).fill(-20), ...Array(50).fill(-60)];
  it('moves word edges to where the sound starts and stops', () => {
    const [a, b] = snapToSound([{ text: 'one', t0: 5.88, t1: 6.32 }, { text: 'two', t0: 6.8, t1: 7.4 }], level, 5);
    expect([a.t0, a.t1, b.t0, b.t1].map((x) => Math.round(x * 100) / 100)).toEqual([6, 6.5, 7, 7.5]);
  });
  it('brings back a word that was timed inside the following pause', () => {
    const [a, b] = snapToSound([{ text: 'first', t0: 6.1, t1: 6.52 }, { text: 'time', t0: 6.52, t1: 6.7 }, { text: 'Not', t0: 7.02, t1: 7.4 }], level, 5);
    expect(b.t1).toBeCloseTo(6.5); expect(b.t0).toBeGreaterThan(a.t0); expect(b.t0).toBeLessThan(6.45);
  });
  it('leaves words alone in steady noise', () => {
    const w = [{ text: 'one', t0: 0.5, t1: 0.9 }];
    expect(snapToSound(w, Array(200).fill(-30))).toEqual(w);
  });
});

describe('flagWords', () => {
  it.each([
    ['Um, so it, uh, still hums.', 'Um,{filler} so it, uh,{filler} still hums.'],
    ['We should err try again.', 'We should err{filler} try again.'],
    ['To err is human.', 'To err is human.'],
    ['So we, like, tried it.', 'So we, like,{filler} tried it.'],
    ['I like this one. You know the answer.', 'I like this one. You know the answer.'],
    ['It looks like, well, rain.', 'It looks like, well, rain.'],
    ['It was, you know, awful.', 'It was, you{filler} know,{filler} awful.'],
    ['Do you know, I forgot.', 'Do you know, I forgot.'],
  ])('fillers: %s', (text, want) => expect(flagged(text)).toBe(want));
  it.each([
    ['I I think so.', 'I{repeat} I think so.'],
    ['I um I think so.', 'I{repeat} um{filler} I think so.'],
    ["It's not the it's not the jack.", "It's{repeat} not{repeat} the{repeat} it's not the jack."],
    ['That was very very good.', 'That was very very good.'],
    ['I think that that part matters.', 'I think that that part matters.'],
    ['No. No.', 'No. No.'],
    ['Call five five one.', 'Call five{repeat} five one.'],
  ])('repeats: %s', (text, want) => expect(flagged(text)).toBe(want));
  it('false starts need the same subject and a clause left hanging', () => {
    expect(flagged('I went to | I drove home.')).toBe('I{false-start} went{false-start} to{false-start} I drove home.');
    expect(flagged('I sat down | I drove home.')).toBe('I sat down I drove home.');
    expect(flagged('The cat and the dog ran.')).toBe('The cat and the dog ran.');
  });
  it('does not join two speakers into one stumble', () => {
    const [a] = say('Yes', 's1'), b = { ...say('Maybe', 's1')[0], t0: 0.5, t1: 0.8 }, c = { ...b, speaker: 's2', t0: 0.9, t1: 1.2 };
    expect(flagWords([a, b, c]).some((w) => w.flags)).toBe(false);
  });
  it('marks unsure words and keeps a person’s correction', () => {
    const w = flagWords([{ t0: 0, t1: 1, text: 'jack', conf: 0.3 }, { t0: 1, t1: 2, text: 'plug', conf: 0.9, flags: ['edited'] }]);
    expect(w.map((x) => x.flags)).toEqual([['uncertain'], ['edited']]);
  });
});

it('sentences end at full stops, speaker changes and long pauses, but not after “Dr.”', () => {
  const w = [...say('Ask Dr. Lee. Now', 's1'), { t0: 1.4, t1: 1.6, text: 'then', speaker: 's2' }, { t0: 5, t1: 5.2, text: 'later', speaker: 's2' }];
  expect(toSentences(w).map((s) => [s.text, s.speaker, s.w0, s.w1])).toEqual([['Ask Dr. Lee.', 's1', 0, 3], ['Now', 's1', 3, 4], ['then', 's2', 4, 5], ['later', 's2', 5, 6]]);
});
