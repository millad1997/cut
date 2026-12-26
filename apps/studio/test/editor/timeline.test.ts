import { AudioClip, CaptionClip, clipEnd, createProject, edit, makeSequence, makeTrack, SequenceClip, SynthClip, VideoClip, type Clip, type Project, type Sequence } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { moveClips, onTimeline, remove, retime, roll, slip, split, trim } from '../../src/editor/logic/timeline.ts';

const T = { x: 0, y: 0 };
const video = (id: string, start: number, duration: number, o = {}) => VideoClip.parse({ kind: 'video', id, start, duration, assetId: 'a', sourceIn: 1, box: [10, 10], transform: T, linkId: `l${id}`, ...o });
const sound = (id: string, start: number, duration: number, o = {}) => AudioClip.parse({ kind: 'audio', id: `${id}s`, start, duration, assetId: 'a', sourceIn: 1, linkId: `l${id}`, bus: 'source', ...o });
const bed = (duration: number, o = {}) => SynthClip.parse({ kind: 'synth', id: 'bed', start: 0, duration, generator: 'bed', bus: 'music', params: { style: 'pocket' }, fadeOut: 10, ...o });
function project(): Project {
  const p = createProject('t');
  p.assets.a = { id: 'a', kind: 'video', name: 'a', origin: 'import', file: { path: '/a', scope: 'original' }, video: { width: 10, height: 10, rotation: 0, durationSec: 10, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 10, startSec: 0 }, derived: {}, offline: false, rights: { provenance: '', allowed: {} }, tags: [], testAsset: false, meta: {} };
  p.sequences.s = makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 90, tracks: [
    makeTrack('visual', 'V1', [video('x', 0, 30), video('y', 30, 30, { sourceIn: 4 }), video('z', 60, 30, { sourceIn: 6 })]),
    makeTrack('visual', 'V2'), makeTrack('caption', 'C', [CaptionClip.parse({ kind: 'caption', id: 'c', start: 20, duration: 30, text: 'one two three', words: [{ f0: 0, f1: 9, text: 'one' }, { f0: 10, f1: 19, text: 'two' }, { f0: 20, f1: 29, text: 'three' }] })]),
    makeTrack('audio', 'A1', [sound('x', 0, 30), sound('y', 30, 30, { sourceIn: 4 }), sound('z', 60, 30, { sourceIn: 6 })]), makeTrack('audio', 'M', [bed(90)]),
  ] });
  return p;
}
const run = (p: Project, recipe: (s: Sequence, p: Project) => void, ripple = false) => { const r = edit(p, 't', onTimeline('s', recipe, { ripple })); return { p: r.project, s: r.project.sequences.s, patches: r.change.patches }; };
const clip = <K extends Clip['kind']>(s: Sequence, id: string) => s.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as Extract<Clip, { kind: K }>;

describe('editing a timeline', () => {
  it('moves a selection and its sound together, without the pieces overwriting each other', () => {
    const { s } = run(project(), (q) => moveClips(q, ['x', 'y'], { delta: 15 }));
    expect(['x', 'y', 'xs', 'ys'].map((id) => clip(s, id).start)).toEqual([15, 45, 15, 45]);
    expect(clip<'video'>(s, 'z')).toMatchObject({ start: 75, duration: 15, sourceIn: 6.5 });
  });
  it('changes track for the picture only', () => {
    const { s } = run(project(), (q) => moveClips(q, ['y'], { delta: 0, lanes: 5, laneKind: 'visual' }));
    expect(s.tracks[1].clips.map((c) => c.id)).toEqual(['y']);
    expect(s.tracks[3].clips.map((c) => c.id)).toContain('ys');
  });
  it('stops a trim where the recording ends', () => {
    const { s } = run(project(), (q, p) => trim(q, p, 'z', 'out', 500));
    expect(clip(s, 'z').duration).toBe(120); // 10 s of source from second 6
    expect(s.duration).toBe(180);
  });
  it('refuses to let a slip run past either end', () => {
    expect(clip<'video'>(run(project(), (q, p) => slip(q, p, 'z', 50)).s, 'z').sourceIn).toBeCloseTo(9);
    expect(clip<'video'>(run(project(), (q, p) => slip(q, p, 'x', -50)).s, 'x').sourceIn).toBe(0);
  });
  it('rolls picture and sound at the same edit point', () => {
    const { s } = run(project(), (q, p) => roll(q, p, 'x', 'y', 6));
    for (const [l, r] of [['x', 'y'], ['xs', 'ys']]) { expect(clip(s, l).duration).toBe(36); expect(clip(s, r).start).toBe(36); }
    expect(clip<'video'>(s, 'y').sourceIn).toBeCloseTo(4.2);
  });
  it('shortens a bed under a ripple instead of cutting it, and keeps its fade', () => {
    const { s } = run(project(), (q) => remove(q, ['y'], true), true);
    expect(s.tracks[4].clips).toHaveLength(1);
    expect(clip<'synth'>(s, 'bed')).toMatchObject({ duration: 60, fadeOut: 10, params: { style: 'pocket' } });
    expect(s.duration).toBe(60);
    expect(clip<'caption'>(s, 'c').text).toBe('one');
  });
  it('keeps a split sound playing where it was', () => {
    const { s } = run(project(), (q) => split(q, ['bed'], 30));
    expect(s.tracks[4].clips.map((c) => c.kind === 'synth' && [c.start, c.params.offset, c.params.length])).toEqual([[0, undefined, 3], [30, 1, 3]]);
    expect(JSON.stringify(s)).not.toContain('__piece');
  });
  it('leaves no trace of its bookkeeping when nothing changed', () => {
    expect(run(project(), () => undefined, true).patches).toEqual([]);
  });
  it('slows a clip down without covering the next one, or pushes it along when rippling', () => {
    expect(clip(run(project(), (q, p) => retime(q, p, 'x', 0.5, false)).s, 'x').duration).toBe(30);
    const { s } = run(project(), (q, p) => retime(q, p, 'x', 0.5, true), true);
    expect([clip(s, 'x').duration, clip(s, 'xs').duration, clip(s, 'y').start]).toEqual([60, 60, 60]);
  });
  it('protects the handoff', () => {
    const p = project();
    p.sequences.o = makeSequence({ id: 'o', name: 'o', width: 10, height: 10, duration: 30, role: 'opening', tracks: [makeTrack('visual', 'V', [video('q', 0, 30)])] });
    p.sequences.s.tracks[1].clips = [SequenceClip.parse({ kind: 'sequence', id: 'open', start: 0, duration: 30, sequenceId: 'o', box: [10, 10], transform: T })];
    p.sequences.s.openings = { handoff: 30, clipId: 'open', active: 'v', variants: [{ id: 'v', label: 'A', hypothesis: '', sequenceId: 'o' }] };
    expect(() => run(p, (q, d) => trim(q, d, 'open', 'out', -5))).toThrow(/handoff/);
    expect(() => run(p, (q) => remove(q, ['x'], true), true)).toThrow(/handoff/);
    expect(run(p, (q) => remove(q, ['y'], true), true).s.openings!.handoff).toBe(30);
    const inside = edit(p, 't', onTimeline('o', (q, d) => trim(q, d, 'q', 'out', -10))).project;
    expect(inside.sequences.o.duration).toBe(30);
  });
  it('honours locks on music, words and framing separately', () => {
    const p = project();
    p.sequences.s.locks = [{ id: 'k', from: 0, to: 90, trackIds: [], what: ['music'], reason: 'approved' }];
    expect(() => run(p, (q, d) => trim(q, d, 'bed', 'out', -5))).toThrow(/approved/);
    expect(clipEnd(clip(run(p, (q, d) => trim(q, d, 'z', 'out', -5)).s, 'z'))).toBe(85);
  });
});

describe('trimming next to a lock', () => {
  it('only needs the stretch the edge passes over to be free', () => {
    const p = project();
    p.sequences.s.locks = [{ id: 'k', from: 60, to: 90, trackIds: [], what: ['trims'], reason: 'approved' }];
    expect(clip(run(p, (q, d) => trim(q, d, 'y', 'in', 10)).s, 'y')).toMatchObject({ start: 40, duration: 20 });
    expect(() => run(p, (q, d) => trim(q, d, 'z', 'out', -5))).toThrow(/approved/);
    expect(() => run(p, (q, d) => trim(q, d, 'x', 'out', -5, { ripple: true }), true)).toThrow(/approved/);
  });
  it('makes a J cut when only the sound is trimmed', () => {
    const { s } = run(project(), (q, d) => { trim(q, d, 'xs', 'out', -8, { solo: true }); trim(q, d, 'ys', 'in', -8, { solo: true }); });
    expect([clip(s, 'y').start, clip(s, 'ys').start, clip<'audio'>(s, 'ys').sourceIn]).toEqual([30, 22, 4 - 8 / 30]);
  });
  it('trims the start of a generated sound without restarting it', () => {
    expect(clip<'synth'>(run(project(), (q, d) => trim(q, d, 'bed', 'in', 30)).s, 'bed').params).toMatchObject({ offset: 1, length: 3 });
  });
});

describe('comments on the timeline', () => {
  const note = (p: Project, frame: number) => { p.comments.push({ id: `n${frame}`, sequenceId: 's', frame, text: 'x', createdAt: '', resolved: false }); return p; };
  it('stay with their moment when time is taken out before them', () => {
    const p = note(note(project(), 70), 10);
    expect(run(p, (q) => remove(q, ['y'], true), true).p.comments.map((c) => c.frame)).toEqual([40, 10]);
    // The moment itself moved into the second half of a cut shot.
    const q = note(project(), 50);
    expect(run(q, (s) => { split(s, ['y'], 40); const right = split(s, ['y'], 34)[0]; remove(s, [right], true); }, true).p.comments[0].frame).toBe(44);
  });
  it('stay where they are when nothing ripples, and inside the cut when their shot is gone', () => {
    expect(run(note(project(), 70), (q) => moveClips(q, ['z'], { delta: 20 })).p.comments[0].frame).toBe(70);
    expect(run(note(project(), 89), (q) => remove(q, ['z'], true), true).p.comments[0].frame).toBe(59);
  });
});
