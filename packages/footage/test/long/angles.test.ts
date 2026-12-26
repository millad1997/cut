import { clipEnd, createProject, framesToSec, Project, type VideoClip } from '@cut/core';
import { expect, test } from 'vitest';
import { planAngles } from '../../src/long/angles/master.ts';
import { replan } from '../../src/long/angles/switch.ts';
import { applyCleanup, insertMaster, planCleanup } from '../../src/long/master.ts';
import { cutByHand, longform, putBack, secondAt, setAngle, toAngle, type Angle, type AngleGroup } from '../../src/long/model.ts';
import { reels } from '../../src/material.ts';
import { asset, talk } from '../helpers.ts';

const LINES: [string, string, number?][] = Array.from({ length: 14 }, (_, i) => [i % 3 ? 'g' : 'h', i % 3 ? 'And then I walked the whole way back along the river to find the other shoe.' : 'What did you do when the boat was gone?', i % 4 ? 0.5 : 2.4]);
function project() {
  const m = talk(LINES), p = createProject('t', {}, 'prj_t'), a = m.assets.a, end = Math.ceil(m.transcripts.tr_a.words.at(-1)!.t1 + 2); a.video!.durationSec = a.audio!.durationSec = end; a.video!.fps = 25;
  const angle = (assetId: string, o: Partial<Angle>): Angle => ({ assetId, label: assetId, offset: 0, rate: 1, errorMs: 0.2, confidence: 1, shows: {}, wide: false, sound: { floorDb: -60, voiceDb: -20, topHz: 9000, score: 1 }, ...o });
  p.assets = { a, b: { ...asset('b'), video: { ...a.video!, durationSec: end + 4 } }, c: { ...asset('c'), video: { ...a.video!, durationSec: end - 6 } } }; p.transcripts = m.transcripts;
  // b began 3.2 s earlier and runs slow; c began 4 s later and runs fast.
  const g: AngleGroup = { id: 'grp', name: 'a', refId: 'a', soundId: 'a', angles: [angle('a', { shows: { h: 0.4 } }), angle('b', { offset: 3.2, rate: 0.9999, shows: { h: 0.2, g: 0.2 }, wide: true }), angle('c', { offset: -4, rate: 1.0002, shows: { g: 0.4 } })], overrides: [], options: { minShot: 2, reactions: true } };
  p.settings.longform = { version: 1, selects: null, masters: {}, groups: { grp: g }, translations: {} };
  const id = insertMaster(p, planAngles(p, g, []), { shots: '', sound: '' }); replan(p, id);
  return { p: Project.parse(p) as Project, id, r: reels(m)[0] };
}
const pics = (p: Project, id: string) => p.sequences[id].tracks.find((t) => t.id === longform(p).masters[id].pictureTrack)!.clips as VideoClip[];
/** Every picture shows the second of the event that is heard under it, on the camera's own clock. */
function inStep(p: Project, id: string): void {
  const s = p.sequences[id], m = longform(p).masters[id], g = longform(p).groups.grp; let at = 0;
  for (const c of pics(p, id)) { expect(c.start).toBe(at); at = clipEnd(c); const a = g.angles.find((x) => x.assetId === c.assetId)!; for (const f of [c.start, at - 1]) expect(Math.abs(c.sourceIn + framesToSec(f - c.start, s.fps) * c.speed - toAngle(a, secondAt(s, m, f)!))).toBeLessThan(0.002); }
  expect(at).toBe(s.duration);
}
test('all angles keep their sync through planning, cleaning up, choosing by hand and putting back', () => {
  const { p, id, r } = project(), m = () => longform(p).masters[id];
  inStep(p, id); expect(new Set(pics(p, id).map((c) => c.assetId)).size).toBeGreaterThan(1); expect(cutByHand(p.sequences[id], m())).toBe(false);
  expect(applyCleanup(p, id, 'tight', planCleanup(r, 'tight')).removed).toBeGreaterThan(1); inStep(p, id); expect(cutByHand(p.sequences[id], m())).toBe(false);
  replan(p, id); inStep(p, id);
  setAngle(p, id, 200, 330, 'b'); inStep(p, id); expect(pics(p, id).filter((c) => c.start < 330 && clipEnd(c) > 200).every((c) => c.assetId === 'b')).toBe(true); expect(cutByHand(p.sequences[id], m())).toBe(false);
  putBack(p, id, m().removals[1].id); inStep(p, id);
  // A new plan respects the choice.
  replan(p, id); inStep(p, id); expect(longform(p).groups.grp.overrides).toHaveLength(1);
  expect(() => setAngle(p, id, 0, 40, 'c')).toThrow(/was not recording/);
  pics(p, id)[0].duration -= 3; expect(cutByHand(p.sequences[id], m())).toBe(true);
});
