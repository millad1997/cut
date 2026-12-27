import { createProject, type StoryIdea } from '@cut/core';
import { CutBuilder, getLook, LOOKS, layoutFor, recipeFor } from '@cut/director';
import { describe as group, expect, it } from 'vitest';
import { adjustLook, describe, disagreements, isChanged, learnedOf, learnLook, resetGroup, resolveLook } from '../src/look.ts';
import { GROUPS } from '../src/types.ts';
import { FAST, measurement, project, SLOW } from './things.ts';

const fast = () => learnLook({ references: [FAST()], id: 'look_fast', label: 'Quick one', now: '2026-01-01' }), slow = () => learnLook({ references: [SLOW()], id: 'look_slow', label: 'Slow one', now: '2026-01-01' });

group('learning a look', () => {
  it('starts from the nearest of CUT’s own looks and says why', () => {
    expect(fast().learned.base).toBe('creator'); expect(slow().learned.base).toBe('documentary');
    expect(fast().learned.baseWhy).toMatch(/^Creator is the nearest .* both have .+\.$/);
  });
  it('moves every group towards the reference', () => {
    const f = fast(), s = slow();
    expect(f.motion.shot.even).toBeCloseTo(1, 1); expect(s.motion.shot.even).toBeCloseTo(5, 0);
    expect(f.type.caption).toMatchObject({ size: 96, uppercase: true, weight: 800 }); expect(f.type.caption.stroke).toBeTruthy();
    expect(s.type.caption).toMatchObject({ uppercase: false }); expect(s.type.caption.box).toBeTruthy(); expect(s.type.caption.stroke).toBeUndefined();
    expect(f.captions).toMatchObject({ preset: 'punchy', y: 0.6 }); expect(s.captions.preset).toBe('standard');
    expect(f.motion).toMatchObject({ cut: { type: 'whip' }, cutShare: 0.23 }); expect(s.motion).toMatchObject({ cut: { type: 'dissolve' }, cutShare: 0.5 });
    expect((s.framing.grade.find((g) => g.type === 'color')!.params as { saturation: number }).saturation).toBeLessThan(0.7);
    expect(s.framing.grade.some((g) => g.type === 'shake')).toBe(true);
    expect(f.sound.bpm).toBe(128); expect(s.sound.beds).toEqual([]);
  });
  it('is exactly the built-in look when every group is off or at 0', () => {
    for (const mix of [{ on: false }, { amount: 0 }]) {
      const { learned: _l, id: _i, label: _n, blurb: _b, ...rest } = adjustLook(fast(), { mix: Object.fromEntries(GROUPS.map((g) => [g, mix])) }), { id: _i2, label: _n2, blurb: _b2, ...base } = LOOKS.creator;
      expect({ ...rest, motion: { ...rest.motion, shot: base.motion.shot } }).toEqual(base);
      expect(rest.motion.shot).toEqual(base.motion.shot);
    }
  });
  it('goes halfway at 50 percent', () => { const l = adjustLook(slow(), { mix: { rhythm: { on: true, amount: 50 } } }); expect(l.motion.shot.even).toBeCloseTo((LOOKS.documentary.motion.shot.even + slow().learned.targets.rhythm!.shot) / 2, 1); });
  it('lets one group change without touching the others, and can take it back', () => {
    const l = adjustLook(fast(), { targets: { captions: { size: 60, caps: false } } });
    expect(l.type.caption).toMatchObject({ size: 60, uppercase: false }); expect(l.motion).toEqual(fast().motion); expect(l.framing.grade).toEqual(fast().framing.grade);
    expect(isChanged(l.learned, 'captions')).toBe(true); expect(isChanged(l.learned, 'rhythm')).toBe(false);
    expect(resetGroup(l, 'captions').type.caption).toEqual(fast().type.caption);
  });
  it('refuses values that make no sense', () => { expect(() => adjustLook(fast(), { targets: { rhythm: { shot: -3 } } })).toThrow(); expect(() => adjustLook(fast(), { base: 'nope' })).toThrow(/no look called/); });
  it('switches groups off when nothing was measured', () => { const l = learnLook({ references: [measurement({ captions: false, sound: false })], id: 'look_q', label: 'x' }); expect(l.learned.targets.captions).toBeNull(); expect(l.learned.mix.captions.on).toBe(false); expect(l.type.caption).toEqual(getLook(l.learned.base).type.caption); expect(describe(l.learned.references, 'sound')).toBe('There is no sound to learn from.'); });
  it('says so when references disagree', () => { const d = disagreements([FAST(), SLOW()]); expect(d.rhythm).toMatch(/^These references do not agree: their shots last 1\.0 s and 5\.0 s\./); expect(d.sound).toBeTruthy(); expect(disagreements([FAST(), FAST()])).toEqual({}); });
  it('does not describe one reference as if it were all of them', () => {
    expect(describe([FAST()], 'rhythm')).toMatch(/\d+% of the cuts land on the beat/); expect(describe([SLOW(), FAST()], 'rhythm')).toMatch(/In reference 2, \d+% of the cuts land/); expect(describe([FAST(), FAST()], 'captions')).toMatch(/, heavy white letters with an outline, in capitals\.$/); expect(describe([FAST(), SLOW()], 'captions')).toMatch(/One has heavy white letters with an outline, in capitals; another has .* on a panel\.$/);
  });
  it('survives a round trip through a project file and rejects a damaged one', () => {
    const l = JSON.parse(JSON.stringify(fast())), learned = learnedOf(l)!;
    expect(resolveLook({ id: l.id, label: l.label, learned })).toEqual(fast());
    expect(learnedOf({ ...l, learned: { ...l.learned, targets: { rhythm: { shot: 'x' } } } })).toBeNull(); expect(learnedOf(LOOKS.creator)).toBeNull();
  });
  it('keeps numbers only: no words, names, pictures or paths', () => {
    const text = JSON.stringify(fast().learned.references);
    expect(text).not.toMatch(/\/|\\|data:|\.mp4|http/);
    const strings = new Set<string>(), walk = (v: unknown): void => { if (typeof v === 'string') strings.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(JSON.parse(text));
    for (const s of strings) expect(s).toMatch(/^(good|fair|low|none|left|center|right|mixed|light|regular|bold|heavy|faces|movement|#[0-9a-f]{6})$/i);
  });
});

group('using a learned look for new cuts', () => {
  const idea = { id: 'i', archetype: 'demonstration', evidence: [] } as unknown as StoryIdea;
  it('is accepted by getLook, recipeFor and CutBuilder', () => {
    const p = createProject('x'), look = JSON.parse(JSON.stringify(fast()));
    p.looks[look.id] = look; p.assets = project().assets;
    const r = recipeFor('shorts', idea, { project: p, narrator: null, research: null }, { look: look.id });
    expect(r.look.id).toBe('look_fast'); expect(r.captionPreset).toBe('punchy'); expect(r.shotSec).toBeCloseTo(1, 1); expect(r.captionY).toBeCloseTo(0.6 * 1920, -1);
    const b = new CutBuilder({ project: p, name: 'x', scope: 'x', recipe: r });
    for (let i = 0; i < 9; i++) b.videoClip('a', { from: i * 2, to: i * 2 + 1.5, sound: 'none' });
    b.bed({ style: 'skip' });
    const { sequence } = b.build(), clips = sequence.tracks.find((t) => t.name === 'Picture')!.clips;
    // 0.23 of 8 joins: two whips, not eight.
    expect(clips.filter((c) => 'in' in c && c.in).length).toBe(2);
    expect(sequence.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'synth')).toMatchObject({ params: { style: 'skip', bpm: 128 } });
  });
  it('keeps words clear of the app’s own caption area wherever the reference had them', () => { const l = adjustLook(fast(), { targets: { captions: { y: 0.95 } } }), lay = layoutFor(l, 'tiktok'); expect(lay.caption.y).toBeLessThan(1920 - 484); });
});
