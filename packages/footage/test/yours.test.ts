import { describe, expect, it } from 'vitest';
import { factsFrom, guardLine } from '@cut/director';
import { findStories } from '../src/stories.ts';
import { ideasFrom } from '../src/studio.ts';
import { readYours, shortest } from '../src/yours.ts';
import type { FootageAnalysis } from '../src/types.ts';
import { motionSpans } from '@cut/media';
import { analysis, asset, scan } from './helpers.ts';

describe('what the owner says silent clips show', () => {
  it.each([
    ['A marble run on the kitchen wall. The marble should hit the bell.', 'A marble run on the kitchen wall.', 'The marble should hit the bell.', 'Will the marble hit the bell?'],
    ['A marble run, and the last marble has to land in the cup!', 'A marble run.', 'The last marble has to land in the cup.', 'Will the last marble land in the cup?'],
    ['My sister is trying to flip a pancake', undefined, 'My sister is trying to flip a pancake.', undefined],
    ['Sourdough in my oven', 'Sourdough in my oven.', undefined, undefined],
    ['The door must not open.', undefined, 'The door must not open.', undefined],
  ])('%s', (text, what, goal, asks) => { const y = readYours(text)!; expect([y.what, y.goal, y.asks]).toEqual([what, goal, asks]); });
  it('takes nothing from an empty answer', () => { for (const s of [undefined, '', '  ', '...', '🎉']) expect(readYours(s)).toBeNull(); });
  it('keeps what is on screen short', () => { expect(shortest(20, 'This is far too long to read in a moment.', 'Short one.')).toBe('Short one.'); expect(shortest(30, 'A marble run in my kitchen, built over three weekends with my father.')).toBe('A marble run in my kitchen.'); expect(shortest(10, 'Nothing fits here.')).toBeUndefined(); });
});

describe('stories from silent clips', () => {
  const clip = (id: string, moves: [number, number, number, number][]): [string, FootageAnalysis] => { const v = scan(moves, 8); return [id, analysis(id, { durationSec: 8, sound: null, vision: v, motion: motionSpans(v) })]; };
  const run = (to: number): [number, number, number, number][] => Array.from({ length: to * 5 }, (_, i): [number, number, number, number] => [1 + i / 5, 2 + Math.floor(i / 2), 8, 120]);
  const material = (shows?: string) => ({ assets: { c1: asset('c1', { audio: undefined, name: 'DSC_1' }), c2: asset('c2', { audio: undefined, name: 'DSC_2' }) }, transcripts: {}, analyses: Object.fromEntries([clip('c1', run(3)), clip('c2', [...run(5), ...Array.from({ length: 8 }, (_, i): [number, number, number, number] => [6 + i / 5, 28, 3, 250])])]), brief: { exclude: [], topic: '', cleanup: 'light' as const, ...(shows && { shows }) } });
  const read = (shows?: string) => { const f = findStories(material(shows)), ev = Object.fromEntries(f.evidence.map((e) => [e.id, e])), s = f.stories[0]; return { f, s, idea: ideasFrom(s, ev)[0], facts: factsFrom(ideasFrom(s, ev)[0].evidence.map((id) => ev[id])) }; };
  it('work as before without an answer', () => {
    const { f, idea } = read(); expect(f.evidence.every((e) => e.basis === 'observed')).toBe(true); expect(idea.hook).toMatch(/tries|filmed|take/); expect(idea.shareLine).not.toMatch(/marble/);
  });
  it('open with the owner’s words, which the fact guard accepts because somebody said them', () => {
    const { f, s, idea, facts } = read('A marble run on the kitchen wall. The marble should hit the bell.');
    expect(idea.hook).toBe('Will the marble hit the bell?'); expect(idea.title).toBe('A marble run on the kitchen wall'); expect(idea.shareLine).toMatch(/^A marble run on the kitchen wall\. /);
    expect(f.evidence.filter((e) => e.basis === 'quoted')).toEqual([expect.objectContaining({ claim: expect.stringMatching(/^You said/) })]); expect(s.extra).toContain(f.evidence.find((e) => e.basis === 'quoted')!.id);
    expect(guardLine(idea.hook, facts).ok).toBe(true);
    // What should happen is not what happened. Nothing may say that it did.
    expect(guardLine('It worked. Success on the second try.', facts).ok).toBe(false);
    expect(JSON.stringify([idea.payoff, s.beats])).not.toMatch(/bell/);
  });
  it('another answer is another fact', () => { const id = (t: string) => read(t).f.evidence.find((e) => e.basis === 'quoted')!.id; expect(id('A marble run.')).not.toBe(id('A domino run.')); });
});
