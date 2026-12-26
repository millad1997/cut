import { describe, expect, it } from 'vitest';
import { alignText, matchWords } from '../src/listen/align.ts';
import { importTranscript } from '../src/listen/import.ts';
import { assemble, levelLines, tighten } from '../src/speak/shape.ts';
import { spokenWords } from '../src/speak/spoken.ts';
import { parseSayVoices } from '../src/speak/say.ts';

const spoken = (s: string) => spokenWords(s).map((w) => w.said).filter(Boolean).join(' ');
describe('spokenWords', () => {
  it.each([
    ['It costs $12.50, not $1.2M.', 'It costs twelve dollars and fifty cents, not one point two million dollars.'],
    ['34% of 8,977 tests', 'thirty four percent of eight thousand nine hundred seventy seven tests'],
    ['3:30pm on the 21st, 9:05', 'three thirty p m on the twenty first, nine oh five'],
    ['In 1984, 2005 and 2026', 'In nineteen eighty four, two thousand five and twenty twenty six'],
    ['the 90s were 3x better', 'the nineties were three times better'],
    ['12–30 seconds at 60fps', 'twelve to thirty seconds at sixty frames per second'],
    ['1080×1920, 1080p', 'ten eighty by nineteen twenty, ten eighty p'],
    ['R&D & sales', 'R and D and sales'],
    ['Open cut.app/start', 'Open cut dot app'],
    ['Who’s booking it? 🎸', 'Who’s booking it?'],
    ['$1 £3 €5–10k 1%', 'one dollar three pounds five to ten thousand euros one percent'],
    ['No numbers here.', 'No numbers here.'],
  ])('%s', (text, want) => expect(spoken(text)).toBe(want));
  it('keeps one entry per written word, so captions match the script', () => {
    expect(spokenWords('Save $1,250 now 🎸').map((w) => w.text)).toEqual(['Save', '$1,250', 'now', '🎸']);
  });
});

describe('alignText', () => {
  const heard = (s: string) => s.split(' ').map((text, i) => ({ text, t0: i, t1: i + 0.8 }));
  it('takes the wording from the script and the times from the sound', () => {
    const a = alignText('Tap 6 names & watch $1,250 go.', heard('tap six names and watch one thousand two hundred fifty dollars go'), 0, 12);
    expect(a.words.map((w) => [w.text, w.t0, w.t1])).toEqual([['Tap', 0, 0.8], ['6', 1, 1.8], ['names', 2, 2.8], ['&', 3, 3.8], ['watch', 4, 4.8], ['$1,250', 5, 10.8], ['go.', 11, 11.8]]);
    expect(a.unheard).toEqual([]);
  });
  it('matches numbers when the recogniser writes them its own way', () => {
    expect(alignText('at three thirty pm', heard('at 3:30 p.m.'), 0, 3).unheard).toEqual([]);
  });
  it('places unheard words between their neighbours and reports them', () => {
    const a = alignText('one xylophone two', [{ text: 'one', t0: 0, t1: 1 }, { text: 'two', t0: 2, t1: 3 }], 0, 3);
    expect(a.words[1]).toEqual({ text: 'xylophone', t0: 1, t1: 2 }); expect(a.unheard).toEqual([1]);
  });
  it('never returns overlapping or backwards words', () => {
    const a = alignText('a b c d e f g', [{ text: 'a', t0: 0, t1: 1 }, { text: 'g', t0: 1, t1: 2 }], 0, 2);
    a.words.forEach((w, i) => { expect(w.t1).toBeGreaterThan(w.t0); if (i) expect(w.t0).toBeGreaterThanOrEqual(a.words[i - 1].t1 - 1e-9); });
  });
  it('handles an hour of words with a missing passage', () => {
    const words = Array.from({ length: 9000 }, (_, i) => `w${(i * 7919) % 2503}`), b = [...words.slice(0, 3000), ...words.slice(3400)];
    b[1000] = 'other';
    const m = matchWords(words, b);
    expect(m[999]).toBe(999); expect(m[1000]).toBe(-1); expect(m[3200]).toBe(-1); expect(m[8999]).toBe(8599);
  });
});

describe('importTranscript', () => {
  it('reads subtitles, speakers and repairs, spreading words over each cue', () => {
    const { transcript: t, problems } = importTranscript('WEBVTT\n\n00:01.000 --> 00:03.000\n<v Ana>Hello there, um, friends.\n\n00:02.500 --> 00:04.000\n<v Ben>What went wrong?', 'vtt', 'a1', 10);
    expect(problems).toHaveLength(1);
    expect(t.speakers).toEqual({ s1: { label: 'Ana' }, s2: { label: 'Ben' } });
    expect(t.words[0]).toMatchObject({ text: 'Hello', t0: 1, speaker: 's1' });
    expect(t.words.find((w) => w.text === 'um,')?.flags).toEqual(['filler']);
    expect(t.sentences.map((s) => s.speaker)).toEqual(['s1', 's2']);
    expect(t).toMatchObject({ assetId: 'a1', imported: true });
  });
  it('says that plain text has no times and marks every word uncertain', () => {
    const { transcript: t, problems } = importTranscript('We met at noon.\n3:30 is when it broke.', 'txt', 'a', 10);
    expect(problems[0]).toContain('no times');
    expect(t.words.every((w) => w.flags?.includes('uncertain'))).toBe(true);
    expect(t.words.map((w) => w.text)).toContain('3:30');
  });
  it('reads names and time codes in text', () => {
    const { transcript: t } = importTranscript('Ana Smith  0:01\nHello there.\n\nBen  0:05\nFine.', 'txt', 'a', 10);
    expect(t.sentences.map((s) => [s.t0, s.speaker, s.text])).toEqual([[1, 's1', 'Hello there.'], [5, 's2', 'Fine.']]);
  });
  it('reads Whisper word times and drops what lies beyond the recording, saying so', () => {
    const { transcript: t, problems } = importTranscript(JSON.stringify({ language: 'en', segments: [{ start: 0.5, end: 2, text: ' Hi there', words: [{ word: ' Hi', start: 0.5, end: 0.8, probability: 0.9 }, { word: ' there', start: 0.9, end: 1.3 }] }, { start: 12, end: 13, text: 'late' }] }), 'json', 'a', 10);
    expect(t.words).toEqual([{ text: 'Hi', t0: 0.5, t1: 0.8, conf: 0.9 }, { text: 'there', t0: 0.9, t1: 1.3 }]);
    expect(problems[0]).toContain('past the end');
  });
  it('refuses JSON that is not a transcript', () => { expect(() => importTranscript('{"a":1}', 'json', 'a', 10)).toThrow(/does not contain a transcript/); });
});

describe('shaping narration', () => {
  const rate = 48_000, tone = (sec: number, amp: number) => Float32Array.from({ length: sec * rate }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / rate));
  const join = (...p: Float32Array[]) => { const out = new Float32Array(p.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of p) { out.set(x, at); at += x.length; } return out; };
  it('removes dead air at both ends and shortens a long pause', () => {
    const x = join(new Float32Array(rate), tone(1, 0.3), new Float32Array(rate * 1.5), tone(1, 0.3), new Float32Array(rate));
    expect(tighten(x, rate).length / rate).toBeCloseTo(2.45, 1);
  });
  it('brings loud and quiet lines together without clipping', () => {
    const lines = [tone(2, 0.05), tone(2, 0.08), tone(2, 0.06)], gains = levelLines(lines, rate), peaks = lines.map((x, i) => gains[i] * Math.max(...x.subarray(0, 4000)));
    expect(Math.max(...peaks) / Math.min(...peaks)).toBeLessThan(1.02);
    expect(Math.max(...peaks)).toBeLessThan(0.85);
  });
  it('places lines after one another with their pauses', () => {
    const { places, samples } = assemble([{ x: tone(1, 0.1), gain: 1, pauseAfter: 0.5 }, { x: tone(1, 0.1), gain: 1, pauseAfter: 0 }], rate, 0.1);
    expect(places).toEqual([{ t0: 0.1, t1: 1.1 }, { t0: 1.6, t1: 2.6 }]); expect(samples.length / rate).toBeCloseTo(2.72);
  });
});

it('reads the macOS voice list', () => {
  expect(parseSayVoices('Samantha            en_US    # Hello! My name is Samantha.\nGood News           en_US    # Congratulations\nThomas              fr_FR    # Bonjour\n').map((v) => [v.id, v.lang])).toEqual([['say:Samantha', 'en-US'], ['say:Good News', 'en-US'], ['say:Thomas', 'fr-FR']]);
});
