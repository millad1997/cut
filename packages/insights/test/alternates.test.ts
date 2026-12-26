import { describe, expect, it } from 'vitest';
import { clipEnd, flattenAudio, mapTime, Project, stableStringify, type CaptionClip, type Clip, type Cut, type Evidence, type VideoClip } from '@cut/core';
import { alternateOptions, contentHash, creativeVersion, findDrops, proposeAlternate, type Alternate, type AlternateKind } from '../src/index.ts';
import { audio, cue, curve, makeProject, text } from './helpers.ts';

const at = (p: Project, cut: Cut, s: number) => findDrops(curve([[s, s + 0.6, 0.3]]), p, 'main', { cut }).drops[0];
function make(kind: AlternateKind, sec: number, tweak?: (p: Project) => void): { p: Project; cut: Cut; r: Alternate; root: Project['sequences'][string]; all: Project } {
  const { project: p, cut } = makeProject();
  tweak?.(p);
  const before = stableStringify(p), r = proposeAlternate(p, cut, at(p, cut, sec), { kind, curve: curve([[sec, sec + 0.6, 0.3]]) });
  if (!r.ok) throw new Error(r.skipped[0].why);
  expect(stableStringify(p), 'the original must not change').toBe(before);
  const all = { ...p, sequences: { ...p.sequences, ...Object.fromEntries(r.sequences.map((s) => [s.id, s])) }, cuts: [...p.cuts, r.cut] };
  expect(Project.safeParse(JSON.parse(JSON.stringify(all))).error).toBeUndefined();
  for (const t of all.sequences[r.cut.sequenceId].tracks) t.clips.reduce((end, c) => { expect(c.start, `${t.name}: clips overlap`).toBeGreaterThanOrEqual(end); return clipEnd(c); }, 0);
  return { p, cut, r, root: all.sequences[r.cut.sequenceId], all };
}
const named = (r: { tracks: { clips: Clip[] }[] }) => Object.fromEntries(r.tracks.flatMap((t) => t.clips.map((c) => [c.id, [c.start, c.duration]])));
const why = (kind: AlternateKind, sec: number, tweak: (p: Project, cut: Cut) => void) => { const { project: p, cut } = makeProject(); tweak(p, cut); const r = proposeAlternate(p, cut, at(p, cut, sec), { kind }); return r.ok ? 'made it' : r.skipped[0].why; };

describe('one-change alternates', () => {
  it('moves the result forward, with its sound and subtitle, and nothing else', () => {
    const { r, root, cut } = make('payoff-forward', 5.8);
    // The drop is in the second setup shot, so the result lands at the start of that shot.
    expect(named(root)).toMatchObject({ opening: [0, 60], pageStill: [60, 90], result: [150, 90], resultSound: [150, 90], c3: [156, 60], second: [240, 90], c2: [242, 80], tail: [330, 120], label: [60, 390], bed: [0, 450] });
    expect(root.duration).toBe(450);
    expect(r.verified).toMatchObject({ framesCompared: 450, framesChanged: 0, framesRemoved: 0 });
    expect(r.verified.unchangedThroughout).toContain('bed');
    expect(r.cut).toMatchObject({ approved: false, promise: { paidAtFrame: 170 }, derivedFrom: { cutId: cut.id } });
    expect(r.cut.covers).toEqual([{ frame: 0, label: 'first' }, { frame: 180, label: 'date' }]);
    expect(root.markers.map((m) => [m.id, m.frame])).toEqual([['m1', 60], ['m2', 170]]);
    expect(r.prediction).toMatchObject({ metric: 'retention', direction: 'up' });
    expect(r.prediction.minimumDifference).toBeGreaterThanOrEqual(3);
    expect(r.prediction.text).toMatch(/Believe a gap of \d+ points or more, with about [\d,]+ views/);
  });
  it('trims the few wordless frames that a subtitle or a voice stays past a cut, and says those frames changed', () => {
    const { r, root } = make('payoff-forward', 5.8, (p) => {
      const [, , captions, sound] = p.sequences.main.tracks, c1 = captions.clips.find((c) => c.id === 'c1') as CaptionClip;
      captions.clips[1] = { ...cue('c2', 160, 76, 'Then you wait for the last person.'), duration: 84 }; // last word ends at 236, the cut is at 240
      c1.duration = 90; c1.words.forEach((w) => { w.f0 += 50; w.f1 += 50; });
      sound.clips.unshift(audio('setupVoice', 100, 142, 5, { bus: 'voice', fadeOut: 2 })); (sound.clips[1] as { start: number }).start = 242; (sound.clips[1] as { duration: number }).duration = 88;
    });
    expect(named(root)).toMatchObject({ result: [150, 90], c2: [250, 80] });
    // Nothing of the setup's voice is left beside the result.
    expect(root.tracks[3].clips.filter((c) => 'bus' in c && c.bus === 'voice').every((c) => clipEnd(c) <= 150 || c.start >= 240)).toBe(true);
    expect(r.verified.framesChanged).toBeGreaterThan(0);
    expect(r.verified.framesCompared + r.verified.framesChanged).toBe(450);
    expect(r.cut.warnings.join()).not.toMatch(/blend/);
  });
  it('never trims a word', () => {
    expect(why('payoff-forward', 5.8, (p) => { p.sequences.main.tracks[2].clips[1] = cue('c2', 160, 85, 'Then you wait for the last person.'); })).toMatch(/runs across the edit/);
  });
  const story = (p: Project, id: string, roles: Evidence['roles']) => { p.evidence[`e_${id}`] = { id: `e_${id}`, studio: 'footage', kind: 'visual', roles, claim: id, basis: 'observed', source: { assetId: 'film', t0: 0, t1: 1 }, strength: 1, context: [], data: {} } as Evidence; (p.sequences.main.tracks[0].clips.find((c) => c.id === id) as Clip).evidenceId = `e_${id}`; };
  it('never lets a failed attempt seem to have worked: with one in the story the result goes straight after the opening', () => {
    const { r, root } = make('payoff-forward', 5.8, (p) => { story(p, 'pageStill', ['attempt', 'failure']); });
    expect(named(root)).toMatchObject({ opening: [0, 60], result: [60, 90], pageStill: [150, 90], second: [240, 90], tail: [330, 120] });
    expect(r.change.summary).toMatch(/moved to 2 s, straight after the opening/);
    expect(r.cut.warnings.join(' ')).toMatch(/before the attempts that led to it/);
  });
  it('keeps a reaction next to the result that caused it', () => {
    const { r, root } = make('payoff-forward', 5.8, (p) => { story(p, 'tail', ['reaction']); });
    expect(named(root)).toMatchObject({ result: [150, 90], tail: [240, 120], second: [360, 90] });
    expect(r.change.summary).toMatch(/its shot and the reaction to it moved/);
    expect(r.cut.warnings.join(' ')).toMatch(/now ends on the setup/);
  });
  it('lets a whoosh travel with the shot it leads into, and a hit ring out after the one it ends', () => {
    const sfx = (id: string, start: number, duration: number): Clip => ({ id, kind: 'synth', name: id, start, duration, locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, fx: [], bus: 'sfx', generator: 'whoosh', params: {}, seed: 1 });
    const { r, root } = make('payoff-forward', 5.8, (p) => { p.sequences.main.tracks.push({ ...structuredClone(p.sequences.main.tracks[3]), id: 'FX', name: 'Effects', clips: [sfx('whoosh', 234, 18), sfx('hit', 320, 40)] }); });
    // The result went from 240 to 150, and what followed it stayed at 330.
    expect(named(root)).toMatchObject({ result: [150, 90], whoosh: [144, 18], hit: [320, 40] });
    expect(r.verified.framesCompared + r.verified.framesChanged).toBe(450);
    expect(r.verified.framesChanged).toBeGreaterThanOrEqual(6);
  });
  it('does not take a described sound for an unfinished sentence', () => {
    const { r } = make('payoff-forward', 5.8, (p) => { const c = p.sequences.main.tracks[2].clips; c[2] = { ...cue('c3', 246, 83, 'x'), text: '[same sound, no hum]', words: [] }; c[3] = cue('c4', 332, 90, 'Oh wow.'); });
    expect(r.change.kind).toBe('payoff-forward');
  });
  it('takes slack out of the setup without touching words, taps or the music', () => {
    const { r, root, all } = make('tighten-setup', 4);
    const n = 450 - root.duration;
    expect(n).toBeGreaterThanOrEqual(12);
    expect(named(root)).toMatchObject({ result: [240 - n, 90], c3: [246 - n, 60], tail: [330 - n, 120], label: [60, 390 - n], bed: [0, 450 - n] });
    expect(flattenAudio(all, root.id).filter((a) => a.clip.id === 'bed')).toHaveLength(1);
    expect(r.verified).toMatchObject({ framesCompared: 450 - n, framesRemoved: n });
    expect(root.tracks[2].clips.map((c) => (c as { text: string }).text)).toEqual(['Everyone picks their free weekends.', 'Then you wait for the last person.', 'Only one date is left.', 'So who is booking it?']);
    expect(r.cut.promise!.paidAtFrame).toBe(260 - n);
  });
  it('swaps only the opening', () => {
    const { r, root, p, all } = make('swap-opening', 0.3);
    expect(root.openings!.active).toBe('b');
    expect(r.verified.framesCompared).toBe(390);
    expect(contentHash(all, root.id, { withoutOpening: true })).toBe(contentHash(p, 'main', { withoutOpening: true }));
    const a = creativeVersion(p, 'main'), b = creativeVersion(all, root.id);
    expect([a.bodyHash === b.bodyHash, a.hash === b.hash, b.openingLabel]).toEqual([true, false, 'The answer first']);
    expect(r.prediction.text, 'compares the two openings that are swapped, whatever note either was written with').toMatch(/^“The answer first” may hold more of the people who see it than “The problem” does\. At 2 s, where both openings join/);
  });
  it('reads a later drop where people left, not where the opening ends', () => {
    const { r } = make('swap-opening', 5.8);
    expect(r.prediction.before.sec).toBeGreaterThan(5.8);
    expect(r.prediction.after.sec).toBe(r.prediction.before.sec);
    expect(r.prediction.text).toMatch(/^“The answer first” may bring in more people who want what comes later than “The problem” does\. At [\d.]+ s, just after the drop,/);
  });
  it('holds the result longer, using real footage and its real sound', () => {
    const { r, root } = make('hold-result', 11);
    expect(named(root)).toMatchObject({ result: [240, 114], resultSound: [240, 114], tail: [354, 120], c4: [364, 90], label: [60, 414], bed: [0, 474] });
    expect(r.verified.framesChanged).toBe(27);
    expect(r.change.summary).toMatch(/0.8 s longer, using more of the original shot/);
  });
  it('freezes the last frame when the footage runs out', () => {
    const { root, r } = make('hold-result', 11, (p) => { p.assets.film.video!.durationSec = 23; p.assets.film.audio!.durationSec = 23; const v = p.sequences.main.tracks[0].clips; v.find((c) => c.id === 'tail')!.name = 'tail'; });
    const v = root.tracks[0].clips.find((c) => c.id === 'result') as { timeMap?: { f: number; s: number }[] };
    expect(v.timeMap!.at(-1)!.s).toBe(v.timeMap!.at(-2)!.s);
    expect(r.change.summary).toMatch(/held on its last frame/);
  });
  it('removes one beat and closes the gap', () => {
    const { r, root } = make('remove-beat', 5.8, (p) => { p.sequences.main.tracks[0].clips[2].beat = 'waiting'; });
    expect(named(root)).toMatchObject({ pageStill: [60, 90], result: [150, 90], tail: [240, 120], label: [60, 300], bed: [0, 360] });
    expect(root.tracks[0].clips.some((c) => c.id === 'second')).toBe(false);
    expect(r.cut.warnings[0]).toMatch(/“Then you wait for the last person.” goes with it/);
  });
  /** The way the director lays shots out: each blend overlaps the end of the shot before it. */
  const blend = (p: Project) => { const [, a, b, c, d] = p.sequences.main.tracks[0].clips as VideoClip[]; a.duration += 8; b.duration += 8; c.duration += 8; for (const x of [b, c, d]) x.in = { type: 'dissolve', frames: 8 }; b.beat = 'waiting'; };
  const starts = (root: Project['sequences'][string]) => root.tracks[0].clips.map((c) => [c.id, c.start, c.duration, 'in' in c && c.in ? 'blend' : 'cut']);
  it('leaves no scrap of the wrong shot behind when blended shots are parted', () => {
    const f = proposeBlended('payoff-forward', 5.8);
    expect(starts(f.root)).toEqual([['opening', 0, 60, 'cut'], ['pageStill', 60, 90, 'cut'], ['result', 150, 90, 'cut'], ['second', 240, 90, 'cut'], ['tail', 330, 120, 'cut']]);
    expect(f.r.verified).toMatchObject({ framesCompared: 426, framesChanged: 24 });
    expect(f.r.cut.warnings.join()).toMatch(/straight cut/);
    const g = proposeBlended('remove-beat', 5.8);
    expect(starts(g.root)).toEqual([['opening', 0, 60, 'cut'], ['pageStill', 60, 90, 'cut'], ['result', 150, 98, 'cut'], ['tail', 240, 120, 'blend']]);
  });
  it('keeps the blend out of the result when holding it', () => {
    const { root, r } = proposeBlended('hold-result', 11);
    expect(starts(root).slice(3)).toEqual([['result', 240, 122, 'blend'], ['tail', 354, 120, 'blend']]);
    const v = root.tracks[0].clips[3] as VideoClip;
    expect(mapTime(v.timeMap!, 89)).toBeCloseTo(20 + 89 / 30, 5);
    expect(mapTime(v.timeMap!, 113)).toBeCloseTo(20 + 89 / 30, 5);
    expect(mapTime(v.timeMap!, 114)).toBeCloseTo(23, 5);
    expect(r.verified).toMatchObject({ framesCompared: 450, framesChanged: 24 });
  });
  const proposeBlended = (kind: AlternateKind, sec: number) => {
    const { project: p, cut } = makeProject();
    blend(p);
    const r = proposeAlternate(p, cut, at(p, cut, sec), { kind });
    if (!r.ok) throw new Error(r.skipped[0].why);
    return { r, root: r.sequences.find((s) => s.id === r.cut.sequenceId)! };
  };
  it('copies everything nested, so the two cuts never share an editable timeline', () => {
    const { p, r } = make('payoff-forward', 5.8);
    expect(r.sequences).toHaveLength(3);
    expect(r.sequences.some((s) => s.id in p.sequences)).toBe(false);
    expect(r.assets).toEqual([]);
  });
});

describe('refusing', () => {
  const lock = (from: number, to: number, what: ('all' | 'captions' | 'music')[] = ['all']) => (p: Project) => { p.sequences.main.locks.push({ id: 'k', from, to, trackIds: [], what, reason: 'approved ending' }); };
  it('respects locked ranges, tracks and clips', () => {
    expect(why('payoff-forward', 5.8, lock(250, 260))).toMatch(/approved ending\) is locked/);
    expect(why('tighten-setup', 4, lock(400, 420))).toMatch(/is locked/);
    expect(why('tighten-setup', 4, lock(400, 420, ['captions']))).toMatch(/is locked/);
    expect(why('tighten-setup', 4, lock(0, 450, ['music']))).toMatch(/is locked/);
    expect(why('swap-opening', 0.3, lock(0, 30))).toMatch(/is locked/);
    expect(why('remove-beat', 5.8, (p) => { p.sequences.main.tracks[0].clips[2].beat = ''; p.sequences.main.tracks[2].locked = true; })).toMatch(/is locked/);
  });
  it('makes a different change when the best one is locked, and says so', () => {
    const { project: p, cut } = makeProject();
    lock(250, 260)(p);
    const r = proposeAlternate(p, cut, at(p, cut, 5.8));
    expect(r.ok && r.change.kind).toBe('swap-opening');
    expect(r.skipped.find((s) => s.kind === 'payoff-forward')!.why).toMatch(/locked/);
  });
  it('leaves the approved ending where it is when the change comes later', () => {
    const { project: p, cut } = makeProject();
    lock(60, 90)(p);
    expect(proposeAlternate(p, cut, at(p, cut, 5.8), { kind: 'payoff-forward' }).ok).toBe(true);
  });
  it('will not cut the result, a correction, a word or a sentence', () => {
    expect(why('remove-beat', 9, () => {})).toMatch(/is the result the cut promises/);
    expect(why('remove-beat', 5.8, (p) => { p.sequences.main.tracks[0].clips[2].beat = 'correction'; })).toMatch(/could change what the video says/);
    expect(why('payoff-forward', 5.8, (p) => { const c = p.sequences.main.tracks[2].clips[1]; c.duration = 95; })).toMatch(/runs across the edit/);
    expect(why('payoff-forward', 5.8, (p) => { const c = p.sequences.main.tracks[2].clips[1] as unknown as { words: { f1: number; text: string }[]; text: string }; c.words.at(-1)!.text = 'person'; c.words.at(-1)!.f1 = 86; })).toMatch(/continues across the edit/);
  });
  it('says why when there is no slack, no result, or only one opening', () => {
    expect(why('payoff-forward', 5.8, (p, cut) => { delete cut.promise; p.sequences.main.markers = []; p.sequences.main.tracks[0].clips.forEach((c) => { delete c.beat; }); })).toMatch(/does not know which moment is the result/);
    expect(why('swap-opening', 0.3, (p) => { p.sequences.main.openings!.variants.pop(); })).toMatch(/only one opening/);
    expect(why('tighten-setup', 13, () => {})).toMatch(/after the result/);
  });
  it('throws the edit away when verification finds anything else changed', () => {
    // A scripted value depends on the length of its own clip, so cutting that clip changes it everywhere.
    expect(why('tighten-setup', 4, (p) => { const c = p.sequences.main.tracks[0].clips[1] as { transform: { rotation: unknown } }; c.transform.rotation = 0; p.sequences.main.tracks[1].clips.splice(0, 0, text('late', 60, 20, 'Hi')); p.sequences.main.tracks[1].clips = p.sequences.main.tracks[1].clips.filter((x) => x.id === 'late'); (p.sequences.main.tracks[0].clips[1] as { effects: unknown[] }).effects = [{ id: 'e', type: 'blur', enabled: true, params: { amount: { expr: 'p * 10' } } }]; })).toMatch(/without disturbing something else/);
  });
  it('lists what is possible for a drop', () => {
    const { project: p, cut } = makeProject(), o = alternateOptions(p, cut, at(p, cut, 5.8));
    expect(o.map((x) => x.kind)).toHaveLength(5);
    expect(o.filter((x) => x.possible).map((x) => x.kind)).toEqual(expect.arrayContaining(['payoff-forward', 'tighten-setup', 'swap-opening']));
    expect(o.find((x) => x.kind === 'hold-result')).toMatchObject({ possible: false, summary: expect.stringMatching(/before the result appeared/) });
    // Nothing later in the video can reach people who left in the first second.
    expect(alternateOptions(p, cut, at(p, cut, 0.2)).filter((x) => x.possible).map((x) => x.kind)).toEqual(['swap-opening']);
  });
});
