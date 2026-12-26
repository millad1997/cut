import { AudioClip, applyChange, assertLocksKept, CaptionClip, clipEnd, createProject, edit, ImageClip, LockedError, makeSequence, makeTrack, rippleDelete, rng, SequenceClip, SynthClip, VideoClip, type Clip, type Project, type Sequence } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { duplicate, moveClips, onTimeline, place, remove, retime, roll, slip, split, trim, withLinks } from '../../src/editor/logic/timeline.ts';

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
  it('cuts a bed instead of arranging it again when somebody locked music in it', () => {
    const p = project(), lock = (from: number, to: number) => { p.sequences.s.locks = [{ id: 'k', from, to, trackIds: [], what: ['all'], reason: 'approved' }]; };
    for (const [from, to] of [[0, 20], [5, 18]]) {
      lock(from, to);
      const shorter = run(p, (q) => rippleDelete(q, 40, 50), true), longer = run(p, (q) => place(q, [{ trackId: q.tracks[0].id, clip: video('n', 40, 10) }], 'ripple'), true), tail = run(p, (q) => rippleDelete(q, 80, 90), true);
      const beds = (s: Sequence) => s.tracks[4].clips.map((c) => c.kind === 'synth' && [c.start, c.duration, c.params.offset ?? 0, c.params.length]);
      expect(beds(shorter.s)).toEqual([[0, 40, 0, 3], [40, 40, expect.closeTo(50 / 30), 3]]);
      expect(beds(longer.s)).toEqual([[0, 50, 0, 3], [50, 50, expect.closeTo(40 / 30), 3]]); // it plays on under what was added
      expect(beds(tail.s)).toEqual([[0, 80, 0, 3]]);
      for (const r of [shorter, longer, tail]) expect(() => assertLocksKept(p, r.p, true)).not.toThrow();
    }
  });
  it('keeps a picture in two pieces when something was put between them on its track', () => {
    const p = project();
    p.sequences.s.tracks[1].clips = [ImageClip.parse({ kind: 'image', id: 'i', start: 0, duration: 90, assetId: 'a', box: [10, 10], transform: T })];
    const { s } = run(p, (q) => place(q, [{ trackId: q.tracks[1].id, clip: video('n', 30, 10) }], 'ripple'), true);
    expect(s.tracks[1].clips.map((c) => [c.start, c.duration])).toEqual([[0, 30], [30, 10], [40, 60]]);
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

describe('covers and the payoff', () => {
  it('stay on their shot when time is taken out before them, and stay put otherwise', () => {
    const p = project();
    p.cuts = [{ sequenceId: 's', covers: [{ frame: 70, label: 'Payoff' }], promise: { text: 'p', paidAtFrame: 65 } } as unknown as Project['cuts'][number]];
    const { p: q, s } = run(p, (d) => remove(d, ['x'], true), true);
    expect([q.cuts[0].covers[0].frame, q.cuts[0].promise!.paidAtFrame]).toEqual([40, 35]);
    expect(s.markers).toEqual([]);
    expect(run(p, (d) => moveClips(d, ['x'], { delta: 5 })).patches.some((x) => x.path[0] === 'cuts' || x.path.includes('markers'))).toBe(false);
  });
});

/** Long random sessions at the timeline. Whatever is done, in whatever order, these things hold after every step. */
describe('any sequence of edits', () => {
  const start = (seed: number, locked: boolean): Project => {
    const r = rng(seed), p = project(), V: Clip[] = [], A: Clip[] = [], C: Clip[] = [];
    p.assets.a.video!.durationSec = p.assets.a.audio!.durationSec = 60;
    let at = 0;
    for (let i = 0; i < 8; i++) {
      const d = 20 + Math.floor(r() * 60), lead = i ? Math.floor(r() * 12) : 0, before = A.at(-1), o = { sourceIn: 5 + r() * 40 };
      V.push(video(`${i}`, at, d, o));
      if (before) before.duration = at - lead - before.start; // some sounds come in before their picture
      A.push(sound(`${i}`, at - lead, d + lead, { sourceIn: o.sourceIn - lead / 30 }));
      C.push(CaptionClip.parse({ kind: 'caption', id: `c${i}`, start: at, duration: d, text: 'one two three', words: [{ f0: 0, f1: 5, text: 'one' }, { f0: 6, f1: 12, text: 'two' }, { f0: 13, f1: 19, text: 'three' }] }));
      at += d;
    }
    const [v, , c, a, m] = p.sequences.s.tracks;
    v.clips = V; c.clips = C; a.clips = A; m.clips = [bed(at)]; p.sequences.s.duration = at;
    if (locked) p.sequences.s.locks = [{ id: 'k', from: 100, to: 140, trackIds: [], what: ['all'], reason: 'approved' }];
    return p;
  };
  const wrong = (s: Sequence): string[] => {
    const out: string[] = [], ids = new Set<string>(), links = new Map<string, number>();
    for (const t of s.tracks) t.clips.forEach((c, i) => {
      if (ids.has(c.id)) out.push(`${c.id} exists twice`);
      ids.add(c.id);
      const next = t.clips[i + 1];
      if (next && next.start < clipEnd(c)) out.push(`${c.id} and ${next.id} overlap`);
      if (c.start < 0 || c.duration < 1 || clipEnd(c) > s.duration) out.push(`${c.id} is outside`);
      if (c.linkId) links.set(`${c.linkId} ${c.kind}`, (links.get(`${c.linkId} ${c.kind}`) ?? 0) + 1);
    });
    for (const [k, n] of links) if (n > 1) out.push(`${n} clips share the link ${k}`);
    return out;
  };
  const OPS = ['trim', 'split', 'remove', 'move', 'copy', 'slip', 'roll', 'retime', 'paste', 'range'] as const;
  it.each([[false], [true]])('never overlaps clips, tangles links or changes a locked part (locks: %s)', (locked) => {
    let refusedAfterwards = 0, done = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const r = rng(seed * 7919), int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1)), log: string[] = [];
      let p = start(seed, locked);
      for (let k = 0; k < 12; k++) {
        const s = p.sequences.s, all = s.tracks.flatMap((t) => t.clips).filter((c) => c.kind !== 'synth');
        if (!all.length) break;
        const c = all[int(0, all.length - 1)], op = OPS[int(0, OPS.length - 1)], ripple = op === 'range' || (r() < 0.5 && ['trim', 'remove', 'retime', 'paste'].includes(op)), d = int(-60, 60), solo = r() < 0.25, edge = r() < 0.5 ? 'in' : 'out';
        const recipe = (q: Sequence, pr: Project): void => {
          if (op === 'trim') trim(q, pr, c.id, edge, d, { ripple, solo });
          if (op === 'split') split(q, [c.id], c.start + Math.abs(d));
          if (op === 'remove') remove(q, [c.id], ripple);
          if (op === 'move' || op === 'copy') moveClips(q, [c.id], { delta: d, copy: op === 'copy' });
          if (op === 'slip') slip(q, pr, c.id, d / 30);
          if (op === 'roll') { const t = q.tracks.find((x) => x.clips.some((y) => y.id === c.id))!, n = t.clips.find((x) => x.start === clipEnd(c)); if (n) roll(q, pr, c.id, n.id, d); }
          if (op === 'retime') retime(q, pr, c.id, 1 + d / 100, ripple);
          if (op === 'paste') { const g = withLinks(q, [c.id]), copies = duplicate(g.map((x) => x.clip)), to = Math.abs(d) * 4 - Math.min(...g.map((x) => x.clip.start)); copies.forEach((x) => { x.start += to; }); place(q, copies.map((x, i) => ({ trackId: g[i].track.id, clip: x })), ripple ? 'ripple' : 'overwrite'); }
          if (op === 'range') { const a = Math.min(Math.abs(d) * 4, q.duration - 2); rippleDelete(q, a, Math.min(q.duration, a + 25)); }
        };
        let made;
        try { made = edit(p, op, onTimeline('s', recipe, { ripple })); } catch (e) { if (e instanceof LockedError) continue; throw e; }
        log.push(`${op}${ripple ? ' ripple' : ''}${solo ? ' solo' : ''} ${c.id} ${edge} ${d}`);
        expect(wrong(made.project.sequences.s), `seed ${seed}: ${log.join('; ')}`).toEqual([]);
        expect(JSON.stringify(applyChange(made.project, made.change.inverse))).toBe(JSON.stringify(p));
        done++;
        if (locked) try { assertLocksKept(p, made.project, true); } catch { refusedAfterwards++; log.pop(); continue; }
        p = made.project;
      }
    }
    // The edit functions know the rule themselves. What is left are words of a subtitle that reaches into the locked part from outside.
    expect(refusedAfterwards / done).toBeLessThan(0.02);
  });
});
