import { expect, test } from 'vitest';
import { readAll, sceneStarts } from '../../src/long/scenes.ts';
import { findSelects } from '../../src/long/selects.ts';
import { reels } from '../../src/material.ts';
import { talk } from '../helpers.ts';

const part = (h: string, g: string, thing: string, off = false): [string, string, number?][] => [
  [h, `What do people get wrong about the old ${thing}?`, 2.6], [g, `They pour kitchen oil into the ${thing} and it turns to glue within a year.`, 0.4], [g, `So I tell everybody to leave the ${thing} alone and to check that it stands level.`, 0.5],
  [h, `What was the worst day you ever had with a ${thing}?`, 1.8], [g, `I dropped a ${thing} down four flights of stairs and the owner was standing at the bottom.`, 0.4], [g, 'She looked at the pieces and then she laughed so hard that she had to sit down.', 0.7], [g, 'I went back every Saturday for eleven months until it worked again.', 0.9],
  ...(off ? [[h, 'And your brother?', 1.6], [g, 'We do not speak any more, please leave that out.', 0.4]] as [string, string, number?][] : []),
];
const LINES = [...part('h1', 'g1', 'clock', true), ...part('h2', 'g2', 'piano'), ...part('h2', 'g3', 'bicycle')];

test('a second host and new guests are heard as conversations of their own', () => {
  const m = talk(LINES), r = reels(m)[0], starts = sceneStarts(r.lines).map((i) => r.lines[i].text);
  expect(starts).toEqual(['What do people get wrong about the old piano?', 'What do people get wrong about the old bicycle?']);
});
test('leaving out one answer does not take the rest of the conversation with it', () => {
  const read = readAll(talk(LINES)), l = findSelects(read, { count: 6, targetSec: [10, 40], exclude: [], avoid: [], assetIds: [] }), all = [...l.items, ...l.bench];
  for (const thing of ['clock', 'piano', 'bicycle']) expect(all.some((s) => s.opens.includes(thing) || s.pays.includes(thing) || s.title.includes(thing))).toBe(true);
  expect(all.some((s) => /brother/.test(s.opens))).toBe(false); expect(l.aside.filter((a) => a.kind === 'asked')).toHaveLength(1);
});
test('lines keep their place in the whole recording', () => {
  const m = talk(LINES), read = readAll(m), r = read.reels.get('a')!, words = m.transcripts.tr_a.words;
  r.lines.forEach((l, i) => { expect(l.index).toBe(i); expect(words[l.w0].t0).toBe(l.t0); expect(words[l.w1 - 1].t1).toBe(l.t1); });
  for (const s of read.stories) for (const l of s.beats.flatMap((b) => b.lines)) expect(r.lines[l.index]).toBe(l);
});
