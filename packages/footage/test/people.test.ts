import { describe, expect, it } from 'vitest';
import type { FaceTrack } from '@cut/media';
import { faceAt, followFaces, matchVoices, unseen, voiceOf } from '../src/people.ts';
import type { Person } from '../src/types.ts';
import { scan } from './helpers.ts';

type Box = [number, number, number, number];
const person = (id: string, box: Box): Person => ({ id, seen: 1, path: [{ t: 0, box }, { t: 200, box }] });

describe('whose face belongs to which voice', () => {
  // A host on the left who asks for ten seconds in every forty, and a guest on the right. Mouths move while they talk.
  const host: Box = [0.2, 0.2, 0.1, 0.2], guest: Box = [0.7, 0.2, 0.1, 0.2], turns = new Map<string, [number, number][]>();
  const s1: [number, number][] = [], s2: [number, number][] = [], moves: [number, number, number, number][] = [];
  for (let t = 0; t < 200; t += 40) { s1.push([t, t + 10]); s2.push([t + 11, t + 39]); }
  // Seconds as whole fifths, column and row of the mouth, strength.
  for (const [a, z] of s1) for (let t = a; t < z; t += 0.2) moves.push([t + 0.01, 7, 6, 60]);
  for (const [a, z] of s2) for (let t = a; t < z; t += 0.2) moves.push([t + 0.01, 23, 6, 60]);
  // The host nods hard for a second and a half: that is where speaker separation thinks it has heard somebody else.
  for (let t = 100; t < 101.4; t += 0.2) moves.push([t + 0.01, 7, 6, 255]);
  const s = scan(moves, 200);
  turns.set('s1', s1); turns.set('s2', s2);
  it('finds host and guest', () => { expect(matchVoices([person('p1', host), person('p2', guest)], turns, s).map((p) => p.speaker)).toEqual(['s1', 's2']); });
  it('does not give a face to a voice that says one thing in three minutes', () => {
    const with3 = new Map([...turns, ['s3', [[100, 101.5]] as [number, number][]]]);
    expect(matchVoices([person('p1', host), person('p2', guest)], with3, s).map((p) => p.speaker)).toEqual(['s1', 's2']);
  });
});

it('finds the voice of every guest who sits down in the same chair', () => {
  // Three conversations of a minute and a half, one host on the left, three guests in turn on the right.
  const host: Box = [0.2, 0.2, 0.1, 0.2], chair: Box = [0.7, 0.2, 0.1, 0.2], turns = new Map<string, [number, number][]>([['h', []], ['g1', []], ['g2', []], ['g3', []]]), moves: [number, number, number, number][] = [];
  for (let t = 0; t < 270; t += 15) { turns.get('h')!.push([t, t + 5]); turns.get(`g${1 + Math.floor(t / 90)}`)!.push([t + 5.5, t + 14.5]); for (let k = 0; k < 75; k++) moves.push([t + k / 5 + 0.01, k < 25 ? 7 : 23, 6, 60]); }
  const people = matchVoices([person('p1', host), { ...person('p2', chair) }].map((p) => ({ ...p, path: [{ t: 0, box: p.path[0].box }, { t: 100, box: p.path[0].box }, { t: 260, box: p.path[0].box }] })), turns, scan(moves, 270), [{ t: 90 }, { t: 180 }]);
  expect(people[0]).toMatchObject({ speaker: 'h' }); expect(people[0].voices).toBeUndefined();
  expect([30, 100, 200, 269.9].map((t) => voiceOf(people[1], t))).toEqual(['g1', 'g2', 'g3', 'g3']);
  // Quick cutting says nothing about who sits where, so then the recording is matched as a whole.
  expect(matchVoices([person('p1', host), person('p2', chair)], turns, scan(moves, 270), Array.from({ length: 50 }, (_, i) => ({ t: i * 5 + 3 }))).every((p) => !p.voices)).toBe(true);
});

describe('faces from looks that are far apart', () => {
  const at = (x: number): FaceTrack['faces'][number]['faces'] => [{ box: [x, 0.3, 0.1, 0.2], score: 0.9 }];
  it('takes a face to be there between two looks that agree, and not where a look did not find it', () => {
    const [p] = followFaces({ faces: [{ t: 0, faces: at(0.4) }, { t: 6, faces: at(0.4) }, { t: 12, faces: at(0.42) }, { t: 18, faces: [] }, { t: 22, faces: at(0.42) }] });
    expect(unseen(p, 3)).toBeLessThan(1.5); expect(unseen(p, 9)).toBeLessThan(1.5); expect(unseen(p, 17.9)).toBeGreaterThan(2);
    expect(faceAt(p, 9)[0]).toBeCloseTo(0.41, 2);
    expect(p.seen).toBeCloseTo(17 / 22, 1);
  });
  it('does not lose somebody because one hard moment was looked at many times', () => {
    const f = (score: number) => [{ box: [0.4, 0.3, 0.1, 0.2] as Box, score }], calm = Array.from({ length: 20 }, (_, i) => ({ t: i * 6, faces: f(0.8) })), walk = Array.from({ length: 48 }, (_, i) => ({ t: 60.1 + i / 8, faces: f(0.6) }));
    expect(followFaces({ faces: [...calm, ...walk].sort((a, b) => a.t - b.t) })).toHaveLength(1);
  });
  it('leaves an even track as it was', () => {
    const [p] = followFaces({ faces: Array.from({ length: 10 }, (_, i) => ({ t: i / 2, faces: i < 8 ? at(0.4) : [] })) });
    expect(p.path).toHaveLength(8); expect(p.seen).toBe(0.8);
  });
});
