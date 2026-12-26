import { describe, expect, it } from 'vitest';
import { motionSpans } from '@cut/media';
import { mendTurns, readLines, readUnits } from '../src/lines.ts';
import { findStories } from '../src/stories.ts';
import { analysis, asset, passage, scan, script, talk } from './helpers.ts';

const beats = (s: { beats: { role: string; lines: { text: string }[] }[] }) => s.beats.map((b) => `${b.role}: ${b.lines.map((l) => l.text).join(' ')}`);

describe('reading talk', () => {
  it('drops what was said before a restart, and only that', () => {
    const l = readLines(script('a', [['s1', 'So today we have a, um'], ['s1', 'Sorry, let me start again.', 0.4], ['s1', 'This tap has been dripping since March.', 2]]));
    expect(l.at(-1)!.off).toBeUndefined();
    expect(l.slice(0, -1).map((x) => x.off?.kind)).toEqual(l.slice(0, -1).map(() => 'abandoned'));
  });
  it('does not take a second go at the work for a restart of the talk', () => {
    const l = readLines(script('a', [['s1', 'That did not hold at all.'], ['s1', 'Let me try that again.', 0.4]]));
    expect(l.some((x) => x.off)).toBe(false);
  });
  it('keeps what was ruled out apart from what is blamed', () => {
    const l = readLines(script('a', [['s1', "It's not the washer."], ['s1', "It's this rubber ring."], ['s1', 'It must be the handle.']]));
    expect(l.map((x) => [x.not, x.is])).toEqual([['the washer', undefined], [undefined, 'this rubber ring'], [undefined, 'the handle']]);
  });
  it('gives the first word of an answer back to the person who said it', () => {
    const w = mendTurns(script('a', [['s1', 'Never. Three'], ['s2', 'boats, one afternoon.']]).words);
    expect(w.map((x) => x.speaker)).toEqual(['s1', 's2', 's2', 's2', 's2']);
  });
  it('leaves out the whole exchange somebody asked to leave out, and passages named in the brief', () => {
    const m: [string, string, number?][] = [['s1', 'How did the boat trip end?'], ['s2', 'We swam home across the harbour in the dark.'], ['s1', 'And your brother was fired, right?', 1.2], ['s2', 'He was.'], ['s2', 'Please leave that out.'], ['s1', 'What do you fish for now?', 1.2], ['s2', 'Mostly mackerel, near the lighthouse.']];
    const units = readUnits(readLines(script('a', m), ['lighthouse']));
    expect(units.map((u) => u.off?.kind)).toEqual([undefined, 'asked', 'excluded']);
    const f = findStories(talk(m, { exclude: ['lighthouse'] }));
    expect(f.aside).toHaveLength(2);
    expect(JSON.stringify([f.stories.map((s) => s.beats), f.evidence])).not.toMatch(/fired|leave that out|mackerel/i);
  });
});

describe('stories', () => {
  const repair: [string, string, number?][] = [['s1', 'This tap has been dripping since March.'], ['s1', 'I was sure it was the washer, so I bought a new one.', 0.6], ['s1', 'Nope, still dripping.', 5], ['s1', 'So it must be the handle.', 0.8], ['s1', "No, wait. It's not the handle. It's this rubber ring.", 0.6], ['s1', 'Same pressure as before.', 3], ['s1', 'Oh wow, that is so quiet.', 5], ['s1', 'I paid 90 dollars for a plumber. It was one rubber ring.', 1]];
  it('follows wrong guesses to the real cause, the reaction and the last line', () => {
    const [s] = findStories(talk(repair)).stories;
    expect(s.archetype).toBe('attempt-outcome');
    expect(s.suspects.map((x) => [x.text, x.right])).toEqual([['the washer', false], ['the handle', false], ['this rubber ring', true]]);
    expect(beats(s)).toEqual(expect.arrayContaining(["correction: No, wait. It's not the handle.", "turn: It's this rubber ring.", 'button: I paid 90 dollars for a plumber. It was one rubber ring.']));
  });
  it('only claims a difference that was measured', () => {
    const lines = script('a', repair).sentences, at = (i: number) => lines[i];
    const [fail, test, wow] = [at(1).t1 + 0.6, lines.find((x) => /pressure/.test(x.text))!.t1 + 0.6, 0];
    void wow;
    const a = passage(fail, fail + 3), z = passage(test, test + 3, { hum: 0, humHz: null, steady: -34 });
    const heard = (pairs: { hum: number; steady: number }[]) => findStories(talk(repair, { analysis: { passages: [a, z], pairs: pairs.map((p) => ({ a: 0, b: 1, same: 0.8, shift: 0, level: 0, ...p })) } }));
    const yes = heard([{ hum: -30, steady: -9 }]), no = heard([]);
    expect(yes.evidence.find((e) => e.kind === 'comparison')?.claim).toMatch(/hum is gone/);
    expect(no.evidence.some((e) => e.kind === 'comparison')).toBe(false);
    expect(yes.stories[0].payoffId).toBe(yes.evidence.find((e) => e.kind === 'comparison')!.id);
  });
  it('tells an argument, a lesson and an anecdote apart, and keeps the setup of each', () => {
    const f = findStories(talk([
      ['s1', 'I heard that cold water boils faster than hot water.'], ['s2', 'No, I completely disagree with that.'], ['s1', 'Really?'], ['s2', 'Hot water starts closer to boiling, so it gets there first.'], ['s2', 'What fools people is freezing, not boiling.'],
      ['s1', 'Give me one tip for sharpening knives.', 1.5], ['s2', 'Most cooks press far too hard on the stone.'], ['s2', 'Hold the blade at fifteen degrees and pull it towards you.'], ['s2', 'Then wipe it before you test the edge on paper.'],
      ['s1', 'What was your strangest delivery?', 1.5], ['s2', 'I carried a piano up nine floors for the wrong family.'], ['s1', 'What?'], ['s2', 'They tipped me, played it, and closed the door.'], ['s2', 'Then the right family called from the ninth floor next door.'], ['s2', 'They still invite me to their recitals.'],
    ]));
    expect(f.stories.map((s) => s.archetype).sort()).toEqual(['anecdote', 'disagreement', 'tutorial']);
    for (const s of f.stories) expect(s.beats[0].role).toBe('setup');
    // The link between the mistake and the ending is never optional.
    expect(f.stories.find((s) => s.archetype === 'anecdote')!.beats.filter((b) => /right family/.test(b.lines.map((l) => l.text).join())).every((b) => b.need === 1)).toBe(true);
  });
  it('names why a thin answer is not offered', () => {
    const f = findStories(talk([['s1', 'When did you start?'], ['s2', 'Nineteen ninety.']]));
    expect(f.stories.filter((s) => !s.weak)).toEqual([]);
    expect(f.stories[0].weak).toMatch(/too short/);
  });
});

describe('silent recordings', () => {
  const clip = (id: string, moves: [number, number, number, number][], sec: number) => { const v = scan(moves, sec); return analysis(id, { sound: null, vision: v, durationSec: sec, motion: motionSpans(v) }); };
  const start: [number, number, number, number][] = Array.from({ length: 8 }, (_, i) => [1 + i * 0.2, 4 + Math.floor(i / 3), 3, 90]), line = (from: number, n: number, x: number, y: number): [number, number, number, number][] => Array.from({ length: n }, (_, i) => [from + i * 0.2, x + Math.floor(i / 2), y, 60]);
  const material = (parts: Record<string, ReturnType<typeof clip>>) => ({ assets: Object.fromEntries(Object.keys(parts).map((id) => [id, asset(id, { audio: undefined, file: { path: `/clips/tower/${id}.mp4`, scope: 'original', hash: `h${id}` } })])), transcripts: {}, analyses: parts, brief: { exclude: [], topic: '', cleanup: 'light' as const } });
  it('finds two tries, the change between them and what moved only the second time', () => {
    const f = findStories(material({ T_01: clip('T_01', [...start, ...line(2.6, 10, 6, 6)], 6), T_02: clip('T_02', line(1, 12, 14, 10), 5), T_03: clip('T_03', [...start, ...line(2.6, 14, 6, 6), ...Array.from({ length: 12 }, (_, i): [number, number, number, number] => [6 + i * 0.2, 27 + (i % 2), 14, 200])], 10) }));
    const [s] = f.stories;
    expect(s.beats.map((b) => [b.role, b.assetId])).toEqual([['attempt', 'T_01'], ['correction', 'T_02'], ['turn', 'T_03'], ['payoff', 'T_03']]);
    const claims = f.evidence.map((e) => e.claim).join(' ');
    expect(claims).toMatch(/lower right moves that stayed still in the try before/);
    // Nothing is said about success, failure, or what the things are.
    expect(claims).not.toMatch(/fail|success|work(s|ed)\b|falls|wins/i);
  });
  it('makes no story out of tries that look the same', () => {
    const same = () => [...start, ...line(2.6, 10, 6, 6)];
    expect(findStories(material({ T_01: clip('T_01', same(), 6), T_02: clip('T_02', same(), 6) })).stories.every((s) => s.weak)).toBe(true);
  });
});
