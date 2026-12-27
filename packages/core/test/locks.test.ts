import { describe, expect, it } from 'vitest';
import { assertLocksKept, createProject, edit, LockedError, makeSequence, makeTrack, withInheritedLocks, type AudioClip, type Capture, type Project, type SequenceClip, type SynthClip, type TextClip, type TextureClip } from '../src/index.ts';

const transform = { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1 }, base = { locked: false, enabled: true, name: '' };
const text = (id: string, start: number, duration: number, words = id): TextClip => ({ ...base, id, kind: 'text', start, duration, text: words, transform, blend: 'normal', effects: [], maxWidth: 900, spans: [], role: 'hook', style: { family: 'Inter', weight: 700, italic: false, size: 80, lineHeight: 1.1, tracking: 0, color: '#fff', align: 'center', uppercase: false } });
const capture: Capture = { id: 'cap', name: 'cap', url: 'http://localhost/', finalUrl: '', pageTitle: '', capturedAt: '', viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: 'a.png', hash: 'a' }], durationSec: 1, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [] };
const nested: SequenceClip = { ...base, id: 'open', kind: 'sequence', sequenceId: 'oa', sourceIn: 0, start: 0, duration: 30, box: [1080, 1920], transform, blend: 'normal', effects: [] };
const bed: SynthClip = { ...base, id: 'bed', kind: 'synth', generator: 'bed', params: { style: 'x' }, seed: 1, start: 0, duration: 120, gain: 0, pan: 0, fadeIn: 0, fadeOut: 12, bus: 'music', fx: [] };

/** A cut with two openings, a page, a voice and music, everything in its first 60 frames approved. */
function project(what: Project['sequences'][string]['locks'][number]['what'] = ['all'], trackIds: string[] = []): Project {
  const p = createProject('t'), opening = (id: string) => makeSequence({ id, name: id, width: 1080, height: 1920, duration: 30, role: 'opening', tracks: [makeTrack('visual', 'Titles', [text(`t_${id}`, 0, 30)])] });
  p.captures.cap = capture;
  p.assets.a = { id: 'a', kind: 'audio', name: 'a', origin: 'import', file: { path: '/a.wav', scope: 'original', hash: 'h1' }, derived: {}, offline: false, rights: { provenance: '', allowed: {} }, tags: [], testAsset: false, meta: {} };
  p.sequences.oa = opening('oa'); p.sequences.ob = opening('ob');
  p.sequences.s = makeSequence({ id: 's', name: 'My cut', width: 1080, height: 1920, duration: 120, tracks: [
    makeTrack('visual', 'Picture', [nested, { ...base, id: 'page', kind: 'capture', captureId: 'cap', start: 30, duration: 90, timeMap: [{ f: 0, s: 0 }, { f: 90, s: 1 }], box: [1080, 1920], view: [195, 400, 390], pointer: { style: 'touch', color: '#fff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [], transform, blend: 'normal', effects: [] }], { id: 'V' }),
    makeTrack('audio', 'Voice', [{ ...base, id: 'voice', kind: 'audio', assetId: 'a', start: 30, duration: 40, sourceIn: 0, speed: 1, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [], clean: false, channel: 'both' } satisfies AudioClip], { id: 'A' }),
    makeTrack('audio', 'Music', [bed], { id: 'M' }),
  ] });
  p.sequences.s.openings = { handoff: 30, clipId: 'open', active: 'a', variants: [{ id: 'a', label: 'A', hypothesis: '', sequenceId: 'oa' }, { id: 'b', label: 'B', hypothesis: '', sequenceId: 'ob' }] };
  p.sequences.s.locks = [{ id: 'k', from: 0, to: 60, trackIds, what, reason: 'approved' }];
  return p;
}
const allowed = (p: Project, strict: boolean, recipe: (d: Project) => void): boolean => {
  try { assertLocksKept(p, edit(p, 'x', recipe).project, strict); return true; } catch (e) { if (e instanceof LockedError) return false; throw e; }
};
const card: TextureClip = { ...base, id: 'card', kind: 'texture', texture: 'solid', colors: ['#000'], seed: 1, params: {}, box: [1080, 1920], start: 40, duration: 60, transform, blend: 'normal', effects: [] };

describe('a locked part', () => {
  it.each<[string, (d: Project) => void]>([
    ['a card over it on a new track', (d) => { d.sequences.s.tracks.push(makeTrack('visual', 'Card', [card])); }],
    ['words inside the opening', (d) => { (d.sequences.oa.tracks[0].clips[0] as TextClip).text = 'Something else'; }],
    ['a page that was filmed again', (d) => { d.captures.cap.frames = [{ t: 0, file: 'b.png', hash: 'b' }]; }],
    ['another recording behind the voice', (d) => { d.assets.a.file.hash = 'h2'; }],
    ['a shorter timeline', (d) => { d.sequences.s.duration = 40; }],
    ['the level of a bus that is heard', (d) => { d.sequences.s.buses[0].gain = -20; }],
    ['the arrangement of the music', (d) => { d.sequences.s.tracks[2].clips[0].duration = 70; }],
  ])('is not changed by %s, whoever does it', (_, recipe) => {
    expect([allowed(project(), false, recipe), allowed(project(), true, recipe)]).toEqual([false, false]);
  });
  it.each<[string, (d: Project) => void]>([
    ['hiding a track', (d) => { d.sequences.s.tracks[0].hidden = true; }],
    ['muting a track', (d) => { d.sequences.s.tracks[1].muted = true; }],
    ['listening to one track alone', (d) => { d.sequences.s.tracks[2].solo = true; }],
    ['muting the buses', (d) => { for (const b of d.sequences.s.buses) b.muted = true; }],
    ['rewriting the opening that is not switched on', (d) => { (d.sequences.ob.tracks[0].clips[0] as TextClip).text = 'Something else'; }],
    ['shrinking the lock', (d) => { d.sequences.s.locks[0].to = 1; }],
    ['narrowing the lock', (d) => { d.sequences.s.locks[0].what = ['music']; }],
    ['taking the lock off', (d) => { d.sequences.s.locks = []; }],
  ])('leaves %s to a person', (_, recipe) => {
    expect([allowed(project(), false, recipe), allowed(project(), true, recipe)]).toEqual([true, false]);
  });
  it('does not mind what happens after it, or what only looks different on paper', () => {
    expect(allowed(project(), true, (d) => {
      const s = d.sequences.s;
      s.tracks[0].clips[1].duration = 60; s.tracks[1].clips[0].name = 'renamed'; s.tracks[1].clips[0].linkId = 'l';
      s.tracks.push(makeTrack('visual', 'Card', [{ ...card, start: 60 }])); d.captures.cap.status = 'stale'; d.assets.a.derived = { audio: 'x' };
    })).toBe(true);
    // The same music, cut after the lock instead of arranged for a new length.
    expect(allowed(project(), true, (d) => { const c = d.sequences.s.tracks[2].clips[0] as SynthClip; Object.assign(c, { duration: 80, fadeOut: 0, params: { ...c.params, length: 4 } }); })).toBe(true);
  });
  it('guards only what it names', () => {
    expect(allowed(project(['music']), true, (d) => { (d.sequences.oa.tracks[0].clips[0] as TextClip).text = 'Else'; d.sequences.s.tracks[0].hidden = true; })).toBe(true);
    expect(allowed(project(['music']), true, (d) => { d.sequences.s.tracks[2].muted = true; })).toBe(false);
    expect(allowed(project(['all'], ['M']), true, (d) => { d.sequences.s.tracks.push(makeTrack('visual', 'Card', [card])); })).toBe(true);
    expect(allowed(project(['all'], ['V']), true, (d) => { (d.sequences.oa.tracks[0].clips[0] as TextClip).text = 'Else'; })).toBe(false);
  });
  it('covers locked tracks and clips the same way', () => {
    const p = project(); p.sequences.s.locks = []; p.sequences.s.tracks[0].locked = true;
    expect(allowed(p, false, (d) => { (d.sequences.oa.tracks[0].clips[0] as TextClip).text = 'Else'; })).toBe(false);
    expect(allowed(p, true, (d) => { d.sequences.s.tracks[0].locked = false; })).toBe(false);
    expect(allowed(p, true, (d) => { d.sequences.s.tracks[1].clips = []; })).toBe(true);
    const q = project(); q.sequences.s.locks = []; q.sequences.s.tracks[0].clips[1].locked = true;
    expect(allowed(q, true, (d) => { d.captures.cap.frames[0].hash = 'b'; })).toBe(false);
    expect(allowed(q, false, (d) => { d.sequences.s.tracks[0].clips[1].locked = false; })).toBe(true);
    expect(allowed(q, true, (d) => { (d.sequences.oa.tracks[0].clips[0] as TextClip).text = 'Else'; })).toBe(true);
  });
  it('is written on every opening for edits that look at one timeline at a time', () => {
    const p = withInheritedLocks(project());
    expect([p.sequences.oa.locks, p.sequences.ob.locks].map((l) => l.map((x) => [x.from, x.to, x.what]))).toEqual([[[0, 30, ['all']]], [[0, 30, ['all']]]]);
  });
});
