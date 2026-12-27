import { describe, expect, it } from 'vitest';
import { readLines } from '../src/lines.ts';
import { findStories, punch } from '../src/stories.ts';
import { leans, parts, waysIn, type Entry } from '../src/ways-in.ts';
import { script, talk } from './helpers.ts';

const enter = (m: ReturnType<typeof talk>): Entry & { lines: string[] } => {
  const [s] = findStories(m).stories, beats = s.beats.filter((b) => !b.skip), lines = beats.flatMap((b) => b.lines), voices = new Set(lines.map((l) => l.speaker)).size, asked = voices > 1 ? s.beats.filter((b) => b.role === 'setup').flatMap((b) => b.lines) : [], paid = beats.find((b) => b.evidenceId === s.payoffId)!;
  const e = waysIn({ lines, asked, premise: asked.at(-1) ?? lines[0], paid, archetype: s.archetype, measure: (l) => l.reduce((n, x) => n + x.t1 - x.t0 + 0.1, 0.05), words: m.transcripts.tr_a.words, listener: voices > 1, worth: punch, needed: (l) => s.archetype === 'disagreement' && beats.some((b) => b.need === 1 && b.lines.includes(l)) })!;
  return { ...e, lines: lines.map((l) => l.text) };
};
const spoken = (w: Entry['ways'][number]) => [...(w.tease ? [w.tease] : []), ...w.lines].map((l) => l.text);

describe('ways into a story told in words', () => {
  const solo = talk([['s1', 'Last spring four of us bought one old boat.'], ['s1', 'It took nine weekends of sanding.'], ['s1', 'So now we share a calendar and a bucket of paint.', 0.6], ['s1', 'Watch what happens when I show Pim the bill.', 0.6], ['s1', 'Four hundred and twelve in sandpaper alone.', 1.2], ['s1', 'We launched her that evening.', 0.8], ['s1', 'Pim still has not paid.', 0.9]]);
  it('says what the body refers to in every opening, and never promises something it does not show next', () => {
    const e = enter(solo);
    expect(e.ways.length).toBeGreaterThanOrEqual(2);
    for (const w of e.ways) { expect(spoken(w)).toContain('Last spring four of us bought one old boat.'); expect(spoken(w).join(' ')).not.toMatch(/Watch what happens|has not paid/); }
    // The one that is posted by default repeats nothing and leaves nothing out.
    expect(e.ways[0].again).toBe(0); expect(e.ways[0].lines.map((l) => l.text)).toEqual(e.lines.slice(0, e.from));
  });
  it('fills one common length without freezing anybody', () => { const e = enter(solo); for (const w of e.ways) { expect(w.min).toBeLessThanOrEqual(e.seconds + 0.02); expect(w.max).toBeGreaterThanOrEqual(e.seconds - 0.02); } });
  it('starts each opening on different words', () => { const e = enter(solo), first = e.ways.map((w) => (w.written ?? w.tease ?? w.lines[0]).text); expect(new Set(first).size).toBe(first.length); expect(new Set(e.ways.map((w) => w.label)).size).toBe(e.ways.length); });
  it('leads a lesson with the advice, not with the request for it', () => {
    const e = enter(talk([['s1', 'Give me one tip for sharpening knives.'], ['s2', 'Most cooks press far too hard on the stone.', 0.5], ['s2', 'The edge folds over instead of getting thin.'], ['s2', 'Hold the blade at fifteen degrees and pull it towards you.'], ['s2', 'Then wipe it before you test the edge on paper.'], ['s1', 'Paper?', 0.4], ['s2', 'It never lies about a bad edge.', 0.4]]));
    expect(spoken(e.ways[0])[0]).toBe('Most cooks press far too hard on the stone.');
    for (const w of e.ways) expect(spoken(w)).toContain('Most cooks press far too hard on the stone.');
  });
  it('lets a claim be heard before anybody disagrees with it', () => {
    const e = enter(talk([['s1', 'I heard that cold water boils faster than hot water.'], ['s2', 'No, I completely disagree with that.', 0.6], ['s1', 'Really?', 0.3], ['s2', 'Hot water starts closer to boiling, so it gets there first.', 0.4], ['s2', 'What fools people is freezing, not boiling.', 0.4], ['s1', 'So I have been waiting for nothing.', 0.5], ['s2', 'You have been waiting for tea.', 0.4]]));
    if (e.from === 1) for (const w of e.ways) expect(w.lines.at(-1)!.text).toMatch(/cold water boils faster/);
    else for (const w of e.ways) expect(spoken(w).join(' ')).toMatch(/cold water.*disagree/);
  });
  it('knows which sentences lean on another, and which parts of one can stand alone', () => {
    const l = readLines(script('a', [['s1', 'It sank.'], ['s1', 'And they had already left.'], ['s1', 'And I walked home.'], ['s1', 'I set it up, everybody clapped, and I went home.']]));
    expect(l.map(leans)).toEqual([true, true, false, false]);
    expect(parts(l[3], script('a', [['s1', 'It sank.'], ['s1', 'And they had already left.'], ['s1', 'And I walked home.'], ['s1', 'I set it up, everybody clapped, and I went home.']]).words).map((x) => x.text)).toContain('Everybody clapped, and I went home.');
  });
});
