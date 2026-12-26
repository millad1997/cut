import { clipEnd, createProject, framesToSec, LockedError, Project, type AudioClip, type CaptionClip, type VideoClip } from '@cut/core';
import { describe, expect, test } from 'vitest';
import { applyCleanup, insertMaster, planCleanup, planMaster } from '../../src/long/master.ts';
import { addOwn, chapterTimes, compareExcerpt, editLongform, frameOf, keepPart, keptParts, longform, putAllBack, nextBest, nudgeSelect, putBack, sameMusic, secondAt, setStatus, swapSelect, takeOut, type Select } from '../../src/long/model.ts';
import { madeFrom } from '../../src/long/selects.ts';
import { reels } from '../../src/material.ts';
import { findStories } from '../../src/stories.ts';
import { talk } from '../helpers.ts';

const LINES: [string, string, number?][] = [
  ['h', 'Why do you open the bakery at four in the morning?', 0.5], ['g', 'Because um the nurses change shift at five and they are hungry.', 1.9], ['g', 'I threw away half of my bread in the first year.', 0.4], ['g', 'Then one nurse knocked on the window and asked for something warm.', 2.4],
  ['h', 'What is the worst thing that ever happened here?', 2.2], ['g', 'I delivered a wedding cake to the wrong wedding in the same street.', 0.6], ['g', 'Then the other bride called and I ran back.', 1.6], ['g', 'They had already cut it.', 1.4],
];
function project() {
  const m = talk(LINES), p = createProject('t', {}, 'prj_test');
  p.assets = m.assets; p.transcripts = m.transcripts;
  const a = p.assets.a, r = reels(m)[0];
  a.video!.durationSec = a.audio!.durationSec = Math.ceil(r.lines.at(-1)!.t1 + 2); a.video!.fps = 25;
  const id = insertMaster(p, planMaster(a, p.transcripts.tr_a, [{ id: 'ch1', t: 0, title: 'Opening hours' }, { id: 'ch2', t: r.lines[4].t0 - 0.2, title: 'The cake' }]), { shots: '', sound: '' });
  return { p: Project.parse(p), id, r, stories: findStories(m).stories };
}
const text = (p: Project, id: string) => p.sequences[id].tracks.find((t) => t.kind === 'caption')!.clips.map((c) => (c as CaptionClip).text).join(' ');
const av = (p: Project, id: string) => p.sequences[id].tracks.filter((t) => t.kind !== 'caption').map((t) => t.clips as (VideoClip | AudioClip)[]);
const solid = (p: Project, id: string) => { for (const clips of av(p, id)) { let at = 0; for (const c of clips) { expect(c.start).toBe(at); at = clipEnd(c); } expect(at).toBe(p.sequences[id].duration); } };

describe('the master', () => {
  test('is the whole recording with linked sound, subtitles and chapters', () => {
    const { p, id } = project(), s = p.sequences[id], [pic, snd] = av(p, id);
    expect(s.role).toBe('master'); expect(s.fps).toEqual({ num: 25, den: 1 });
    expect(pic[0].linkId).toBe(snd[0].linkId); expect(pic[0].duration).toBe(s.duration);
    expect(text(p, id)).toContain('wedding cake');
    expect(s.markers.filter((m) => m.data?.chapter).map((m) => m.label)).toEqual(['Opening hours', 'The cake']);
    expect(p.cuts[0].post.caption).toMatch(/^0:00 Opening hours\n0:\d\d The cake$/);
  });
  test('a cleanup takes out hesitations and long pauses, and every one can be put back alone', () => {
    const { p, id, r, stories } = project(), before = structuredClone(p.sequences[id]), plan = planCleanup(r, 'tight', stories);
    expect(plan.some((x) => x.kind === 'hesitation' && /um/i.test(x.text ?? ''))).toBe(true);
    const done = applyCleanup(p, id, 'tight', plan), m = longform(p).masters[id];
    expect(done.removed).toBe(plan.length); solid(p, id);
    expect(p.sequences[id].duration).toBeLessThan(before.duration); expect(text(p, id)).not.toMatch(/\bum\b/);
    for (const x of m.removals) expect(frameOf(p.sequences[id], m, (x.from + x.to) / 2)).toBeNull();
    // One goes back; the others stay out.
    const um = m.removals.find((x) => x.kind === 'hesitation')!, at = p.sequences[id].duration;
    putBack(p, id, um.id); solid(p, id);
    expect(p.sequences[id].duration - at).toBe(Math.round((um.to - um.from) * 25)); expect(text(p, id)).toMatch(/\bum\b/i); expect(m.removals.filter((x) => x.out).length).toBe(plan.length - 1);
    // In any order, back to exactly the recording.
    for (const x of [...m.removals].sort((a, b) => a.text?.localeCompare(b.text ?? '') || b.to - a.to)) putBack(p, id, x.id);
    solid(p, id);
    expect(p.sequences[id].duration).toBe(before.duration); expect(av(p, id).map((c) => c.length)).toEqual([1, 1]);
    expect(av(p, id)[0][0].sourceIn).toBe(0); expect(text(p, id).toLowerCase().replace(/[^a-z ]/g, '')).toBe(before.tracks.find((t) => t.kind === 'caption')!.clips.map((c) => (c as CaptionClip).text).join(' ').toLowerCase().replace(/[^a-z ]/g, ''));
    expect(() => Project.parse(p)).not.toThrow();
  });
  test('sound and picture show the same second everywhere, and the subtitles sit on their words', () => {
    const { p, id, r, stories } = project(); applyCleanup(p, id, 'tight', planCleanup(r, 'tight', stories));
    const s = p.sequences[id], m = longform(p).masters[id], [pic] = av(p, id), words = p.transcripts.tr_a.words;
    for (let f = 0; f < s.duration; f += 7) { const c = pic.find((x) => f >= x.start && f < clipEnd(x))!; expect(c.sourceIn + framesToSec(f - c.start, s.fps)).toBeCloseTo(secondAt(s, m, f)!, 5); }
    for (const c of s.tracks.find((t) => t.kind === 'caption')!.clips as CaptionClip[]) for (const w of c.words) { const sec = secondAt(s, m, c.start + w.f0)!; expect(words.some((x) => x.text.toLowerCase().replace(/\W/g, '') === w.text.toLowerCase().replace(/\W/g, '') && Math.abs(x.t0 - sec) < 0.05)).toBe(true); }
  });
  test('the pause before the line a story comes to stays', () => { const { r, stories } = project(), last = r.lines.at(-1)!, plan = planCleanup(r, 'light', stories); expect(plan.some((x) => x.from > r.lines.at(-2)!.t1 - 0.1 && x.to < last.t0 + 0.1)).toBe(false); });
  test('approved parts are not moved', () => {
    const { p, id, r, stories } = project(), s = p.sequences[id];
    s.locks.push({ id: 'l1', from: s.duration - 40, to: s.duration, trackIds: [], what: ['trims'], reason: 'approved ending' });
    const was = JSON.stringify(p.sequences[id]);
    expect(() => takeOut(p, id, planCleanup(r, 'tight', stories).map((x) => { editLongform(p).masters[id].removals.push(x); return x; }))).toThrow(LockedError);
    expect(JSON.stringify(p.sequences[id])).toBe(was);
  });
  test('chapters move with the cleanup', () => { const { p, id, r, stories } = project(), m = editLongform(p).masters[id], was = chapterTimes(p.sequences[id], m)[1].sec; applyCleanup(p, id, 'tight', planCleanup(r, 'tight', stories)); expect(chapterTimes(p.sequences[id], editLongform(p).masters[id])[1].sec).toBeLessThan(was); });
});

describe('selects', () => {
  const sel = (id: string, t0: number, t1: number, strength: number): Select => ({ id, key: id, assetId: 'a', t0, t1, found: [t0, t1], title: id, opens: '', pays: '', why: [], cautions: [], strength, status: 'proposed', about: [id], cutIds: [] });
  const list = () => { const { p, id } = project(); editLongform(p).selects = { request: { count: 1, targetSec: [5, 20], exclude: [], avoid: [], assetIds: [] }, foundAt: '', items: [sel('one', 1, 8, 0.9)], bench: [sel('twin', 2, 8, 0.85), sel('two', 15, 22, 0.8)], aside: [], strong: 1, note: [] }; return { p, id }; };
  test('swapping takes the next best that does not use the same seconds', () => { const { p, id } = list(); expect(nextBest(longform(p).selects!, 'one')!.id).toBe('twin'); setStatus(p, 'one', 'approved'); expect(p.sequences[id].markers.some((m) => m.data?.select === 'one' && m.label.startsWith('Approved'))).toBe(true); expect(swapSelect(p, 'one').id).toBe('twin'); expect(swapSelect(p, 'twin').id).toBe('two'); expect(() => swapSelect(p, 'two')).toThrow(/nothing else/); });
  test('an end moves by whole words and never into one', () => { const { p } = list(), w = p.transcripts.tr_a.words, s = () => longform(p).selects!.items[0]; const t0 = s().t0; nudgeSelect(p, 'one', 'in', 'word', 1); expect(s().t0).toBeGreaterThan(t0); expect(w.some((x) => s().t0 > x.t0 && s().t0 < x.t1)).toBe(false); nudgeSelect(p, 'one', 'out', 'sentence', 1); const last = w.findLast((x) => x.t1 <= s().t1)!; expect(last.text).toMatch(/[.?!]$/); });
  test('holding subtitles holds the edit points under them', () => { const { p, id } = project(); keepPart(p, id, 'captions', true); expect(keptParts(p.sequences[id])).toEqual(['trims', 'captions']); keepPart(p, id, 'trims', false); expect(keptParts(p.sequences[id])).toEqual([]); });
  test('what was put back stays in when cleaned again, and a level starts afresh once everything is back', () => {
    const { p, id, r } = project(), plan = planCleanup(r, 'tight'), m = () => longform(p).masters[id], all = applyCleanup(p, id, 'tight', plan).removed; expect(all).toBeGreaterThan(1);
    putBack(p, id, m().removals[0].id); expect(applyCleanup(p, id, 'tight', plan).removed).toBe(all - 1);
    putAllBack(p, id, m().removals.map((x) => x.id)); solid(p, id); expect(applyCleanup(p, id, 'tight', plan).removed).toBe(all);
  });
  test('the full version does not count as a cut made from every passage', () => { const { p, id } = project(); p.cuts = [{ id: 'cut_m', sequenceId: id } as Project['cuts'][number]]; expect(madeFrom(p)).toEqual([]); });
  test('a passage chosen by hand is approved, but not one that somebody asked to leave out', () => {
    const { p } = list(); expect(addOwn(p, 'a', 1, 6)).toMatchObject({ status: 'approved', own: true, cautions: [] });
    expect(addOwn(p, 'a', 10, 14, 'The speaker asked to leave this out.')).toMatchObject({ status: 'proposed', cautions: ['The speaker asked to leave this out.'] });
    const n = longform(p).selects!.items.length; addOwn(p, 'a', 1, 6); expect(longform(p).selects!.items).toHaveLength(n);
  });
  test('approved music counts as kept when only its length follows the cut, and as changed when it is another piece', () => {
    const { p, id } = project(), bed = (seq: Project['sequences'][string], duration: number, gain: number) => { const like = seq.tracks.find((t) => t.kind === 'audio')!, c = like.clips[0] as AudioClip; seq.tracks.push({ ...structuredClone(like), id: 'trk_music', clips: [{ ...structuredClone(c), id: 'clp_music', bus: 'music', linkId: undefined, start: 0, duration, gain }] }); };
    const shorter = structuredClone(p), other = structuredClone(p); bed(p.sequences[id], 300, -20); bed(shorter.sequences[id], 200, -20); bed(other.sequences[id], 300, -14);
    expect(compareExcerpt(p, shorter, id).music).toBe('changed'); expect(sameMusic(p.sequences[id], shorter.sequences[id])).toBe(true);
    expect(compareExcerpt(p, other, id)).toEqual({ trims: 'same', captions: 'same', framing: 'same', music: 'changed' }); expect(sameMusic(p.sequences[id], other.sequences[id])).toBe(false);
  });
});
