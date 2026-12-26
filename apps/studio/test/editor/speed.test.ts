import { AudioClip, CaptionClip, CaptureClip, createProject, edit, makeSequence, makeTrack, mapTime, sourceTimeAt, SynthClip, VideoClip, type Clip, type Project } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { freezeAt, moveJoin, paceStretch, rampJoin, removeJoin, retimeMap, splitSpeed, stretches } from '../../src/editor/logic/speed.ts';
import { onTimeline } from '../../src/editor/logic/timeline.ts';

const T = { x: 5, y: 5 }, even = [{ f: 0, s: 2 }, { f: 60, s: 4 }], fps30 = { num: 30, den: 1 };
describe('speed along a clip', () => {
  it('splits, paces, moves and joins stretches', () => {
    const two = splitSpeed(even, 30).map;
    expect(two).toEqual([{ f: 0, s: 2 }, { f: 30, s: 3 }, { f: 60, s: 4 }]);
    const slow = paceStretch(two, 1, 0.5, 30);
    expect(slow).toEqual({ grow: 30, map: [{ f: 0, s: 2 }, { f: 30, s: 3 }, { f: 90, s: 4 }] });
    expect(stretches(slow.map, 30).map((x) => x.speed)).toEqual([1, 0.5]);
    expect(stretches(moveJoin(two, 1, 20).map, 30).map((x) => Number(x.speed.toFixed(2)))).toEqual([1.5, 0.75]);
    expect(removeJoin(two, 1).map).toEqual(even);
    expect(splitSpeed(even, 1).map).toBe(even);
  });
  it('holds a moment and goes on from it', () => {
    const { map, grow } = freezeAt(even, 30, 15);
    expect(grow).toBe(15);
    expect([mapTime(map, 30), mapTime(map, 44), mapTime(map, 45), mapTime(map, 75)]).toEqual([3, 3, 3, 4]);
  });
  it('eases a jump in speed without moving anything outside the ramp', () => {
    const hard = paceStretch(splitSpeed(even, 30).map, 1, 0.25, 30).map, { map } = rampJoin(hard, 1, 20, 30), v = stretches(map, 30).map((x) => x.speed);
    for (const f of [0, 10, 20, 40, 100, 150]) expect(mapTime(map, f)).toBeCloseTo(mapTime(hard, f), 6);
    expect(v.every((x, i) => !i || x <= v[i - 1] + 1e-6)).toBe(true);
    expect(v.length).toBeGreaterThan(5);
  });
});

function project(): Project {
  const p = createProject('t');
  p.sequences.s = makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 120, tracks: [
    makeTrack('visual', 'V', [VideoClip.parse({ kind: 'video', id: 'v', start: 0, duration: 60, assetId: 'a', sourceIn: 2, box: [10, 10], transform: T, linkId: 'l', crop: { keys: [{ f: 0, v: [0, 0, 1, 1] }, { f: 45, v: [0.2, 0, 0.5, 1] }] } }), CaptureClip.parse({ kind: 'capture', id: 'page', start: 60, duration: 60, captureId: 'c', timeMap: [{ f: 0, s: 0 }, { f: 60, s: 2 }], box: [10, 10], transform: T, view: { keys: [{ f: 0, v: [1, 1, 10] }, { f: 30, v: [1, 1, 5] }] }, highlights: [{ style: 'ring', color: '#fff', from: 30, to: 45 }] })]),
    makeTrack('caption', 'C', [CaptionClip.parse({ kind: 'caption', id: 'c', start: 40, duration: 10, text: 'late words', words: [{ f0: 0, f1: 4, text: 'late' }, { f0: 5, f1: 10, text: 'words' }] })]),
    makeTrack('audio', 'A', [AudioClip.parse({ kind: 'audio', id: 'vs', start: 0, duration: 60, assetId: 'a', sourceIn: 2, linkId: 'l', bus: 'source' })]),
    makeTrack('audio', 'FX', [SynthClip.parse({ kind: 'synth', id: 'tap', start: 90, duration: 6, generator: 'tap', bus: 'sfx' })]),
    makeTrack('audio', 'M', [SynthClip.parse({ kind: 'synth', id: 'bed', start: 0, duration: 120, generator: 'bed', bus: 'music' })]),
  ] });
  return p;
}
const run = (id: string, fn: Parameters<typeof retimeMap>[2], ripple: boolean) => edit(project(), 't', onTimeline('s', (s) => retimeMap(s, id, fn, ripple), { ripple })).project.sequences.s;
const clip = <K extends Clip['kind']>(s: Project['sequences'][string], id: string) => s.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as Extract<Clip, { kind: K }>;

describe('retiming a clip on the timeline', () => {
  const slowEnd = (map: typeof even) => paceStretch(splitSpeed(map, 30).map, 1, 0.5, 30);
  it('takes the sound, the framing and the subtitles along, and pushes the rest', () => {
    const s = run('v', slowEnd, true), v = clip<'video'>(s, 'v'), a = clip<'audio'>(s, 'vs'), c = clip<'caption'>(s, 'c');
    expect([v.duration, a.duration, clip(s, 'page').start, clip(s, 'tap').start, s.duration]).toEqual([90, 90, 90, 120, 150]);
    for (const f of [0, 29, 30, 60, 89]) expect(sourceTimeAt(a, f, fps30)).toBeCloseTo(sourceTimeAt(v, f, fps30));
    expect((v.crop as { keys: { f: number }[] }).keys.map((k) => k.f)).toEqual([0, 60]);
    expect([c.start, c.duration, c.words.map((w) => [w.f0, w.f1])]).toEqual([50, 20, [[0, 8], [10, 20]]]);
    expect(s.tracks[4].clips).toHaveLength(1);
  });
  it('stops at its neighbour when nothing may move', () => {
    const s = run('v', slowEnd, false);
    expect([clip(s, 'v').duration, clip(s, 'page').start, s.duration]).toEqual([60, 60, 120]);
  });
  it('keeps taps, camera and highlights on the moment they belong to', () => {
    const s = run('page', (map) => paceStretch(splitSpeed(map, 20).map, 0, 2, 30), true), c = clip<'capture'>(s, 'page');
    expect([c.duration, s.duration]).toEqual([50, 110]);
    expect((c.view as { keys: { f: number }[] }).keys.map((k) => k.f)).toEqual([0, 20]);
    expect([c.highlights[0].from, c.highlights[0].to, clip(s, 'tap').start]).toEqual([20, 35, 80]);
  });
  it('goes back to one plain speed when only one is left', () => {
    const s = run('v', (map) => ({ map: removeJoin(splitSpeed(map, 30).map, 1).map, grow: 0 }), false);
    expect(clip<'video'>(s, 'v')).toMatchObject({ sourceIn: 2, speed: 1 });
    expect(clip<'video'>(s, 'v').timeMap).toBeUndefined();
  });
});
