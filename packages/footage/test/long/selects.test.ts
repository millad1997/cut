import { describe, expect, test } from 'vitest';
import { chaptersOf } from '../../src/long/chapters.ts';
import { storyOf } from '../../src/long/excerpt.ts';
import type { SelectRequest } from '../../src/long/model.ts';
import { findSelects, topicWords } from '../../src/long/selects.ts';
import { readAll } from '../../src/long/scenes.ts';
import { planTale } from '../../src/long/tale.ts';
import { chronological, dateInName } from '../../src/long/when.ts';
import { reels, type Material } from '../../src/material.ts';
import { findStories } from '../../src/stories.ts';
import { analysis, asset, script, talk } from '../helpers.ts';

const TALK: [string, string, number?][] = [
  ['h', 'Today I am with Ines, who runs a small bakery.', 0.5], ['g', 'Hello there.', 0.4],
  ['h', 'Why do you open the shop at four in the morning?', 1.6], ['g', 'Because of the nurses. The hospital changes shift at five and nobody else sells breakfast.', 0.3], ['g', 'In the first year I opened at seven and threw away half my bread every single day.', 0.4], ['g', 'Now I sell out before the sun comes up.', 0.6],
  ['h', 'What is the worst thing that ever happened with a wedding cake?', 2.4], ['g', 'I delivered a wedding cake to the wrong wedding in the same street.', 0.4], ['g', 'Then the phone rang and it was the other bride.', 0.8], ['h', 'No!', 0.3], ['g', 'I ran back in, but the guests had already cut the cake.', 0.7], ['g', 'So I sent forty croissants and a very long apology.', 0.9],
  ['h', 'Did your business partner pay the money back?', 2.2], ['g', 'He still owes me three thousand euros for the oven and I have stopped asking him about it.', 0.4], ['g', 'You learn not to mix friendship with a loan, however small it is.', 0.6],
  ['h', 'Is your sister well again?', 2.2], ['g', 'She is, but please do not use that part.', 0.4],
];
const ask = (o: Partial<SelectRequest> = {}): SelectRequest => ({ count: 5, targetSec: [12, 40], exclude: [], avoid: [], assetIds: [], ...o });

describe('selects', () => {
  test('are complete passages with reasons, and fewer than asked for is explained', () => {
    const l = findSelects(readAll(talk(TALK)), ask());
    expect(l.items.length).toBeGreaterThanOrEqual(2); expect(l.items.length).toBeLessThan(5);
    const cake = l.items.find((s) => /wedding/.test(s.title))!; expect(cake.why.join(' ')).toMatch(/complete question/); expect(cake.pays).toMatch(/already cut|apology/); expect(cake.t1).toBeGreaterThan(cake.t0);
    expect(l.note[0]).toMatch(/You asked for 5\./); expect(l.note.join(' ')).toMatch(/What is missing|Left out/);
    expect(l.aside.some((a) => a.kind === 'asked')).toBe(true); expect([...l.items, ...l.bench].some((s) => /sister/.test(s.opens))).toBe(false);
  });
  test('a topic keeps out passages that never say its name', () => { expect(topicWords('money')).toContain('owes'); const l = findSelects(readAll(talk(TALK)), ask({ exclude: ['money'] })); expect([...l.items, ...l.bench].some((s) => /partner/.test(s.opens))).toBe(false); expect(l.aside.find((a) => a.why.includes('money'))!.kind).toBe('excluded'); });
  test('a marked stretch is never used', () => { const m = talk(TALK), l = reels(m)[0].lines, q = findSelects(readAll(m), ask({ avoid: [{ assetId: 'a', t0: l[6].t0, t1: l[7].t1 }] })); expect([...q.items, ...q.bench].some((s) => /wedding/.test(s.title))).toBe(false); });
  test('chapters begin at zero and carry somebody’s own words', () => { const r = reels(talk(TALK))[0], c = chaptersOf(r.lines, r.units, 100); expect(c[0].t).toBe(0); expect(c.length).toBeGreaterThanOrEqual(3); for (const x of c) expect(TALK.some(([, t]) => t.includes(x.title.replace(/\?$/, '').slice(4)))).toBe(true); });
});
describe('a select as a story', () => {
  const m = talk(TALK), all = findStories(m).stories, r = reels(m)[0], line = (re: RegExp) => r.lines.find((l) => re.test(l.text))!, s = findSelects(readAll(m), ask()).items.find((x) => /wedding/.test(x.title))!;
  test('untouched, it is the story that was found', () => { const { story } = storyOf(s, r, all); expect(story.beats.length).toBe(all.find((x) => x.key === s.key)!.beats.length); });
  test('a sentence that was cut off is gone, one that was added stays for certain', () => {
    const shorter = storyOf({ ...s, t1: line(/already cut/).t1 + 0.1 }, r, all).story; expect(shorter.beats.flatMap((b) => b.lines).at(-1)!.text).toMatch(/already cut/); expect(shorter.beats.some((b) => b.evidenceId === shorter.payoffId)).toBe(true);
    const longer = storyOf({ ...s, t0: line(/sun comes up/).t0 - 0.1 }, r, all).story; expect(longer.beats[0].lines[0].text).toMatch(/sun comes up/); expect(longer.beats[0].need).toBe(1); expect(longer.beats.every((b) => b.evidenceId)).toBe(true);
  });
});
describe('one story from several recordings', () => {
  const day = (id: string, lines: string[]) => ({ asset: asset(id, { transcriptId: `tr_${id}` }), transcript: script(id, lines.map((l, i) => ['v', l, i ? 1.3 : 0.4])), analysis: analysis(id) });
  const days = [
    day('clip_b', ['The floor of the boat is rotten and all of it has to come out.', 'I thought about selling the boat for one euro.', 'Then the neighbour came with a crowbar and helped me with the floor.']),
    day('clip_c', ['My name is Ada and yesterday I bought a boat for one euro.', 'The plan is to turn the boat into a library.', 'I had soup for lunch, by the way.']),
    day('clip_a', ['The library on the boat has been open for six hours.', 'In the end the children borrowed all the books and the neighbour reads at the front.']),
  ], m: Material = { assets: Object.fromEntries(days.map((d) => [d.asset.id, d.asset])), transcripts: Object.fromEntries(days.map((d) => [d.transcript.id, d.transcript])), analyses: Object.fromEntries(days.map((d) => [d.asset.id, d.analysis])), brief: { exclude: [], topic: '', cleanup: 'light' } };
  const when = { clip_b: { ms: Date.UTC(2026, 2, 14), basis: 'camera' as const }, clip_c: { ms: Date.UTC(2026, 2, 2), basis: 'camera' as const }, clip_a: { ms: Date.UTC(2026, 3, 18), basis: 'camera' as const } };
  test('begins on the first day, goes through the trouble, ends on the last day, and never jumps back', () => {
    const t = planTale(m, { targetSec: [18, 40] }, when), order = t.told.map((x) => x.block.reel.asset.id);
    expect(order[0]).toBe('clip_c'); expect(order.at(-1)).toBe('clip_a'); expect(order).toContain('clip_b'); expect(t.told[0].role).toBe('beginning'); expect(t.told.at(-1)!.role).toBe('end');
    const at = t.told.map((x) => when[x.block.reel.asset.id as keyof typeof when].ms * 1e3 + x.block.lines[0].t0); expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(t.told.some((x) => x.block.lines.some((l) => /soup/.test(l.text)))).toBe(false); expect(t.because).toMatch(/recording dates/); expect(t.thread).toContain('boat');
  });
  test('says so when there is too little for the length that was asked for', () => { expect(planTale(m, { targetSec: [120, 300] }, when).notes.join(' ')).toMatch(/did not fill the rest/); });
  test('dates are read from file names, and numbered names decide when there are none', () => { expect(dateInName('IMG_20260302_101500')).toBe(Date.UTC(2026, 2, 2, 10, 15)); expect(dateInName('take 12')).toBeNull(); const f = (n: string) => ({ asset: asset(n) }), r = chronological([f('DSC_0103'), f('DSC_0101')], { DSC_0103: { ms: 1, basis: 'file' }, DSC_0101: { ms: 5, basis: 'file' } }); expect(r.list.map((x) => x.asset.id)).toEqual(['DSC_0101', 'DSC_0103']); expect(r.because).toMatch(/numbers in the file names/); });
});
