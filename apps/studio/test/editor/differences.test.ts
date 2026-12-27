import { AudioClip, activateOpening, CaptionClip, createProject, edit, makeSequence, makeTrack, SequenceClip, SynthClip, TextClip, VideoClip, type Project } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { onTimeline, remove, retime, slip, split, trim } from '../../src/editor/logic/timeline.ts';
import { differences, sameMoment } from '../../src/editor/logic/differences.ts';

const T = { x: 5, y: 5 };
const shot = (id: string, start: number, sourceIn: number) => VideoClip.parse({ kind: 'video', id, name: id, start, duration: 30, assetId: 'a', sourceIn, box: [10, 10], transform: T, linkId: `l${id}` });
const sound = (id: string, start: number, sourceIn: number) => AudioClip.parse({ kind: 'audio', id: `${id}s`, name: id, start, duration: 30, assetId: 'a', sourceIn, linkId: `l${id}`, bus: 'source' });
function project(): Project {
  const p = createProject('t');
  p.assets.a = { id: 'a', kind: 'video', name: 'a', origin: 'import', file: { path: '/a', scope: 'original' }, video: { width: 10, height: 10, rotation: 0, durationSec: 20, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 20, startSec: 0 }, derived: {}, offline: false, rights: { provenance: '', allowed: {} }, tags: [], testAsset: false, meta: {} };
  for (const [id, text] of [['o1', 'First'], ['o2', 'Second']]) p.sequences[id] = makeSequence({ id, name: text, width: 10, height: 10, duration: 30, role: 'opening', tracks: [makeTrack('visual', 'V', [TextClip.parse({ kind: 'text', id: `${id}t`, start: 0, duration: 30, text, style: { family: 'Inter', size: 4 }, maxWidth: 10, transform: T })])] });
  p.sequences.s = { ...makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 120, tracks: [
    makeTrack('visual', 'Opening', [SequenceClip.parse({ kind: 'sequence', id: 'open', name: 'Opening', start: 0, duration: 30, sequenceId: 'o1', box: [10, 10], transform: T })]),
    makeTrack('visual', 'Shots', [shot('one', 30, 1), shot('two', 60, 5), shot('three', 90, 9)]),
    makeTrack('caption', 'Subtitles', [CaptionClip.parse({ kind: 'caption', id: 'c', start: 95, duration: 20, text: 'one more thing' })]),
    makeTrack('audio', 'Sound', [sound('one', 30, 1), sound('two', 60, 5), sound('three', 90, 9)]),
    makeTrack('audio', 'Music', [SynthClip.parse({ kind: 'synth', id: 'bed', name: 'Bed', start: 0, duration: 120, generator: 'bed', bus: 'music', gain: -8 })]),
  ] }), openings: { handoff: 30, clipId: 'open', active: 'v1', variants: [{ id: 'v1', label: 'First', hypothesis: '', sequenceId: 'o1' }, { id: 'v2', label: 'Second', hypothesis: '', sequenceId: 'o2' }] } };
  return p;
}
const run = (p: Project, recipe: Parameters<typeof onTimeline>[1], ripple = false) => edit(p, 't', onTimeline('s', recipe, { ripple })).project;
const told = (a: Project, b: Project) => differences(a, b, 's').map((d) => [d.text, d.now, d.then]);

describe('what changed between two versions', () => {
  it('says nothing about nothing', () => { const p = project(); expect(differences(p, structuredClone(p), 's')).toEqual([]); });
  it('tells time taken out once, not once per clip behind it', () => {
    const p = project(), q = run(p, (s, d) => trim(s, d, 'two', 'out', -9, { ripple: true }), true);
    expect(told(p, q)).toEqual([['0.3 s taken out', 81, 81]]);
  });
  it('tells a cut in the middle of a shot at the join', () => {
    const p = project(), q = run(p, (s) => { split(s, ['two'], 66); const [, b] = [split(s, ['two'], 66), s.tracks[1].clips[2]]; split(s, [b.id], 75); remove(s, [b.id], true); }, true);
    expect(told(p, q)).toEqual([['0.3 s taken out', 66, 66]]);
  });
  it('names a removed shot instead of counting its length', () => {
    const p = project(), q = run(p, (s) => remove(s, ['two'], true), true);
    expect(told(p, q)).toEqual([['“two” removed', 60, 60]]);
  });
  it('tells a slip, a new speed, a level, new words and a style apart', () => {
    const p = project();
    expect(told(p, run(p, (s, d) => slip(s, d, 'three', 1)))).toEqual([['“three” shows a different part of its recording', 90, 90]]);
    expect(told(p, run(p, (s, d) => retime(s, d, 'three', 2, true), true)).map((x) => x[0])).toContain('Speed of “three”');
    const q = edit(p, 't', (d) => { const t = d.sequences.s.tracks; (t[4].clips[0] as { gain: number }).gain = -12; (t[2].clips[0] as { text: string }).text = 'one last thing'; t[2].captionY = 7; d.sequences.s.buses[0].gain = 2; }).project;
    expect(told(p, q).map((x) => x[0]).sort()).toEqual(['Subtitle position', 'Voice from 0 dB to +2 dB', '“Bed” from −8 dB to −12 dB', '“one more thing” is now “one last thing”']);
  });
  it('does not mistake a trimmed start for new movement', () => {
    const p = edit(project(), 't', (d) => { (d.sequences.s.tracks[1].clips[2] as { transform: { scale: unknown } }).transform.scale = { keys: [{ f: 5, v: 1 }, { f: 25, v: 2 }] }; }).project;
    expect(told(p, run(p, (s, d) => trim(s, d, 'three', 'in', 4))).filter((x) => /movement/.test(String(x[0])))).toEqual([]);
    const later = run(p, (s, d) => { trim(s, d, 'one', 'out', -9, { ripple: true }); trim(s, d, 'three', 'in', 4, { ripple: true }); }, true);
    expect(told(p, later).filter((x) => /movement/.test(String(x[0])))).toEqual([]);
    const moved = edit(p, 't', (d) => { (d.sequences.s.tracks[1].clips[2] as { transform: { scale: { keys: { f: number }[] } } }).transform.scale.keys[1].f = 20; }).project;
    expect(told(p, moved).map((x) => x[0])).toEqual(['Framing or movement of “three”']);
  });
  it('looks inside the opening and notices a different one', () => {
    const p = project(), q = edit(p, 't', (d) => { (d.sequences.o1.tracks[0].clips[0] as { text: string }).text = 'Hello'; }).project;
    expect(told(p, q)).toEqual([['Opening: “First” is now “Hello”', 0, 0]]);
    expect(told(p, edit(p, 't', (d) => activateOpening(d, 's', 'v2')).project).map((x) => x[0])).toEqual(['Opens with “Second” instead of “First”']);
  });
  it('says when the cut is newer than the version', () => {
    const p = project(), q = structuredClone(p);
    delete q.sequences.s;
    expect(differences(q, p, 's')).toMatchObject([{ text: 'This cut did not exist yet.', then: null }]);
  });
  it('finds the same moment of the same shot', () => {
    const p = project(), q = run(p, (s, d) => trim(s, d, 'one', 'out', -12, { ripple: true }), true);
    expect(sameMoment(p, q, 's', 50)).toBe(62);
    expect(sameMoment(p, q, 's', 35)).toBe(35);
    expect(sameMoment(run(p, (s) => remove(s, ['two'], true), true), p, 's', 70)).toBeNull();
  });
});
