import { expect, test } from 'vitest';
import { realVoices } from '../../src/long/angles/group.ts';
import { planShots, type SwitchInput } from '../../src/long/angles/switch.ts';

const angles: SwitchInput['angles'] = [{ assetId: 'wide', shows: { h: 0.2, g: 0.2 }, wide: true, from: 0, to: 100 }, { assetId: 'host', shows: { h: 0.4 }, wide: false, from: 0, to: 100 }, { assetId: 'guest', shows: { g: 0.4 }, wide: false, from: 0, to: 100 }];
const say = (speaker: string, from: number, to: number) => ({ from, to, speaker, stops: Array.from({ length: Math.floor((to - from) / 4) }, (_, i) => from + (i + 1) * 4), words: Math.round((to - from) * 3) });
const base = (o: Partial<SwitchInput> = {}): SwitchInput => ({ seconds: 100, talks: [say('h', 0, 6), say('g', 6.5, 40), say('h', 40.5, 45), say('g', 45.4, 100)], angles, joins: [], reactions: [], chapters: [], overrides: [], options: { minShot: 2, reactions: true }, ...o });
const at = (s: ReturnType<typeof planShots>, t: number) => s.find((x) => t >= x.from && t < x.to)!.assetId;
const whole = (s: ReturnType<typeof planShots>, seconds = 100) => { let t = 0; for (const x of s) { expect(x.from).toBeCloseTo(t, 6); t = x.to; } expect(t).toBeCloseTo(seconds, 6); };

test('starts on everybody, then follows whoever talks', () => { const s = planShots(base()); whole(s); expect(at(s, 0.5)).toBe('wide'); expect(at(s, 7.5)).toBe('guest'); expect(at(s, 42)).toBe('host'); });
test('a long answer shows the listener at the end of a sentence', () => { const s = planShots(base()), cut = s.find((x) => x.assetId === 'host' && x.from > 8 && x.to < 39)!; expect(cut.why).toMatch(/listening/); expect((cut.from - 6.5) % 4).toBeCloseTo(0, 3); expect(cut.to - cut.from).toBeGreaterThanOrEqual(1.9); });
test('no shot is shorter than allowed, whatever happens', () => { for (const minShot of [1, 2, 4]) for (const seed of [1, 2, 3]) { const talks: SwitchInput['talks'] = []; let t = 0, k = seed; while (t < 98) { k = (k * 7919 + 13) % 997; const n = 0.4 + (k % 90) / 10; talks.push(say(k % 2 ? 'h' : 'g', t, Math.min(99, t + n))); t += n + (k % 7) / 10; } const s = planShots(base({ talks, options: { minShot, reactions: true }, chapters: [30, 60], joins: [{ t: 25, gone: 2 }, { t: 70, gone: 1 }] })); whole(s); for (const x of s) expect(x.to - x.from).toBeGreaterThanOrEqual(minShot * 0.95 - 1e-6); } });
test('quick back and forth is shown wide', () => { const talks = Array.from({ length: 12 }, (_, i) => say(i % 2 ? 'h' : 'g', 20 + i * 1.6, 21.5 + i * 1.6)), s = planShots(base({ talks: [say('g', 0, 19), ...talks, say('g', 40, 100)] })); expect(at(s, 30)).toBe('wide'); });
test('a chosen angle stays exactly where it was put, and an angle that was not recording is never shown', () => { const s = planShots(base({ overrides: [{ from: 20, to: 23.5, assetId: 'wide' }], angles: angles.map((a) => (a.assetId === 'guest' ? { ...a, from: 12, to: 80 } : a)) })); whole(s); expect(s.find((x) => x.own)).toMatchObject({ from: 20, to: 23.5, assetId: 'wide' }); for (const x of s) if (x.assetId === 'guest') { expect(x.from).toBeGreaterThanOrEqual(12); expect(x.to).toBeLessThanOrEqual(80); } });
test('a join in the talk is hidden behind another angle', () => { const s = planShots(base({ joins: [{ t: 30, gone: 3 }] })); expect(s.some((x) => Math.abs(x.from - 30) < 1e-6)).toBe(true); });
test('a voice that is hardly ever heard does not count when faces are matched to voices', () => {
  const turns = new Map<string, [number, number][]>([['host', [[0, 20], [60, 100]]], ['guest', [[20, 60], [100, 210]]], ['ghost', [[30, 31.5]]]]);
  expect([...realVoices(turns).keys()]).toEqual(['host', 'guest']);
  // In a short clip a few seconds are a real part of the talk.
  expect([...realVoices(new Map<string, [number, number][]>([['a', [[0, 8]]], ['b', [[8, 10]]]])).keys()]).toEqual(['a', 'b']);
});
test('a change of angle beside a join moves onto the join, so no few frames are left between them', () => {
  const joins = [{ t: 6.6, gone: 0.8 }, { t: 40.2, gone: 0.3 }, { t: 45.3, gone: 0.3 }], s = planShots(base({ joins })), cuts = s.slice(1).map((x) => x.from);
  for (const j of joins) expect(cuts.some((c) => c !== j.t && Math.abs(c - j.t) < 0.45)).toBe(false);
  s.slice(1).forEach((x, i) => expect(x.from).toBe(s[i].to));
});
