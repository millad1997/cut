import { clipEnd, isAnimated, openProject, type Anim, type Clip, type Project, type Rect, type Sequence, type Vec3, type VideoClip } from '@cut/core';
import { checkCut, contrast, measureText } from '@cut/director';
import { describe as group, expect, it } from 'vitest';
import { addStyled, applyLook, dropStyled, finishPlan, storyOf, type Facts, type StyledRecord } from '../src/apply.ts';
import { toneOf, typicalPixels } from '../src/colour.ts';
import { faceShown } from '../src/facts.ts';
import { adjustLook, learnLook } from '../src/look.ts';
import { GROUPS, type GroupId } from '../src/types.ts';
import { FAST, project, SLOW } from './things.ts';

const fast = learnLook({ references: [FAST()], id: 'look_fast', label: 'Quick' }), slow = learnLook({ references: [SLOW()], id: 'look_slow', label: 'Slow' });
const only = (l: typeof fast, ...g: GroupId[]) => adjustLook(l, { mix: Object.fromEntries(GROUPS.map((x) => [x, { on: g.includes(x), amount: 100 }])) });
const style = (cutId: string, look: typeof fast, facts?: Facts, p = project()) => { const s = applyLook(p, cutId, look, { facts, now: '2026-02-02' }), q = structuredClone(p); q.looks[look.id] = look; addStyled(q, s, cutId, look.id); return { p, q: openProject(JSON.parse(JSON.stringify(q))), s, main: s.sequences.find((x) => x.id === s.cut.sequenceId)! }; };
const pics = (s: Sequence): Clip[] => s.tracks.find((t) => t.name === 'Picture')!.clips, clips = (s: Sequence) => s.tracks.flatMap((t) => t.clips);
const viewsOf = (v: Anim<Vec3>): Vec3[] => (isAnimated(v) ? (v as { keys: { v: Vec3 }[] }).keys.map((k) => k.v) : [v as Vec3]);
const valid = (s: Sequence) => { for (const t of s.tracks) t.clips.forEach((c, i) => { const n = t.clips[i + 1]; expect(clipEnd(c)).toBeLessThanOrEqual(s.duration); if (n) expect(clipEnd(c) - n.start, `${t.name} ${c.name}`).toBeLessThanOrEqual('in' in n && n.in ? n.in.frames : 0); }); };

group('styling an existing cut', () => {
  it.each([['cut_film', 'fast'], ['cut_film', 'slow'], ['cut_site', 'fast'], ['cut_site', 'slow']])('tells the same story in the same order: %s, %s', (id, which) => {
    const { p, q, s } = style(id, which === 'fast' ? fast : slow), cut = p.cuts.find((c) => c.id === id)!;
    expect(storyOf(q.sequences, s.cut.sequenceId)).toEqual(storyOf(p.sequences, cut.sequenceId));
    expect(s.sequences).toHaveLength(3); // the cut and both openings
    s.sequences.forEach(valid);
    const o = p.sequences[cut.sequenceId], n = q.sequences[s.cut.sequenceId];
    expect(n.duration).toBe(o.duration); expect(n.openings!.handoff).toBe(o.openings!.handoff);
    for (const v of n.openings!.variants) expect(q.sequences[v.sequenceId].duration).toBe(n.openings!.handoff);
    expect(s.cut).toMatchObject({ approved: false, promise: cut.promise, look: `look_${which}` });
    const before = new Set(checkCut(p, cut)); expect(checkCut(q, s.cut).filter((x) => !before.has(x) && !/faster than/.test(x))).toEqual([]);
  });
  it('leaves the original alone and can be taken away again', () => {
    const { p, q, s } = style('cut_film', fast);
    expect({ ...p, createdAt: '', updatedAt: '' }).toEqual({ ...project(), createdAt: '', updatedAt: '' }); expect(q.sequences[p.cuts[0].sequenceId]).toEqual(p.sequences[p.cuts[0].sequenceId]);
    expect((q.settings.styled as Record<string, StyledRecord>)[s.cut.id]).toMatchObject({ from: 'cut_film', look: 'look_fast' });
    dropStyled(q, s.cut.id); expect(Object.keys(q.sequences).sort()).toEqual(Object.keys(p.sequences).sort()); expect(q.cuts).toHaveLength(2); expect(q.settings.styled).toEqual({});
  });
  it('replaces an earlier copy instead of piling them up', () => { const { q, s } = style('cut_film', fast), again = applyLook(q, 'cut_film', slow); addStyled(q, again, 'cut_film', slow.id, s.cut.id); expect(q.cuts.map((c) => c.id)).toEqual(['cut_film', 'cut_site', again.cut.id]); expect(Object.keys(q.sequences)).toHaveLength(9); });
  it('is the original, picture for picture, when nothing is switched on', () => { const { p, main } = style('cut_film', only(fast)), o = p.sequences[p.cuts[0].sequenceId], bare = (s: Sequence) => JSON.stringify(s.tracks).replace(/"sequenceId":"[^"]+"/g, ''); expect(bare(main)).toBe(bare(o)); });

  it('breaks long shots at the reference’s own lengths without moving sound or words', () => {
    const { p, main, s } = style('cut_film', only(fast, 'rhythm')), o = p.sequences[p.cuts[0].sequenceId], before = pics(o).length, after = pics(main) as VideoClip[];
    expect(after.length).toBeGreaterThan(before + 6);
    const secs = after.slice(1).map((c) => c.duration / 30); expect(secs.reduce((a, b) => a + b) / secs.length).toBeLessThan(2.1); expect(new Set(secs.map((x) => x.toFixed(1))).size).toBeGreaterThan(3);
    expect(main.tracks.filter((t) => t.kind !== 'visual')).toEqual(o.tracks.filter((t) => t.kind !== 'visual'));
    // Every piece still shows the second of the source that belongs under the sound.
    for (const c of after.slice(1)) { const from = (pics(o) as VideoClip[]).find((x) => x.kind === 'video' && x.start <= c.start && clipEnd(x) > c.start)!; expect(c.sourceIn - from.sourceIn).toBeCloseTo((c.start - from.start) / 30, 3); }
    const paid = p.cuts[0].promise!.paidAtFrame; expect(after.some((c) => c.start > paid - 8 && c.start < paid + 26)).toBe(false);
    expect(s.changes[0].text).toMatch(/words and their timing are the same/);
  });
  it('gives the reference’s share of joins its transition and leaves the rest straight', () => {
    const { main } = style('cut_film', only(slow, 'transitions')), withIn = pics(main).filter((c) => 'in' in c && c.in);
    expect(withIn).toHaveLength(1); expect(withIn[0]).toMatchObject({ in: { type: 'dissolve', frames: 12 } }); valid(main);
    const site = style('cut_site', only(fast, 'transitions')).s.sequences; expect(site.flatMap((x) => pics(x)).some((c) => 'in' in c && c.in?.type === 'dissolve')).toBe(false); // the look’s own dissolves are gone
  });
  it('regroups subtitles without changing a word, and keeps them readable', () => {
    const { p, main } = style('cut_film', only(slow, 'captions')), o = p.sequences[p.cuts[0].sequenceId], cues = (s: Sequence) => s.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.clips);
    expect(cues(main).length).toBeLessThan(cues(o).length * 0.7);
    const words = (s: Sequence) => cues(s).flatMap((c) => (c.kind === 'caption' ? c.words.map((w) => [w.text, c.start + w.f0]) : [])); expect(words(main)).toEqual(words(o));
    const t = main.tracks.find((x) => x.kind === 'caption')!; expect(t.captionStyle).toMatchObject({ size: 56 }); expect(t.captionStyle!.box).toBeTruthy(); expect(t.captionStyle!.stroke).toBeUndefined();
  });
  it('does not touch subtitles somebody rewrote by hand', () => { const p = project(), c = p.sequences[p.cuts[0].sequenceId].tracks.find((t) => t.kind === 'caption')!.clips[2]; if (c.kind === 'caption') c.text = 'Written by me'; expect(style('cut_film', only(slow, 'captions'), undefined, p).main.tracks.find((t) => t.kind === 'caption')!.clips.some((x) => x.kind === 'caption' && x.text === 'Written by me' && x.start === c.start)).toBe(true); });
  it('grades each shot from its own colours and never the website', () => {
    const dark = typicalPixels().map((v, i) => (i % 4 === 3 ? 255 : v * 0.6)), { main } = style('cut_film', only(slow, 'colour'), { pixels: { a: typicalPixels(), b: Uint8ClampedArray.from(dark) } }), grade = (id: string) => pics(main).find((c) => c.kind === 'video' && c.assetId === id)!, g = (c: Clip) => (c.kind === 'video' ? c.effects.find((e) => e.type === 'color')!.params : {}) as { exposure: number; saturation: number };
    expect(toneOf(Uint8ClampedArray.from(dark)).brightness).toBeLessThan(0.3); expect(g(grade('b')).exposure).toBeGreaterThan(g(grade('a')).exposure); expect(g(grade('a')).saturation).toBeLessThan(0.8);
    const site = style('cut_site', only(slow, 'colour')); expect(clips(site.main).some((c) => c.kind === 'capture' && c.effects.some((e) => e.type === 'color'))).toBe(false); expect(site.s.skipped.map((x) => x.text).join()).toMatch(/keep their own colours/);
  });
  it('puts the ground of a website cut in the reference’s colour, with every word readable on it', () => {
    const { p, main, s } = style('cut_site', only(fast, 'colour')), o = p.sequences[p.cuts[1].sequenceId], words = clips(main).filter((c) => c.kind === 'text' && !c.style.box);
    expect(main.background).not.toBe(o.background); expect(s.changes.map((x) => x.text).join()).toMatch(/ground around the shots/); expect(words.length).toBeGreaterThan(0);
    for (const c of words) if (c.kind === 'text') expect(contrast(c.style.color, main.background), c.text).toBeGreaterThan(4.5);
    // A headline somebody locked keeps its colour, so the ground has to stay as well.
    const q = project(), t = clips(q.sequences[q.cuts[1].sequenceId]).find((c) => c.kind === 'text')!; t.locked = true; expect(style('cut_site', only(fast, 'colour'), undefined, q).main.background).toBe(o.background);
    // A full-frame picture has no ground to colour.
    expect(style('cut_film', only(fast, 'colour')).main.background).toBe(p.sequences[p.cuts[0].sequenceId].background);
  });
  it('brings in heavier letters when the cut’s own typeface has none, and keeps the words inside their place', () => {
    const p = project(), main = p.sequences[p.cuts[1].sequenceId]; p.cuts[1].look = 'editorial';
    for (const q of [main, ...main.openings!.variants.map((v) => p.sequences[v.sequenceId])]) for (const c of clips(q)) if (c.kind === 'text') Object.assign(c.style, { family: 'Instrument Serif', weight: 400 });
    const { main: now } = style('cut_site', only(fast, 'captions'), undefined, p), before = clips(main).filter((c) => c.kind === 'text'), after = clips(now).filter((c) => c.kind === 'text');
    after.forEach((c, i) => { const b = before[i]; if (c.kind !== 'text' || b.kind !== 'text' || c.text === 'Commonday') return; expect(c.style.family).not.toBe('Instrument Serif'); expect(c.style.weight).toBeGreaterThanOrEqual(700); expect(measureText(c.text, c.style, c.maxWidth, c.maxLines).height).toBeLessThanOrEqual(measureText(b.text, b.style, b.maxWidth, b.maxLines).height * 1.05); });
    expect(after.find((c) => c.kind === 'text' && c.text === 'Commonday')).toMatchObject({ style: { family: 'Instrument Serif' } }); // a name is spelled the way its owner spells it
  });
  it('says nothing about speech in a cut that has none', () => { expect(style('cut_site', only(fast, 'sound')).s.changes.map((x) => x.text).join()).not.toMatch(/Speech/); expect(style('cut_film', only(fast, 'sound')).s.changes.map((x) => x.text).join()).toMatch(/Speech/); });
  it('keeps your own grade', () => { const p = project(), c = pics(p.sequences[p.cuts[0].sequenceId])[1]; if (c.kind === 'video') c.effects.push({ id: 'mine', type: 'color', enabled: true, params: { exposure: 0.5 } }); const { main, s } = style('cut_film', only(slow, 'colour'), undefined, p), now = pics(main)[1]; expect(now.kind === 'video' && now.effects.map((e) => e.id)).toEqual(['mine']); expect(s.skipped[0].text).toMatch(/graded yourself/); });
  it('looks at the person a shot shows, not at the larger face next to them', () => {
    const wide = { width: 1920, height: 1080 }, near = { box: [0.7, 0.2, 0.12, 0.3] as Rect, score: 0.9 }, far = { box: [0.18, 0.25, 0.08, 0.2] as Rect, score: 0.9 }, seen = Array.from({ length: 20 }, (_, t) => ({ t, faces: [near, far] })), fps = { num: 30, den: 1 };
    const clip = (crop?: VideoClip['crop']) => ({ kind: 'video', start: 0, duration: 120, sourceIn: 4, speed: 1, box: [1080, 1920], fit: 'cover', ...(crop && { crop }) }) as VideoClip;
    expect(faceShown(seen, clip([0.06, 0, 0.316, 1]), wide, fps)).toEqual(far.box); expect(faceShown(seen, clip([0.6, 0, 0.316, 1]), wide, fps)).toEqual(near.box);
    expect(faceShown(seen, clip(), wide, fps)).toBeNull(); // the middle of the picture has nobody in it
    expect(faceShown(seen, clip({ keys: [{ f: 0, v: [0.06, 0, 0.316, 1] }, { f: 5, v: [0.6, 0, 0.316, 1] }] }), wide, fps)).toEqual(near.box);
  });
  it('leaves a shot alone when the face it was told about is not in it', () => {
    const p = project(), c = pics(p.sequences[p.cuts[0].sequenceId])[1] as VideoClip, { main, s } = style('cut_film', only(slow, 'framing'), { faces: { [c.id]: [0.02, 0.3, 0.1, 0.22] } });
    expect((pics(main)[1] as VideoClip).crop).toEqual(c.crop); expect(s.changes.filter((x) => x.group === 'framing')).toEqual([]);
  });
  it('frames faces the way the reference does, as far as the picture allows', () => {
    const p = project(), c = pics(p.sequences[p.cuts[0].sequenceId])[1] as VideoClip, face: Rect = [0.45, 0.3, 0.1, 0.22], { main } = style('cut_film', only(slow, 'framing'), { faces: { [c.id]: face } }), now = pics(main)[1] as VideoClip, crop = now.crop as Rect;
    expect(0.22 / crop[3]).toBeGreaterThan(0.4); expect(crop[0]).toBeLessThan(0.45); expect(crop[0] + crop[2]).toBeGreaterThan(0.55); expect(crop[1]).toBeLessThan(0.3 - 0.22 * 0.35 + 0.001);
  });
  it('pushes some shots and shakes some footage, never the interface', () => {
    const film = style('cut_film', only(slow, 'camera')); expect(film.s.sequences.flatMap(pics).filter((c) => c.kind === 'video' && c.effects.some((e) => e.type === 'shake')).length).toBeGreaterThan(0);
    const site = style('cut_site', only(slow, 'camera')); expect(site.s.sequences.flatMap(clips).some((c) => 'effects' in c && c.effects.some((e) => e.type === 'shake'))).toBe(false); expect(site.s.skipped.some((x) => /shaking interface text/.test(x.text))).toBe(true);
  });
  it('keeps what a website shot proves in view when it steps closer', () => {
    const { main } = style('cut_site', only(fast, 'rhythm', 'camera')), parts = pics(main).filter((c) => c.kind === 'capture');
    for (const c of parts) if (c.kind === 'capture' && c.evidenceId === 'e2') for (const v of viewsOf(c.view)) { expect(v[0] - v[2] / 2).toBeLessThanOrEqual(100); expect(v[0] + v[2] / 2).toBeGreaterThanOrEqual(280); }
  });
  it('plays its own music at the reference’s tempo, or none', () => {
    const bed = (s: Sequence) => clips(s).find((c) => c.kind === 'synth' && c.generator === 'bed')!;
    expect(bed(style('cut_film', only(fast, 'sound')).main)).toMatchObject({ enabled: true, params: { bpm: 128 } }); expect(bed(style('cut_film', only(slow, 'sound')).main).enabled).toBe(false);
  });
  it('leaves locked parts alone', () => { const p = project(), s = p.sequences[p.cuts[0].sequenceId]; s.locks.push({ id: 'l', from: 0, to: s.duration, trackIds: [], what: ['all'], reason: 'Approved' }); const { main, s: r } = style('cut_film', only(fast, 'rhythm', 'colour', 'transitions', 'camera'), undefined, p); expect(pics(main).map((c) => [c.start, c.duration])).toEqual(pics(s).map((c) => [c.start, c.duration])); expect(r.skipped.some((x) => /you locked/.test(x.text))).toBe(true); });
  it('brings nothing of the reference along', () => { const { p, s } = style('cut_film', fast), assets = new Set(Object.keys(p.assets)); for (const c of s.sequences.flatMap(clips)) if ('assetId' in c) expect(assets.has(c.assetId)).toBe(true); expect(JSON.stringify(s)).not.toMatch(/reference[-_/]/i); });
  it('is the same every time', () => { const shape = () => style('cut_film', fast).s.sequences.map((s) => clips(s).map((c) => [c.kind, c.start, c.duration])); expect(shape()).toEqual(shape()); });
  it('leaves split screens as they were composed', () => {
    const p = project(), q = p.sequences[p.cuts[0].sequenceId], t = q.tracks.find((x) => x.name === 'Picture')!, long = t.clips[1] as VideoClip, half = { box: [1080, 960] as [number, number] }, twin = structuredClone(long);
    Object.assign(long, half); Object.assign(twin, half, { id: 'twin', assetId: 'b' }); q.tracks.push({ ...structuredClone(t), id: 'trk_twin', name: 'Second', clips: [twin] });
    const { main } = style('cut_film', only(fast, 'rhythm', 'camera'), undefined, p); expect(pics(main).filter((c) => c.kind === 'video' && c.start >= long.start && clipEnd(c) <= clipEnd(long))).toHaveLength(1);
  });
  it('finishes a new cut that was directed in the look', () => { const p: Project = project(), cut = p.cuts[0], plan = { cut: structuredClone(cut), sequences: [cut.sequenceId, ...p.sequences[cut.sequenceId].openings!.variants.map((v) => v.sequenceId)].map((id) => structuredClone(p.sequences[id])), assets: [] }; const story = storyOf(p.sequences, cut.sequenceId), notes = finishPlan({ ...p, sequences: {} }, plan, fast); expect(notes.length).toBeGreaterThan(0); expect(pics(plan.sequences[0]).length).toBeGreaterThan(pics(p.sequences[cut.sequenceId]).length); expect(storyOf(Object.fromEntries(plan.sequences.map((s) => [s.id, s])), cut.sequenceId)).toEqual(story); });
});
