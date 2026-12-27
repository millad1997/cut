import { describe, expect, it } from 'vitest';
import { activateOpening, addTrack, at, captionClips, checkExpression, createProject, edit, applyChange, evalExpression, insertClip, keys, LockedError, makeSequence, makeTrack, mapTime, moveClip, openProject, parseSubtitles, rippleDelete, rollEdit, setSpeed, spring, splitClip, toSRT, trimClip, unmapTime, withCutFrames, type AudioClip, type Project, type SequenceClip, type SynthClip, type VideoClip } from '../src/index.ts';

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
  it('makes room for a head that is pulled earlier, and moves only what comes after it', () => {
    const p = setup(), s = p.sequences.s;
    s.tracks[0].clips[1].linkId = 'l2';
    s.tracks[1].clips.push(audio('a2', 100, 100, { linkId: 'l2', sourceIn: 50 }));
    s.tracks[0].clips.push(video('v3', 200, 50, 5));
    trimClip(s, 'v2', 'in', -10, { ripple: true });
    expect(s.tracks.map((t) => t.clips.map((c) => [c.start, c.duration]))).toEqual([[[0, 100], [100, 110], [210, 50]], [[0, 100], [100, 110]]]);
    expect((s.tracks[0].clips[1] as VideoClip).sourceIn).toBeCloseTo(50 - 10 / 30);
    trimClip(s, 'v1', 'in', -10, { ripple: true }); // the very first shot has room too
    expect(s.tracks[0].clips.map((c) => [c.start, c.duration])).toEqual([[0, 110], [110, 110], [220, 50]]);
  });
  it.each([[8, 'out'], [-8, 'out'], [8, 'in'], [-8, 'in']] as const)('ripples a split edit by %i at its %s edge without an overlap, a hole or lost sync', (d, edge) => {
    // The second sound comes in ten frames before its picture.
    const p = setup(), s = p.sequences.s, id = edge === 'out' ? 'v1' : 'v2';
    s.tracks[0].clips[1].linkId = 'l2';
    s.tracks[1].clips = [audio('a1', 0, 90, { linkId: 'l1' }), audio('a2', 90, 110, { linkId: 'l2', sourceIn: 50 - 10 / 30 })];
    trimClip(s, id, edge, d, { ripple: true });
    const [[v1, v2], [a1, a2]] = s.tracks.map((t) => t.clips) as [VideoClip[], AudioClip[]];
    expect([s.tracks[0].clips.length, s.tracks[1].clips.length, v2.start, a2.start]).toEqual([2, 2, v1.start + v1.duration, a1.start + a1.duration]);
    for (const [v, a] of [[v1, a1], [v2, a2]] as const) expect(v.sourceIn - v.start / 30).toBeCloseTo(a.sourceIn - a.start / 30);
    expect(s.tracks[0].clips.at(-1)!.start + s.tracks[0].clips.at(-1)!.duration).toBe(200 + (edge === 'out' ? d : -d));
  });
  it('makes the halves of a shot independent, each with its own sound', () => {
    const p = setup(), s = p.sequences.s, linkOf = (id: string) => s.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!.linkId;
    insertClip(s, 'V1', video('n', 40, 10, 0), 'ripple');
    const [left, , right] = s.tracks[0].clips, [al, ar] = s.tracks[1].clips;
    expect([left.linkId, linkOf('a1')]).toEqual(['l1', 'l1']);
    expect(right.linkId).toBe(ar.linkId);
    expect(right.linkId).not.toBe('l1');
    expect([al.duration, ar.start]).toEqual([40, 50]);
    // Two holes in one shot: three pieces, three links.
    const q = setup().sequences.s;
    insertClip(q, 'V1', video('n1', 60, 10, 0)); insertClip(q, 'V1', video('n2', 20, 10, 0));
    const links = q.tracks[0].clips.filter((c) => c.name === 'v1').map((c) => c.linkId);
    expect(new Set(links).size).toBe(3);
  });
  it('takes covers and the payoff along when time is added or taken out', () => {
    const p = setup(), s = p.sequences.s, at = (covers: number[], paidAtFrame: number) => { p.cuts = [{ sequenceId: 's', covers: covers.map((frame) => ({ frame, label: '' })), promise: { text: 'p', paidAtFrame } } as unknown as Project['cuts'][number]]; }, now = () => [p.cuts[0].covers.map((c) => c.frame), p.cuts[0].promise?.paidAtFrame];
    at([5, 150], 160);
    withCutFrames(p, s, () => rippleDelete(s, 20, 50));
    expect(now()).toEqual([[5, 120], 130]);
    // Their exact frame goes, the shot stays: the nearest frame of it that is left.
    withCutFrames(p, s, () => rippleDelete(s, 115, 135));
    expect(now()).toEqual([[5, 114], 114]);
    expect(s.markers).toEqual([]);
    withCutFrames(p, s, () => rippleDelete(s, 70, 150));
    expect(now()).toEqual([[5], undefined]);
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
