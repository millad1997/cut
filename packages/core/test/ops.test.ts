import { describe, expect, it } from 'vitest';
import { activateOpening, addTrack, at, captionClips, checkExpression, createProject, edit, applyChange, evalExpression, insertClip, keys, LockedError, makeSequence, makeTrack, mapTime, moveClip, openProject, parseSubtitles, rippleDelete, rollEdit, setSpeed, spring, splitClip, toSRT, trimClip, unmapTime, type AudioClip, type Project, type SequenceClip, type SynthClip, type VideoClip } from '../src/index.ts';

const video = (id: string, start: number, duration: number, sourceIn = 10, extra: Partial<VideoClip> = {}): VideoClip => ({
  id, kind: 'video', name: id, assetId: 'a', start, duration, sourceIn, speed: 1, box: [1080, 1920], fit: 'cover', locked: false, enabled: true,
  transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [], ...extra,
});
const audio = (id: string, start: number, duration: number, extra: Partial<AudioClip> = {}): AudioClip => ({
  id, kind: 'audio', name: id, assetId: 'a', start, duration, sourceIn: 10, speed: 1, locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'source', fx: [], clean: false, channel: 'both', ...extra,
});
function setup(): Project {
  const p = createProject('t');
  p.sequences.s = makeSequence({ id: 's', name: 's', width: 1080, height: 1920, duration: 300, tracks: [
    makeTrack('visual', 'V1', [video('v1', 0, 100, 10, { linkId: 'l1' }), video('v2', 100, 100, 50)], { id: 'V1' }),
    makeTrack('audio', 'A1', [audio('a1', 0, 100, { linkId: 'l1' })], { id: 'A1' }),
  ] });
  return p;
}

describe('timeline edits', () => {
  it('trims picture and sound together and moves the source point', () => {
    const p = setup();
    trimClip(p.sequences.s, 'v1', 'in', 30);
    const [v] = p.sequences.s.tracks[0].clips as VideoClip[], [a] = p.sequences.s.tracks[1].clips as AudioClip[];
    expect([v.start, v.duration, v.sourceIn]).toEqual([30, 70, 11]);
    expect([a.start, a.duration, a.sourceIn]).toEqual([30, 70, 11]);
  });
  it('makes a split edit when only the sound is trimmed', () => {
    const p = setup();
    trimClip(p.sequences.s, 'a1', 'out', 20, { solo: true });
    expect(p.sequences.s.tracks[1].clips[0].duration).toBe(120);
    expect(p.sequences.s.tracks[0].clips[0].duration).toBe(100);
  });
  it('keeps keyframes in place in time when a clip is split', () => {
    const p = setup();
    const v = p.sequences.s.tracks[0].clips[0] as VideoClip;
    v.transform.scale = keys([0, 1], [100, 2, 'linear']);
    const [right] = splitClip(p.sequences.s, 'v1', 50);
    const r = p.sequences.s.tracks[0].clips.find((c) => c.id === right) as VideoClip;
    expect(at(r.transform.scale, 0, { fps: 30, duration: 50 })).toBeCloseTo(1.5);
    expect(r.sourceIn).toBeCloseTo(10 + 50 / 30);
    expect(p.sequences.s.tracks[1].clips).toHaveLength(2);
  });
  it('ripples every track and refuses to disturb locked material', () => {
    const p = setup();
    rippleDelete(p.sequences.s, 10, 40);
    expect(p.sequences.s.tracks[0].clips.map((c) => [c.start, c.duration])).toEqual([[0, 10], [10, 60], [70, 100]]);
    const q = setup();
    q.sequences.s.locks.push({ id: 'k', from: 150, to: 180, trackIds: [], what: ['all'], reason: 'approved' });
    expect(() => rippleDelete(q.sequences.s, 10, 40)).toThrow(LockedError);
    expect(q.sequences.s.tracks[0].clips).toHaveLength(2);
  });
  it('undoes and redoes through patches', () => {
    const p = setup(), before = JSON.stringify(p);
    const { project, change } = edit(p, 'Move', (d) => moveClip(d.sequences.s, 'v2', 180));
    expect(project.sequences.s.tracks[0].clips[1].start).toBe(180);
    expect(JSON.stringify(p)).toBe(before);
    expect(JSON.stringify(applyChange(project, change.inverse))).toBe(before);
    expect(applyChange(p, change.patches).sequences.s.tracks[0].clips[1].start).toBe(180);
  });
  it('swaps openings without touching the body', () => {
    const p = setup();
    p.sequences.o1 = makeSequence({ id: 'o1', name: 'A', width: 1080, height: 1920, duration: 60 });
    p.sequences.o2 = makeSequence({ id: 'o2', name: 'B', width: 1080, height: 1920, duration: 60 });
    const nested: SequenceClip = { id: 'open', kind: 'sequence', name: 'Opening', sequenceId: 'o1', sourceIn: 0, start: 0, duration: 60, box: [1080, 1920], locked: false, enabled: true, transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] };
    addTrack(p.sequences.s, makeTrack('visual', 'Opening', [nested]));
    p.sequences.s.openings = { handoff: 60, clipId: 'open', active: 'A', variants: [{ id: 'A', label: 'A', hypothesis: '', sequenceId: 'o1' }, { id: 'B', label: 'B', hypothesis: '', sequenceId: 'o2' }] };
    const body = JSON.stringify(p.sequences.s.tracks.slice(0, 2));
    activateOpening(p, 's', 'B');
    expect((p.sequences.s.tracks[2].clips[0] as SequenceClip).sequenceId).toBe('o2');
    expect(JSON.stringify(p.sequences.s.tracks.slice(0, 2))).toBe(body);
    p.sequences.o1.duration = 61;
    expect(() => activateOpening(p, 's', 'A')).toThrow(/handoff/);
  });
  it('checks only the frames an edge passes over, and never runs into a neighbour', () => {
    const p = setup();
    p.sequences.s.locks.push({ id: 'k', from: 90, to: 100, trackIds: [], what: ['all'], reason: 'approved' });
    trimClip(p.sequences.s, 'v1', 'in', 20);
    expect(p.sequences.s.tracks[0].clips[0].start).toBe(20);
    expect(() => trimClip(p.sequences.s, 'v1', 'out', -15)).toThrow(LockedError);
    const q = setup();
    setSpeed(q.sequences.s, 'v1', 0.5);
    expect(q.sequences.s.tracks[0].clips[0].duration).toBe(100);
    (q.sequences.s.tracks[0].clips[1] as VideoClip).sourceIn = 0.5;
    rollEdit(q.sequences.s, 'v1', 'v2', -60);
    expect((q.sequences.s.tracks[0].clips[1] as VideoClip).sourceIn).toBeGreaterThanOrEqual(0);
  });
  it('keeps a generated bed playing on through a split', () => {
    const p = setup();
    p.sequences.s.tracks.push(makeTrack('audio', 'Music', [{ id: 'bed', kind: 'synth', name: '', generator: 'bed', params: { style: 'x' }, seed: 1, start: 0, duration: 300, locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'music', fx: [] }]));
    splitClip(p.sequences.s, 'bed', 90);
    const [a, b] = p.sequences.s.tracks[2].clips as SynthClip[];
    expect([a.params.length, a.params.offset, b.params.length, b.params.offset]).toEqual([10, undefined, 10, 3]);
    trimClip(p.sequences.s, b.id, 'in', 30);
    expect(b.params).toMatchObject({ length: 10, offset: 4 });
  });
  it('overwrites only the covered part of a clip', () => {
    const p = setup();
    insertClip(p.sequences.s, 'V1', video('n', 120, 20, 0));
    expect(p.sequences.s.tracks[0].clips.map((c) => [c.start, c.duration])).toEqual([[0, 100], [100, 20], [120, 20], [140, 60]]);
    expect((p.sequences.s.tracks[0].clips[3] as VideoClip).sourceIn).toBeCloseTo(50 + 40 / 30);
  });
});

describe('animation and expressions', () => {
  it('springs settle on the target', () => { expect(spring(3, 170, 26)).toBeCloseTo(1, 4); });
  it('computes vectors and refuses anything that is not arithmetic', () => {
    expect(evalExpression('[540 + 10*p, 2**3]', { p: 0.5 })).toEqual([545, 8]);
    expect(evalExpression('-2**2 + 10 % 3', {})).toBe(-3);
    expect(checkExpression('constructor("return process")()')).toMatch(/Unexpected|Unknown/);
    expect(checkExpression('__proto__')).toMatch(/Unknown name/);
    expect(checkExpression('sin(')).toBeTruthy();
  });
  it('maps time both ways across a freeze', () => {
    const m = [{ f: 0, s: 1 }, { f: 30, s: 2 }, { f: 60, s: 2 }, { f: 90, s: 4 }];
    expect(mapTime(m, 45)).toBe(2);
    expect(mapTime(m, 75)).toBe(3);
    expect(unmapTime(m, 3)).toBe(75);
    const jump = [{ f: 0, s: 0 }, { f: 30, s: 1 }, { f: 30, s: 5 }, { f: 60, s: 6 }];
    expect(unmapTime(jump, 3)).toBeNull();
    expect(unmapTime(jump, 5.5)).toBe(45);
  });
});

describe('subtitles', () => {
  it('breaks cues at sentence ends and never overlaps them', () => {
    const words = 'It still hums. Wait, no, it is not the jack.'.split(' ').map((text, i) => ({ text, t0: i * 0.3, t1: i * 0.3 + 0.25 }));
    const c = captionClips(words, { num: 30, den: 1 });
    expect(c[0].text).toBe('It still hums.');
    c.slice(1).forEach((x, i) => expect(x.start).toBeGreaterThanOrEqual(c[i].start + c[i].duration));
  });
  it('repairs bad timing and says so', () => {
    const { cues, problems } = parseSubtitles('1\n00:00:05,000 --> 00:00:04,000\nBackwards\n\n2\n00:00:02,000 --> 00:00:06,000\nEarly\n\n3\nxx --> yy\nBroken\n');
    expect(cues.map((c) => c.text)).toEqual(['Early', 'Backwards']);
    expect(cues.every((c) => c.t1 > c.t0)).toBe(true);
    expect(cues[0].t1).toBeLessThanOrEqual(cues[1].t0);
    expect(problems.length).toBeGreaterThanOrEqual(3);
    expect(parseSubtitles(toSRT(cues)).cues).toHaveLength(2);
  });
});

describe('project files', () => {
  it('round-trips and rejects damage and newer versions clearly', () => {
    const p = setup();
    expect(openProject(JSON.parse(JSON.stringify(p)))).toEqual(JSON.parse(JSON.stringify(p)));
    expect(() => openProject({ ...p, schemaVersion: 99 })).toThrow(/newer version/);
    expect(() => openProject({ ...p, name: 5 })).toThrow(/damaged at name/);
    expect(() => openProject({})).toThrow(/not a CUT project/);
  });
});
