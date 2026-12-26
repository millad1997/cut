import { describe, expect, it } from 'vitest';
import { BED_STYLES, bedGrid, detectBeats, detectOnsets, loudness, mixSequence, RATE, synth, SYNTH_PARAMS, type Generator } from '../src/index.ts';
import { db, fxClip, jump, memory, project, rms } from './helpers.ts';

const SHOTS = Object.keys(SYNTH_PARAMS).filter((g) => g !== 'bed' && g !== 'room') as Generator[];
const mono = (p: { channels: Float32Array[] }) => p.channels[0].map((v, i) => (v + p.channels[1][i]) / 2);

describe('effects', () => {
  it.each(SHOTS)('%s has the asked length, starts and ends at rest and repeats exactly', (g) => {
    const a = synth(g, {}, 4, 0.8), b = synth(g, {}, 4, 0.8), c = synth(g, {}, 5, 0.8), n = a.channels[0].length;
    expect(n).toBe(0.8 * RATE); expect(a.channels).toEqual(b.channels); expect(a.channels).not.toEqual(c.channels);
    for (const x of a.channels) { expect(Math.abs(x[0])).toBeLessThan(0.02); expect(Math.abs(x[n - 1])).toBeLessThan(1e-3); }
    const l = loudness(a); expect(l.truePeak).toBeGreaterThan(-20); expect(l.truePeak).toBeLessThan(-3);
  });
  it.each(SHOTS)('%s survives being very short and extreme settings', (g) => {
    for (const pick of ['min', 'max'] as const) for (const sec of [0.034, 1.3]) for (const x of synth(g, Object.fromEntries(SYNTH_PARAMS[g].map((d) => [d.key, d[pick]])), 9, sec).channels) { expect(x.every(Number.isFinite)).toBe(true); expect(Math.abs(x[x.length - 1])).toBeLessThan(2e-3); }
  });
  it('taps are short, soft and not all alike', () => {
    const x = mono(synth('tap', {}, 1, 0.3)); expect(db(rms(x, 0.09 * RATE) / rms(x, 0, 0.02 * RATE))).toBeLessThan(-45);
    const peaks = [1, 2, 3, 4, 5, 6].map((s) => loudness(synth('tap', {}, s, 0.15)).truePeak); expect(Math.max(...peaks) - Math.min(...peaks)).toBeGreaterThan(0.3); expect(Math.max(...peaks) - Math.min(...peaks)).toBeLessThan(2);
  });
  it('a riser climbs to its last moment; a whoosh peaks where asked', () => {
    const r = mono(synth('riser', {}, 2, 2)); expect(rms(r, 1.7 * RATE, 1.95 * RATE)).toBeGreaterThan(rms(r, 0.5 * RATE, 0.75 * RATE) * 4);
    for (const at of [0.3, 0.7]) { const w = mono(synth('whoosh', { peak: at }, 2, 1)), parts = Array.from({ length: 20 }, (_, i) => rms(w, (i * RATE) / 20, ((i + 1) * RATE) / 20)); expect(Math.abs((parts.indexOf(Math.max(...parts)) + 0.5) / 20 - at)).toBeLessThan(0.12); }
  });
});

describe('beds', () => {
  it('offers at least eight styles and rejects unknown ones by name', () => { expect(BED_STYLES.length).toBeGreaterThanOrEqual(8); expect(new Set(BED_STYLES.map((s) => s.id)).size).toBe(BED_STYLES.length); expect(() => synth('bed', { style: 'polka' }, 1, 5)).toThrow(/no bed called “polka”/); });
  it('puts beats where the grid says, ending on the final downbeat', () => {
    const params = { style: 'runner', bpm: 120 }, g = bedGrid(params, 15.4), x = synth('bed', params, 3, 15.4);
    expect(g.bpm).toBe(120); expect(g.downbeats).toEqual([0, 2, 4, 6, 8, 10, 12, 14]); expect(g.beats).toHaveLength(29);
    const found = detectOnsets(x), near = (t: number) => Math.min(...found.map((o) => Math.abs(o - t)));
    for (const t of g.downbeats.slice(1, 3)) expect(near(t)).toBeLessThan(0.008); expect(near(14)).toBeLessThan(0.008);
    expect(rms(x.channels[0], 14.0 * RATE, 14.3 * RATE)).toBeGreaterThan(0.03); expect(Math.abs(x.channels[0][x.channels[0].length - 1])).toBeLessThan(1e-4);
    const b = detectBeats(x); expect(Math.abs(b.bpm - 120)).toBeLessThan(0.5); expect(Math.min(b.beats[4] % 0.5, 0.5 - (b.beats[4] % 0.5))).toBeLessThan(0.02);
  });
  it('keeps its beats when the length changes and accepts bars, key and energy', () => {
    const p = { style: 'pocket' }; expect(bedGrid(p, 40).beats.slice(0, 20)).toEqual(bedGrid(p, 25).beats.slice(0, 20));
    expect(bedGrid({ ...p, bars: 4 }, 30).downbeats).toHaveLength(5);
    const plain = synth('bed', p, 1, 6).channels[0]; for (const extra of [{ key: 'Bb' }, { key: 3 }, { energy: 0.1 }, { energy: 1 }] as Record<string, string | number>[]) expect(synth('bed', { ...p, ...extra }, 1, 6).channels[0]).not.toEqual(plain);
    expect(bedGrid(p, 1.5)).toEqual({ bpm: 84, beats: [0], downbeats: [0] }); expect(rms(synth('bed', p, 1, 1.5).channels[0])).toBeGreaterThan(0.01);
  });
  it('loops without a seam', () => {
    const bar = 240 / 130, params = { style: 'skip', loop: 1, bars: 2 }, once = synth('bed', params, 2, 2 * bar).channels[0], twice = synth('bed', params, 2, 4 * bar).channels[0], n = Math.round(2 * bar * RATE);
    let worst = 0; for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(twice[n + i] - once[i])); expect(db(worst)).toBeLessThan(-35);
    expect(Math.abs(once[0] - once[n - 1])).toBeLessThan(jump(once, 1) + 1e-3); expect(bedGrid(params, 4 * bar).downbeats).toHaveLength(4);
  });
  it('plays the matching part when a clip is a piece of a longer bed', async () => {
    const params = { style: 'clear' }, whole = synth('bed', params, 1, 8).channels[0], part = synth('bed', { ...params, offset: 3, length: 8 }, 1, 2).channels[0];
    expect(part).toEqual(whole.slice(3 * RATE, 5 * RATE)); expect(bedGrid({ ...params, offset: 3, length: 8 }, 2).beats[0]).toBeCloseTo(5 * (60 / 92) - 3, 6);
    const x = (await mixSequence(project([[fxClip('bed', 0, 60, { params: { ...params, offset: 3, length: 8 } })]], { frames: 90, raw: true }), 's', memory({}), { music: 'full' })).master.channels[0];
    expect(jump(x)).toBeLessThan(jump(whole) * 1.01); expect(Math.abs(x[0])).toBeLessThan(1e-3);
  });
});
