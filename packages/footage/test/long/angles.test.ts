import { clipEnd, createProject, framesToSec, Project, type VideoClip } from '@cut/core';
import { expect, test } from 'vitest';
import { throughAngles } from '../../src/long/excerpt.ts';
import { readAll } from '../../src/long/scenes.ts';
import { planAngles } from '../../src/long/angles/master.ts';
import { replan } from '../../src/long/angles/switch.ts';
import { applyCleanup, insertMaster, planCleanup } from '../../src/long/master.ts';
import { cutByHand, longform, putBack, secondAt, setAngle, toAngle, type Angle, type AngleGroup } from '../../src/long/model.ts';
import { reels } from '../../src/material.ts';
import { analysis, asset, talk } from '../helpers.ts';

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
  for (const c of pics(p, id)) { expect(c.start).toBe(at); at = clipEnd(c); const a = g.angles.find((x) => x.assetId === c.assetId)!; 
    // The middle of the frame is what counts, so a picture is up to half a frame further than the beginning of the frame.
    for (const f of [c.start, at - 1]) { const ahead = c.sourceIn + framesToSec(f - c.start, s.fps) * c.speed - toAngle(a, secondAt(s, m, f)!); expect(ahead).toBeGreaterThan(-0.002); expect(ahead).toBeLessThan(framesToSec(0.5, s.fps) + 0.002); } }
  expect(at).toBe(s.duration);
}
test('all angles keep their sync through planning, cleaning up, choosing by hand and putting back', () => {
  const { p, id, r } = project(), m = () => longform(p).masters[id];
  inStep(p, id); expect(new Set(pics(p, id).map((c) => c.assetId)).size).toBeGreaterThan(1); expect(cutByHand(p.sequences[id], m())).toBe(false);
  expect(applyCleanup(p, id, 'tight', planCleanup(r, 'tight')).removed).toBeGreaterThan(1); inStep(p, id); expect(cutByHand(p.sequences[id], m())).toBe(false);
  replan(p, id); inStep(p, id);
  setAngle(p, id, 200, 330, 'b'); inStep(p, id); expect(pics(p, id).filter((c) => c.start < 330 && clipEnd(c) > 200).every((c) => c.assetId === 'b')).toBe(true); expect(cutByHand(p.sequences[id], m())).toBe(false);
  putBack(p, id, m().removals[1].id); inStep(p, id);
  // A new plan respects the choice, frame for frame, however often it is made.
  const chosen = () => { const s = p.sequences[id], o = longform(p).groups.grp.overrides[0]; return pics(p, id).filter((c) => c.assetId === 'b' && toSecond(s, c.start) >= o.from - 0.05 && toSecond(s, clipEnd(c) - 1) <= o.to).reduce((n, c) => n + c.duration, 0); }, toSecond = (s: Project['sequences'][string], f: number) => secondAt(s, m(), f)!;
  replan(p, id); const first = chosen(); expect(first).toBeGreaterThan(100); for (let i = 0; i < 3; i++) replan(p, id); expect(chosen()).toBe(first); inStep(p, id); expect(longform(p).groups.grp.overrides).toHaveLength(1);
  expect(Math.min(...pics(p, id).map((c) => c.duration))).toBeGreaterThan(5);
  expect(() => setAngle(p, id, 0, 40, 'c')).toThrow(/was not recording/);
  pics(p, id)[0].duration -= 3; expect(cutByHand(p.sequences[id], m())).toBe(true);
});

test('an excerpt takes the nearer camera at the same moment of the event, and leaves a frame with two people alone', () => {
  const { p, id } = project(), g = longform(p).groups.grp, like = pics(p, id)[0], face = (at: number, speaker: string) => ({ id: `p_${speaker}`, seen: 1, speaker, path: [{ t: 0, box: [at - 0.05, 0.3, 0.1, 0.2] as [number, number, number, number] }] });
  const read = readAll({ assets: p.assets, transcripts: p.transcripts, analyses: { a: analysis('a', { people: [face(0.25, 'h'), face(0.75, 'g')] }), b: analysis('b', { people: [] }), c: analysis('c', { people: [face(0.5, 'g')] }) }, brief: { exclude: [], topic: '', cleanup: 'light' } });
  const shot = (cid: string, start: number, crop: [number, number, number, number]): VideoClip => ({ ...structuredClone(like), id: cid, assetId: 'a', start, duration: 60, sourceIn: 20 + start / 25, speed: 1, crop, box: [1080, 1920], linkId: undefined } as VideoClip);
  const seq = structuredClone(p.sequences[id]); seq.tracks = [{ ...seq.tracks[0], clips: [shot('guest', 0, [0.6, 0, 0.3, 1]), shot('host', 60, [0.1, 0, 0.3, 1]), shot('both', 120, [0, 0, 1, 1])] }];
  g.angles[0].shows.g = 0.2; g.angles[2].shows.g = 0.5;
  expect(throughAngles(p, read, 'a', [seq])).toEqual(['c']);
  const [guest, host, both] = seq.tracks[0].clips as VideoClip[]; expect([guest, host, both].map((c) => c.assetId)).toEqual(['c', 'a', 'a']);
  for (const f of [0, 59]) expect(guest.sourceIn + (f / 25) * guest.speed).toBeCloseTo(toAngle(g.angles[2], 20 + (f + 0.5) / 25), 6);
});
test('whoever talks out of sight of the camera with the best sound is shown by the camera that has them', () => {
  const { p, id } = project(), g = longform(p).groups.grp, like = pics(p, id)[0], face = (speaker: string) => ({ id: `p_${speaker}`, seen: 1, speaker, path: [{ t: 0, box: [0.45, 0.3, 0.1, 0.2] as [number, number, number, number] }] });
  const read = readAll({ assets: p.assets, transcripts: p.transcripts, analyses: { a: analysis('a', { people: [face('g')] }), b: analysis('b', { people: [] }), c: analysis('c', { people: [face('h')] }) }, brief: { exclude: [], topic: '', cleanup: 'light' } }), lines = read.reels.get('a')!.lines;
  g.angles[0].shows = { g: 0.4 }; g.angles[2].shows = { h: 0.4 };
  const asked = lines.filter((l) => l.speaker === 'h')[2], answered = lines.filter((l) => l.speaker === 'g')[4], shot = (cid: string, start: number, l: typeof asked): VideoClip => ({ ...structuredClone(like), id: cid, assetId: 'a', start, duration: Math.round((l.t1 - l.t0) * 25), sourceIn: l.t0, speed: 1, crop: [0.3, 0, 0.3, 1], box: [1080, 1920], linkId: undefined } as VideoClip);
  const seq = structuredClone(p.sequences[id]); seq.tracks = [{ ...seq.tracks[0], clips: [shot('asks', 0, asked), shot('answers', 200, answered)] }];
  throughAngles(p, read, 'a', [seq]); expect(seq.tracks[0].clips.map((c) => (c as VideoClip).assetId)).toEqual(['c', 'a']);
});
