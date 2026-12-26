import { clipEnd, createProject, Project, type VideoClip } from '@cut/core';
import { expect, test } from 'vitest';
import { applyCleanup, insertMaster, planCleanup, planMaster } from '../../src/long/master.ts';
import { cutByHand, longform, putAllBack, putBack, takeOut } from '../../src/long/model.ts';
import { reels } from '../../src/material.ts';
import type { Insert, Story } from '../../src/stories.ts';
import type { FootageAnalysis } from '../../src/types.ts';
import { asset, talk } from '../helpers.ts';

const LINES: [string, string, number?][] = [
  ['h', 'Why do you open the bakery at four?'], ['g', 'Because um the nurses change shift at five.'], ['g', 'I threw away half of my bread that winter.'], ['g', 'Then one of them knocked on the window.'], ['h', 'What did she want from you so early?'], ['g', 'Something warm um for the road home.'],
  ['g', 'She came back with eleven colleagues.'], ['g', 'My oven only holds nine loaves.'], ['h', 'So how did you feed them all?'], ['g', 'We cut the last two in half.'], ['g', 'Nobody complained about the size.'], ['g', 'Now they have a key to the door.'],
].map(([who, line], i) => [who, line, i ? 1.9 : 0.5]);
type Box = [number, number, number, number];
const seat = (id: string, speaker: string, x: number) => ({ id, speaker, seen: 1, path: Array.from({ length: 80 }, (_, i) => ({ t: i, box: [x, 0.3, 0.09, 0.2] as Box })) });
function project(o: Partial<FootageAnalysis> = {}, people = [seat('p1', 'h', 0.2), seat('p2', 'g', 0.7)]) {
  const m = talk(LINES, { analysis: { people, ...o } }), p = createProject('t', {}, 'prj_test'), a = m.assets.a, r = reels(m)[0];
  p.assets = { ...m.assets, near: asset('near', { audio: undefined, video: { ...a.video!, durationSec: 6 } }) }; p.transcripts = m.transcripts;
  a.video!.durationSec = a.audio!.durationSec = Math.ceil(r.lines.at(-1)!.t1 + 2); a.video!.fps = 25;
  const id = insertMaster(p, planMaster(a, p.transcripts.tr_a, []), { shots: 'One picture all the way through.', sound: '' });
  return { p: Project.parse(p) as Project, id, r };
}
const pics = (p: Project, id: string) => p.sequences[id].tracks.find((t) => t.id === longform(p).masters[id].pictureTrack)!.clips as VideoClip[];
const covers = (p: Project, id: string) => p.sequences[id].tracks.find((t) => t.name === 'Cutaways')?.clips as VideoClip[] | undefined;
const bare = (p: Project, id: string) => JSON.stringify(p.sequences[id].tracks.map((t) => t.clips.map((c) => ({ start: c.start, duration: c.duration, crop: 'crop' in c ? c.crop : undefined, from: 'sourceIn' in c ? c.sourceIn : 0, text: 'text' in c ? c.text : '' }))));

test('after a tight cleanup every join inside a shot changes between wide and slightly closer, with everybody in the picture', () => {
  const { p, id, r } = project(), whole = bare(p, id);
  applyCleanup(p, id, 'tight', planCleanup(r, 'tight'));
  const c = pics(p, id);
  expect(c.length).toBeGreaterThan(8);
  c.forEach((x, i) => expect(!!x.crop, `piece ${i}`).toBe(i % 2 === 1));
  for (const x of c) if (x.crop) { const [l, t, w, h] = x.crop as Box; expect(w).toBeGreaterThanOrEqual(0.8); expect(w).toBeLessThan(0.92); expect(h).toBe(w); for (const f of [0.2, 0.7]) { expect(l).toBeLessThan(f); expect(l + w).toBeGreaterThan(f + 0.09); } expect(t).toBeLessThan(0.3); }
  expect(cutByHand(p.sequences[id], longform(p).masters[id])).toBe(false);
  // Everything put back is the recording as it was: no framing stays behind.
  putAllBack(p, id, longform(p).masters[id].removals.map((x) => x.id)); expect(bare(p, id) === whole).toBe(true);
});
test('the card says so, and says it no longer when everything is back', () => {
  const { p, id, r } = project(), says = () => p.cuts[0].direction.shots; applyCleanup(p, id, 'tight', planCleanup(r, 'tight')); expect(says()).toMatch(/slightly closer view/);
  applyCleanup(p, id, 'none', []); expect(says()).toBe('One picture all the way through.');
});
test('a join that is put back takes its framing along, and the others change places', () => {
  const { p, id, r } = project(); applyCleanup(p, id, 'tight', planCleanup(r, 'tight'));
  const before = pics(p, id).length, m = longform(p).masters[id], gone = m.removals[3];
  putBack(p, id, gone.id);
  const c = pics(p, id); expect(c).toHaveLength(before - 1); c.forEach((x, i) => expect(!!x.crop).toBe(i % 2 === 1));
  takeOut(p, id, [longform(p).masters[id].removals[3]]); pics(p, id).forEach((x, i) => expect(!!x.crop).toBe(i % 2 === 1)); expect(pics(p, id)).toHaveLength(before);
});
test('a light cleanup, and a framing somebody chose, are left alone', () => {
  const light = project(); applyCleanup(light.p, light.id, 'light', planCleanup(light.r, 'light')); expect(pics(light.p, light.id).length).toBeGreaterThan(1); expect(pics(light.p, light.id).some((c) => c.crop)).toBe(false);
  const { p, id, r } = project(); applyCleanup(p, id, 'tight', planCleanup(r, 'tight'));
  const own: Box = [0.5, 0.1, 0.4, 0.4]; pics(p, id)[4].crop = own; const at = pics(p, id)[4].sourceIn;
  putBack(p, id, longform(p).masters[id].removals.at(-1)!.id);
  expect(pics(p, id).find((c) => Math.abs(c.sourceIn - at) < 0.02)!.crop).toEqual(own);
  applyCleanup(p, id, 'light', planCleanup(r, 'light')); const kept = pics(p, id).filter((c) => c.crop); expect(kept.length).toBeGreaterThan(0); for (const c of kept) expect(c.crop).toEqual(own);
});
test('goes to whoever talks when both do not fit, cuts nobody in half, and stays wide where the shot changes', () => {
  const apart = project({}, [seat('p1', 'h', 0.02), seat('p2', 'g', 0.88)]); applyCleanup(apart.p, apart.id, 'tight', planCleanup(apart.r, 'tight'));
  const near = pics(apart.p, apart.id).filter((c) => c.crop); expect(near.length).toBeGreaterThan(2);
  for (const c of near) { const [l, , w] = c.crop as Box; for (const f of [0.02, 0.88]) expect(f >= l - 1e-6 && f + 0.09 <= l + w + 1e-6 || f + 0.09 <= l || f >= l + w).toBe(true); }
  // The camera changes in the middle: no framing made for the first shot is carried into the second one.
  const t = 30, two = project({ scenes: [{ t, score: 0.5 }] }); applyCleanup(two.p, two.id, 'tight', planCleanup(two.r, 'tight'));
  for (const c of pics(two.p, two.id)) if (c.crop) expect(c.sourceIn >= t - 0.05 || c.sourceIn + c.duration / 25 <= t + 0.1).toBe(true);
});
test('a nearer view of the same thing covers one join, and goes when that join is put back', () => {
  const { p, id, r } = project(), at = r.lines[5].t0, insert: Insert = { assetId: 'near', still: null, change: [1, 5], after: null, evidenceId: 'e', of: { assetId: 'a', t0: at, t1: at + 2 } }, story = { inserts: [insert], beats: [], assetIds: ['a'], payoffId: '' } as unknown as Story;
  applyCleanup(p, id, 'tight', planCleanup(r, 'tight', [story]));
  const [c, ...more] = covers(p, id)!; expect(more).toEqual([]); expect(c.assetId).toBe('near'); expect(c.duration).toBe(60);
  // The join lies under it.
  const join = pics(p, id).find((x) => x.start > c.start && x.start < clipEnd(c)); expect(join).toBeTruthy();
  const tracks = p.sequences[id].tracks.map((t) => t.name); expect(tracks.indexOf('Cutaways')).toBe(tracks.indexOf('Picture') + 1);
  expect(Project.parse(p)).toBeTruthy();
  const removal = longform(p).masters[id].removals.find((x) => x.soft?.cover)!; putBack(p, id, removal.id); expect(covers(p, id)).toBeUndefined();
});
