import { describe, expect, it } from 'vitest';
import { clipEnd, mapTime, Sequence, type CaptureClip, type NarrationResult } from '@cut/core';
import { BuildError, CutBuilder } from '../src/builder.ts';
import { recipeFor } from '../src/recipe.ts';
import { asset, idea, project } from './helpers.ts';

const ctx = (p = project()) => ({ project: p, narrator: null, research: null });
const make = (o: Partial<ConstructorParameters<typeof CutBuilder>[0]> = {}) => new CutBuilder({ project: project(), name: 'Test', scope: 't1', look: 'creator', destination: 'tiktok', ...o });
const words = (s: string, at: number, each = 0.3) => s.split(' ').map((text, i) => ({ text, t0: at + i * each, t1: at + (i + 1) * each - 0.02 }));

describe('laying out shots', () => {
  it('places shots one after another and gives a valid sequence', () => {
    const b = make();
    b.captureClip('cap', { from: 0, to: 2 }); const v = b.videoClip('vid', { from: 5, to: 7.5 });
    const { sequence, warnings } = b.build();
    expect(Sequence.parse(sequence)).toEqual(sequence);
    expect(v.picture.start).toBe(60); expect(sequence.duration).toBe(135); expect(warnings).toEqual([]);
    expect(v.sound).toMatchObject({ bus: 'voice', sourceIn: 5, start: 60, linkId: v.picture.linkId });
  });
  it('gives the same file for the same calls', () => {
    const go = () => { const b = make(); b.hook('Six friends. Eight weekends.'); b.captureClip('cap', { from: 0, to: 3 }); b.bed(); return b.build().sequence; };
    expect(go()).toEqual(go());
  });
  it('puts tap sounds on the captured taps, through retiming and skips', () => {
    const b = make(), c = b.captureClip('cap', { at: 1, spans: [{ from: 0.5, to: 2.5, dur: 1 }, { from: 5.5, to: 7, dur: 1.5 }] });
    const taps = b.build().sequence.tracks.flatMap((t) => t.clips).filter((x) => x.kind === 'synth' && x.bus === 'sfx');
    expect(taps.map((t) => t.start)).toEqual([1, 2, 6].map((s) => c.start + frameOf(c, s)));
    expect(b.timeOf(c, 6)).toBeCloseTo(2.5, 2); expect(b.timeOf(c, 4)).toBeNull();
  });
  it('overlaps shots only by the length of the transition, without moving the cut', () => {
    const b = make({ look: 'premium-minimal' });
    const a = b.captureClip('cap', { from: 0, to: 2 }), c = b.captureClip('cap', { from: 3, to: 5 });
    expect(c.start).toBe(60); expect(c.in?.type).toBe('dissolve'); expect(clipEnd(a) - c.start).toBe(c.in!.frames);
    expect(mapTime(a.timeMap, clipEnd(a) - 1)).toBeCloseTo(2, 5); // held, not running into the next state
  });
  it('explains mistakes in words', () => {
    const b = make();
    b.captureClip('cap', { from: 0, to: 2 });
    expect(() => b.captureClip('cap', { at: 1, from: 0, to: 2, transition: null })).toThrow(/overlaps/);
    expect(() => b.captureClip('cap', { from: 7, to: 12 })).toThrow(/only 8\.00 s long/);
    expect(() => b.captureClip('nope')).toThrow(BuildError);
    expect(() => make().build()).toThrow(/no pictures/);
  });
  it('reports a hole in the picture', () => { const b = make(); b.captureClip('cap', { at: 1, from: 0, to: 2 }); expect(b.build().warnings.join()).toMatch(/Nothing is on the picture track from 0\.00 to 1\.00/); });
  it('makes J and L cuts and stays inside the source', () => {
    const b = make(); b.videoClip('vid', { from: 4, to: 6 }); const { picture, sound } = b.videoClip('vid', { from: 10, to: 12, lead: 0.5, trail: 0.4 });
    expect(sound!.start).toBe(picture.start - 15); expect(sound!.sourceIn).toBeCloseTo(9.5); expect(sound!.duration).toBe(60 + 15 + 12);
    expect(b.build().sequence.tracks.filter((t) => t.name.startsWith('Voice'))).toHaveLength(2);
  });
});
const frameOf = (c: CaptureClip, s: number) => { for (let f = 0; f <= c.duration; f++) if (mapTime(c.timeMap, f) >= s - 0.004 && mapTime(c.timeMap, f) < s + 0.08) return f; return -1; };

describe('words', () => {
  it('sizes a hook to its space and keeps it readable', () => {
    for (const look of ['premium-minimal', 'editorial', 'creator', 'documentary', 'fast-tutorial', 'experimental', 'handmade']) {
      const h = make({ look }).hook('Six friends. Eight weekends. Can we even go?');
      expect(h.style.size, look).toBeGreaterThanOrEqual(76); expect(h.style.size, look).toBeLessThanOrEqual(150); expect(h.duration / 30, look).toBeGreaterThan(2.5);
    }
  });
  it('makes subtitles that never overlap, with word times', () => {
    const b = make(); b.captureClip('cap', { from: 0, to: 8 });
    const caps = b.captionsFromWords(words('Everybody said they were free in May and then nobody was free in May', 0.4));
    for (let i = 1; i < caps.length; i++) expect(caps[i].start).toBeGreaterThanOrEqual(clipEnd(caps[i - 1]));
    expect(caps[0].words[0]).toMatchObject({ text: 'Everybody', f0: 0 });
  });
  it('moves subtitles away while a headline has their place', () => {
    const b = make({ look: 'premium-minimal' }); b.captureClip('cap', { from: 0, to: 8 });
    b.hook('Six friends. Eight weekends.', { to: 2 });
    b.captionsFromWords([...words('Nobody can agree.', 0.5), ...words('Then this happens.', 4)]);
    const caps = b.build().sequence.tracks.find((t) => t.kind === 'caption')!.clips;
    expect(caps.map((c) => c.kind === 'caption' && c.y)).toEqual([b.layout.caption.alt, undefined]);
  });
  it('keeps subtitles off the thing being pointed at', () => {
    for (const look of ['creator', 'documentary', 'premium-minimal', 'fast-tutorial']) {
      const b = make({ look }), target: [number, number, number, number] = [14, 543, 362, 124];
      const c = b.captureClip('cap', { from: 6.2, to: 8, dur: 4, view: b.viewFor('cap', target), highlights: [{ rect: target }] });
      b.captionLines([{ text: 'One weekend works for all six of them.', at: 0.5, to: 3.5 }]);
      const cue = b.build().sequence.tracks.find((t) => t.kind === 'caption')!.clips[0], at = b.locate(c, target, 2), y = (cue.kind === 'caption' && cue.y) || b.layout.caption.y;
      expect(y + 60 <= at[1] || y - 60 >= at[1] + at[3], `${look}: ${y} vs ${at}`).toBe(true);
    }
  });
  it('maps transcript words through a retimed clip', () => {
    const p = project(); p.transcripts.tr = { id: 'tr', assetId: 'vid', lang: 'en', engine: 't', words: [{ t0: 5, t1: 5.4, text: 'Listen.' }, { t0: 9, t1: 9.4, text: 'Later' }], sentences: [], speakers: {}, imported: false };
    const b = make({ project: p }); b.captureClip('cap', { from: 0, to: 1 });
    const { sound } = b.videoClip('vid', { from: 4, to: 6, speed: 2 });
    const heard = b.wordsIn(sound!, 'tr');
    expect(heard).toHaveLength(1); expect(heard[0].t0).toBeCloseTo(1.5); expect(heard[0].t1).toBeCloseTo(1.7);
  });
  it('places narration with subtitles on the measured words', () => {
    const b = make(); b.captureClip('cap', { from: 0, to: 4 });
    const n: NarrationResult = { asset: asset('nar', { kind: 'audio', video: undefined }), lines: [{ id: 'a', text: 'Tap the last person.', t0: 1, t1: 2.2, words: words('Tap the last person.', 1) }] };
    const [said] = b.narrate(n, [{ id: 'a', at: 0.5 }]);
    expect(said.from).toBe(0.5); expect(said.clip.sourceIn).toBeCloseTo(0.933, 2); expect(b.assets).toHaveLength(1);
    expect(b.build().sequence.tracks.find((t) => t.kind === 'caption')!.clips[0].start).toBe(15);
  });
});

describe('music', () => {
  it('cuts to the beat and ends a loop on a bar line', () => {
    const recipe = recipeFor('reels', idea(), ctx());
    expect(recipe.ending).toBe('loop');
    const b = new CutBuilder({ project: project(), name: 'Loop', scope: 'lp', recipe });
    const bpm = b.useBeat()!.bpm, beat = 60 / bpm;
    b.captureClip('cap', { from: 0, to: b.snap(3.9) }); expect(Math.abs(b.now / beat - Math.round(b.now / beat))).toBeLessThan(0.05);
    b.captureClip('cap', { from: 4, to: 7.6 });
    const end = b.endOnBar(4); b.bed();
    const { sequence } = b.build(), bed = sequence.tracks.find((t) => t.name === 'Music')!.clips[0];
    expect(Math.abs(end / (beat * 4) - Math.round(end / (beat * 4)))).toBeLessThan(0.02);
    expect(bed).toMatchObject({ kind: 'synth', generator: 'bed', start: 0, duration: sequence.duration, fadeOut: 0, params: { loop: 1 } });
  });
  it('makes room under speech, or under the original sound when nobody speaks over it', () => {
    const duck = (sound: 'voice' | 'ambient') => { const b = make(); b.videoClip('vid', { from: 0, to: 2, sound }); b.bed({ style: 'pocket' }); return b.build().sequence.buses.find((x) => x.id === 'music')!.duck!.by; };
    expect(duck('voice')).toBe('voice'); expect(duck('ambient')).toBe('source');
  });
});
