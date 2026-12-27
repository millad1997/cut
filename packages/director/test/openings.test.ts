import { describe, expect, it } from 'vitest';
import { activateOpening, flattenAudio, flattenCaptions, type Cut, type Project, type StudioContext } from '@cut/core';
import { CutBuilder } from '../src/builder.ts';
import { checkCut, editNotes } from '../src/check.ts';
import { assembleOpenings, type OpeningSpec } from '../src/openings.ts';
import { finishCut } from '../src/plan.ts';
import { recipeFor } from '../src/recipe.ts';
import { asset, evidence, idea, project } from './helpers.ts';

const p = project();
const ctx: StudioContext = { project: p, projectDir: '/tmp', writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: () => {} };
const say = (s: string, at: number) => s.split(' ').map((text, i) => ({ text, t0: at + i * 0.3, t1: at + i * 0.3 + 0.28 }));
const opening = (hook: string, from: number, o: Partial<OpeningSpec> = {}): OpeningSpec => ({ label: hook, hypothesis: 'More people stay past the first second than with the other openings.', build(b, sec) { b.captureClip('cap', { from, to: from + sec }); b.hook(hook, { to: sec }); }, ...o });

function body(dest: 'tiktok' | 'reels' | 'shorts' = 'tiktok') {
  const recipe = recipeFor(dest, idea(), ctx);
  const b = new CutBuilder({ project: p, recipe, name: 'Body', scope: `c${dest[0]}` });
  b.useBeat();
  b.openingUntil(b.snap(3.2));
  b.captureClip('cap', { from: 0.5, to: 3.5, view: b.viewFor('cap', [14, 188, 362, 342]) });
  const last = b.captureClip('cap', { from: 5, to: 8, evidenceId: 'e2', view: b.viewFor('cap', [14, 543, 362, 124]) });
  b.payoff({ at: b.timeOf(last, 6.4)!, text: 'Only one weekend works', evidenceId: 'e2' });
  b.captionLines([{ text: 'Tap each person.', at: 3.6 }, { text: 'One weekend works for all six.', at: 7.4, to: 9 }]);
  b.endOnBar(2.7); b.bed();
  return { b, recipe };
}
const three = [opening('Six friends. Eight weekends.', 0), opening('Can six friends agree on one weekend?', 1), opening('When you’re the only one planning the trip.', 2)];

describe('assembleOpenings', () => {
  it('makes three openings of exactly the handoff length over one body, with music underneath', () => {
    const { b } = body(), a = assembleOpenings({ main: b, openings: three });
    expect(a.variants.map((v) => v.duration)).toEqual([a.openings.handoff, a.openings.handoff, a.openings.handoff]);
    expect(new Set(a.sequences.flatMap((s) => [s.id, ...s.tracks.map((t) => t.id), ...s.tracks.flatMap((t) => t.clips.map((c) => c.id))])).size).toBe(a.sequences.flatMap((s) => [s.id, ...s.tracks.map((t) => t.id), ...s.tracks.flatMap((t) => t.clips.map((c) => c.id))]).length);
    const project2: Project = { ...p, sequences: Object.fromEntries(a.sequences.map((s) => [s.id, s])) };
    const beds = () => flattenAudio(project2, a.main.id).filter((x) => x.clip.kind === 'synth' && x.clip.generator === 'bed');
    expect(beds()).toHaveLength(1); expect(beds()[0]).toMatchObject({ from: 0, to: a.main.duration });
    const after = () => JSON.stringify(flattenCaptions(project2, a.main.id).filter((c) => c.from >= a.openings.handoff));
    const before = after(), bedBefore = JSON.stringify(beds());
    activateOpening(project2, a.main.id, a.openings.variants[2].id);
    expect(after()).toBe(before); expect(JSON.stringify(beds())).toBe(bedBefore);
  });
  it('refuses openings that cannot be compared fairly', () => {
    const run = (s: OpeningSpec) => () => assembleOpenings({ main: body().b, openings: [s] });
    expect(run(opening('Short', 0, { build: (b) => { b.captureClip('cap', { from: 0, to: 1 }); } }))).toThrow(/ends at 1\.00 s, but the handoff/);
    expect(run(opening('Music', 0, { build: (b, s) => { b.captureClip('cap', { from: 0, to: s }); b.bed(); } }))).toThrow(/contains music/);
    expect(run(opening('No idea', 0, { hypothesis: '' }))).toThrow(/needs a hypothesis/);
    expect(run(opening('Talk', 0, { build: (b, s) => { b.captureClip('cap', { from: 0, to: s }); b.audioClip('vid', { at: 0, from: 0, to: 4 }); } }))).toThrow(/still being said at the handoff/);
  });
});

describe('checkCut', () => {
  const plan = async (dest: 'tiktok' | 'reels' | 'shorts' = 'tiktok') => { const { b, recipe } = body(dest); return finishCut(ctx, { idea: idea(), recipe, builder: b, openings: three }); };
  const merged = (x: Awaited<ReturnType<typeof plan>>): Project => ({ ...structuredClone(p), sequences: structuredClone(Object.fromEntries(x.sequences.map((s) => [s.id, s]))) });
  it('finds nothing to fix in a well-made cut, on every platform', async () => { for (const d of ['tiktok', 'reels', 'shorts'] as const) { const x = await plan(d); expect(x.cut.warnings, d).toEqual([]); expect(x.cut.testPlan.join(' ')).toMatch(/identical/); expect(x.cut.promise?.evidenceId).toBe('e2'); } });
  it('notices each kind of damage', async () => {
    const x = await plan(), cut = x.cut;
    const after = (change: (q: Project, c: Cut) => void) => { const q = merged(x), c = structuredClone(cut); change(q, c); return checkCut(q, c).join('\n'); };
    const main = (q: Project) => q.sequences[cut.sequenceId], clips = (q: Project) => main(q).tracks.flatMap((t) => t.clips);
    expect(after((_q, c) => { c.promise!.paidAtFrame = 95; })).toMatch(/nothing from its source is playing/);
    expect(after((_q, c) => { delete c.promise; })).toMatch(/Nothing records where/);
    expect(after((q) => { q.sequences[main(q).openings!.variants[1].sequenceId].duration -= 3; })).toMatch(/instead of/);
    expect(after((q) => { main(q).master.lufs = -9; })).toMatch(/−14/);
    expect(after((q) => { q.captures.cap.status = 'claim-changed'; })).toMatch(/Film it again/);
    expect(after((q) => { const t = main(q).tracks.find((y) => y.name === 'Picture')!; t.clips.splice(1, 1); })).toMatch(/screen is empty|Only the background/);
    expect(after((q) => { for (const c of clips(q)) if (c.kind === 'caption') c.duration = 8; })).toMatch(/faster than 20 characters/);
    expect(after((q) => { for (const c of clips(q)) if (c.kind === 'caption') { c.y = 1700; } })).toMatch(/TikTok caption area/);
    expect(after((q) => { for (const c of clips(q)) if (c.kind === 'caption') c.text = 'Everyone saves 3 hours'; })).toMatch(/not in the source|claims more/);
    expect(after((q) => { q.evidence.e2 = evidence('e2', '0 weekends work for all six friends.', { roles: ['payoff'] }); })).toMatch(/did not|does not match/);
  });
  it('follows the edit: a fixed note goes, a new one comes, a settled one stays settled, and a studio’s own note is kept', async () => {
    const x = await plan(), q = merged(x), main = q.sequences[x.cut.sequenceId];
    main.master.lufs = -9; main.master.truePeak = 0; // what was wrong when the cut was made
    const checks = checkCut(q, x.cut), [loud, peak] = checks, cut: Cut = { ...x.cut, checks, warnings: ['Listen to this word once.', loud] }; // the studio settled the peak on purpose
    expect(peak).toMatch(/peak limit/);
    expect(editNotes(q, cut)).toEqual(['Listen to this word once.', loud]);
    main.master.lufs = -14;
    expect(editNotes(q, cut)).toEqual(['Listen to this word once.']);
    main.master.normalize = false;
    expect(editNotes(q, cut)).toEqual(['Listen to this word once.', expect.stringMatching(/levelling is off/)]);
  });
  it('flags text that sits on a picture with nothing behind it', async () => {
    const b = new CutBuilder({ project: { ...p, assets: { vid: asset('vid') } }, look: 'creator', destination: 'tiktok', name: 'x', scope: 'x1' });
    b.captureClip('cap', { from: 0, to: 4 }); b.captionsFromWords(say('Six friends and eight weekends.', 0.5));
    b.label('Six friends', { at: 0, to: 3, style: { box: undefined, color: '#FFFFFF' } });
    const { sequence } = b.build(), cut = { ...(await plan()).cut, sequenceId: sequence.id, promise: { text: 'x', paidAtFrame: 30 } };
    expect(checkCut({ ...p, sequences: { [sequence.id]: sequence } }, cut).join()).toMatch(/nothing behind it/);
  });
});
