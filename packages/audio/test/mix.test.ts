import { describe, expect, it } from 'vitest';
import { keys, splitClip } from '@cut/core';
import { loudness, mixSequence, mixStream, RATE, type Pcm } from '../src/index.ts';
import { Rng } from '../src/pcm.ts';
import { asset, audio, db, fxClip, jump, level, memory, pcm, project, rms, tone } from './helpers.ts';

const F = 1600; // samples per frame at 30 fps
/** Different at every sample, so any misplacement or gap shows. */
const ramp = pcm(10, (_t, c, i) => ((i % 4801) / 9602) * (c ? -1 : 1));
const noise = (sec: number, amp: number): Pcm => { const rng = new Rng(1); return pcm(sec, () => rng.bi() * amp); };
const full = { music: 'full' } as const;

describe('placement', () => {
  it('puts a clip on the exact sample and leaves the inside untouched', async () => {
    const p = project([[audio('r', 7, 40, { sourceIn: 1.25 })]], { frames: 90, raw: true });
    const { master } = await mixSequence(p, 's', memory({ r: ramp }), full), [l, r] = master.channels;
    expect(l.length).toBe(90 * F);
    expect(rms(l, 0, 7 * F)).toBe(0); expect(rms(l, 47 * F)).toBe(0);
    for (const i of [7 * F + 144, 20 * F + 13, 47 * F - 145]) { expect(l[i]).toBe(ramp.channels[0][60000 + i - 7 * F]); expect(r[i]).toBe(ramp.channels[1][60000 + i - 7 * F]); }
  });
  it('stays exact at 29.97 fps over a long timeline', async () => {
    const p = project([[audio('i', 1799, 30)]], { frames: 1900, fps: { num: 30000, den: 1001 }, raw: true });
    const { master } = await mixSequence(p, 's', memory({ i: pcm(3, (_t, _c, i) => (i === 9600 ? 0.9 : 0)) }), full);
    expect(master.channels[0].findIndex((v) => v > 0.5)).toBe(Math.round(1799 * 1601.6) + 9600);
  });
  it('follows sound inside a nested sequence', async () => {
    const p = project([[]], { frames: 90, raw: true, assets: ['r'] });
    p.sequences.inner = { ...structuredClone(p.sequences.s), id: 'inner', tracks: [{ ...p.sequences.s.tracks[0], id: 'I', clips: [audio('r', 10, 60)] }] };
    p.sequences.s.tracks.push({ ...p.sequences.s.tracks[0], id: 'V', kind: 'visual', clips: [{ kind: 'sequence', id: 'n', name: '', start: 30, duration: 20, sourceIn: 25, sequenceId: 'inner', enabled: true, locked: false, box: [1080, 1920], transform: { x: 0, y: 0, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] }] });
    const [l] = (await mixSequence(p, 's', memory({ r: ramp }), full)).master.channels, i = 35 * F;
    expect(rms(l, 0, 30 * F)).toBe(0); expect(rms(l, 50 * F)).toBe(0);
    expect(l[i]).toBe(ramp.channels[0][i - 30 * F + 15 * F]);
  });
});

describe('edges and joins', () => {
  it('ramps hard cuts, so nothing clicks', async () => {
    const p = project([[audio('t', 10, 30, { sourceIn: 0.1012 }), audio('t', 40, 30, { sourceIn: 3.3337 })]], { frames: 90, raw: true });
    const { master } = await mixSequence(p, 's', memory({ t: tone(220, 0.8, 10) }), full);
    expect(jump(master.channels[0])).toBeLessThan(0.8 * ((2 * Math.PI * 220) / RATE) * 1.6);
  });
  it('keeps a split clip identical to the uncut one', async () => {
    const make = () => project([[audio('n', 5, 80, { sourceIn: 0.7, fx: [{ type: 'eq', params: { midGain: 6 } }, { type: 'compressor', params: {} }] })]], { frames: 90, raw: true });
    const whole = make(), cut = make(), src = memory({ n: noise(10, 0.3) });
    splitClip(cut.sequences.s, cut.sequences.s.tracks[0].clips[0].id, 31); splitClip(cut.sequences.s, cut.sequences.s.tracks[0].clips[1].id, 57);
    const a = (await mixSequence(whole, 's', src, full)).master.channels[0], b = (await mixSequence(cut, 's', src, full)).master.channels[0];
    let worst = 0; for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    expect(db(worst)).toBeLessThan(-55);
  });
  it('fades smoothly and follows gain and pan keyframes', async () => {
    const p = project([[audio('d', 0, 60, { fadeIn: 30, fadeOut: 15, gain: keys([0, 0], [59, 0]) }), audio('d', 60, 30, { gain: keys([10, 0, 'hold'], [20, -60]), pan: keys([0, -1, 'linear'], [30, 1]) })]], { frames: 90, raw: true });
    const [l, r] = (await mixSequence(p, 's', memory({ d: pcm(5, () => 0.5) }), full)).master.channels;
    expect(l[15 * F]).toBeCloseTo(0.5 * Math.SQRT1_2, 3); expect(l[52.5 * F]).toBeCloseTo(0.5 * Math.SQRT1_2, 3);
    expect(jump(l)).toBeLessThan(0.012);
    expect(r[60 * F + 300]).toBeLessThan(0.01); expect(l[60 * F + 300]).toBeCloseTo(0.5 * Math.SQRT2, 2);
    expect(Math.hypot(l[75 * F], r[75 * F])).toBeCloseTo(0.5 * Math.SQRT2, 2);
    expect(l[85 * F] + r[85 * F]).toBeLessThan(0.002);
  });
});

describe('time', () => {
  it('resamples speed changes cleanly', async () => {
    const p = project([[audio('t', 0, 60, { speed: 1.5 })]], { frames: 60, raw: true });
    const x = (await mixSequence(p, 's', memory({ t: tone(1000, 0.5, 10) }), full)).master.channels[0], a = 2000, b = 50000;
    expect(level(x, 1500, a, b)).toBeCloseTo(0.5, 2);
    expect(db(Math.sqrt(Math.abs(rms(x, a, b) ** 2 - 0.125)))).toBeLessThan(-45);
  });
  it('removes what would alias when sped up', async () => {
    const p = project([[audio('t', 0, 30, { speed: 2 })]], { frames: 30, raw: true });
    const x = (await mixSequence(p, 's', memory({ t: tone(15000, 0.5, 10) }), full)).master.channels[0];
    expect(db(rms(x, 2000, 40000))).toBeLessThan(-60);
  });
  it('plays a time map, silent while frozen and without clicks', async () => {
    const p = project([[audio('t', 0, 90, { timeMap: [{ f: 0, s: 0 }, { f: 30, s: 1 }, { f: 60, s: 1 }, { f: 90, s: 0 }] })]], { frames: 90, raw: true });
    const x = (await mixSequence(p, 's', memory({ t: tone(300, 0.5, 10) }), full)).master.channels[0];
    expect(level(x, 300, 2000, 46000)).toBeCloseTo(0.5, 2); expect(rms(x, 48000, 96000)).toBe(0); expect(level(x, 300, 98000, 140000)).toBeCloseTo(0.5, 2);
    expect(jump(x)).toBeLessThan(0.05);
  });
});

describe('buses', () => {
  const talk = pcm(6, (t) => (t >= 2 && t < 4 ? 0.2 * Math.sin(2 * Math.PI * 500 * t) : 0));
  const ducked = () => project([[audio('v', 0, 180)], [audio('m', 0, 180, { bus: 'music' })]], { frames: 180, raw: true });
  const src = () => memory({ v: talk, m: tone(2000, 0.1, 6) });
  it('lowers music by the set amount under the voice, in time for its first word', async () => {
    const x = (await mixSequence(ducked(), 's', src(), { music: 'full', stems: true })).stems.music.channels[0], at = (t: number) => db(rms(x, (t - 0.02) * RATE, (t + 0.02) * RATE)) - db(0.1 * Math.SQRT1_2);
    expect(at(1)).toBeCloseTo(0, 1); expect(at(3)).toBeCloseTo(-10, 1); expect(at(2.03)).toBeLessThan(-8); expect(at(1.9)).toBeGreaterThan(-0.2);
    expect(at(4.2)).toBeLessThan(-8); expect(at(5.5)).toBeLessThan(-9);
    expect(jump(x)).toBeLessThan(0.1 * ((2 * Math.PI * 2000) / RATE) * 1.05);
  });
  it('stays down through a pause between two sentences and comes back once the talking is over', async () => {
    const pauses = pcm(9, (t) => ((t >= 1 && t < 2) || (t >= 3.2 && t < 4) ? 0.2 * Math.sin(2 * Math.PI * 500 * t) : 0));
    const p = project([[audio('v', 0, 122)], [audio('m', 0, 270, { bus: 'music' })]], { frames: 270, raw: true });
    const x = (await mixSequence(p, 's', memory({ v: pauses, m: tone(2000, 0.1, 9) }), { music: 'full', stems: true })).stems.music.channels[0], at = (t: number) => db(rms(x, (t - 0.02) * RATE, (t + 0.02) * RATE)) - db(0.1 * Math.SQRT1_2);
    for (const t of [2.4, 2.8, 3.1]) expect(at(t), `in the pause at ${t} s`).toBeLessThan(-9);
    expect(at(4.8)).toBeGreaterThan(-4); expect(at(6)).toBeCloseTo(0, 0);
  });
  it('leaves the music out on request and says when nothing is left', async () => {
    const a = await mixSequence(ducked(), 's', src(), { music: 'none' });
    expect(level(a.master.channels[0], 2000)).toBeLessThan(1e-4); expect(a.warnings).toEqual([]);
    const p = project([[audio('m', 0, 60, { bus: 'music' })]], { frames: 60 }), b = await mixSequence(p, 's', src(), { music: 'none' });
    expect(b.warnings).toEqual(['Without music, this timeline has no sound.']); expect(rms(b.master.channels[0])).toBe(0); expect(b.lufs).toBe(-70);
  });
  it('respects mute and solo on tracks and buses', async () => {
    const p = project([[audio('v', 0, 180)], [audio('m', 0, 180, { bus: 'music' })]], { frames: 180, raw: true, edit: (s) => { s.buses.find((b) => b.id === 'music')!.solo = true; } });
    const x = (await mixSequence(p, 's', src(), full)).master.channels[0];
    expect(level(x, 500, 2.2 * RATE, 3.8 * RATE)).toBeLessThan(1e-3); expect(level(x, 2000, 2.2 * RATE, 3.8 * RATE)).toBeCloseTo(0.1, 2);
    p.sequences.s.tracks[1].muted = true;
    expect((await mixSequence(p, 's', src(), full)).warnings[0]).toMatch(/muted/);
  });
  it('returns stems that add up to the master', async () => {
    const p = project([[audio('v', 0, 180)], [audio('m', 0, 180, { bus: 'music' })], [fxClip('impact', 60, 60)]], { frames: 180 });
    const { master, stems } = await mixSequence(p, 's', src(), { music: 'full', stems: true });
    expect(Object.keys(stems).sort()).toEqual(['music', 'sfx', 'voice']);
    let worst = 0; for (let i = 0; i < master.channels[0].length; i++) worst = Math.max(worst, Math.abs(master.channels[0][i] - Object.values(stems).reduce((s, x) => s + x.channels[0][i], 0)));
    expect(worst).toBeLessThan(1e-6);
  });
  it('keeps every bus aligned when one has an effect with latency', async () => {
    const click = pcm(3, (_t, _c, i) => (i === 48000 ? 0.3 : 0));
    const p = project([[audio('c', 0, 60, { bus: 'source' })], [audio('c', 0, 60)]], { frames: 60, raw: true, edit: (s) => { s.buses.find((b) => b.id === 'source')!.fx = [{ type: 'denoise', params: { amount: 0 } }]; } });
    const { stems } = await mixSequence(p, 's', memory({ c: click }), { music: 'full', stems: true }), peak = (x: Float32Array) => x.reduce((b, v, i) => (Math.abs(v) > Math.abs(x[b]) ? i : b), 0);
    expect(peak(stems.source.channels[0])).toBe(48000); expect(peak(stems.voice.channels[0])).toBe(48000); expect(stems.source.channels[0][48000]).toBeCloseTo(0.3, 4);
  });
});

describe('master', () => {
  const speechy = pcm(10, (t, c) => Math.max(0, Math.sin(2 * Math.PI * 3.1 * t)) ** 2 * (0.12 * Math.sin(2 * Math.PI * 180 * t) + 0.08 * Math.sin(2 * Math.PI * 720 * t + c) + 0.03 * Math.sin(2 * Math.PI * 2900 * t)));
  it('lands on the loudness target and never passes the true-peak ceiling', async () => {
    for (const [lufs, ceiling] of [[-14, -1], [-11, -1], [-23, -2]]) {
      const p = project([[audio('v', 0, 300)], [fxClip('impact', 90, 60), fxClip('impact', 200, 60)]], { frames: 300, edit: (s) => { s.master.lufs = lufs; s.master.truePeak = ceiling; } });
      const m = await mixSequence(p, 's', memory({ v: speechy }), full), check = loudness(m.master);
      expect(Math.abs(check.integrated - lufs)).toBeLessThan(0.25); expect(check.truePeak).toBeLessThanOrEqual(ceiling); expect(m.lufs).toBeCloseTo(check.integrated, 5); expect(m.warnings).toEqual([]);
    }
  });
  it('stops before heavy limiting and explains', async () => {
    const p = project([[audio('v', 0, 300)]], { frames: 300, edit: (s) => { s.master.lufs = -5; } }), m = await mixSequence(p, 's', memory({ v: speechy }), full);
    expect(m.lufs).toBeLessThan(-6); expect(m.warnings[0]).toMatch(/heavy limiting/);
  });
  it('does not crush a mix of isolated taps to reach the target, and says so', async () => {
    const p = project([[0, 45, 100, 160, 215, 260].map((f, i) => fxClip('tap', f, 6, { seed: i }))], { frames: 300 }), m = await mixSequence(p, 's', memory({}), full);
    expect(m.lufs).toBeLessThan(-20); expect(m.truePeak).toBeLessThan(-3); expect(m.warnings[0]).toMatch(/short sounds/);
  });
  it('is deterministic', async () => {
    const p = project([[audio('v', 0, 120, { fx: [{ type: 'reverb', params: {} }, { type: 'delay', params: {} }] })], [fxClip('whoosh', 30, 20), fxClip('tap', 60, 5)]], { frames: 150 });
    const [a, b] = [await mixSequence(p, 's', memory({ v: speechy }), full), await mixSequence(structuredClone(p), 's', memory({ v: speechy }), full)];
    expect(a.master.channels).toEqual(b.master.channels);
  });
  it('gives the same sound for a range, a stream and the full mix', async () => {
    const p = project([[audio('v', 0, 280, { fx: [{ type: 'compressor', params: {} }, { type: 'reverb', params: { decay: 0.8 } }] })], [audio('m', 0, 300, { bus: 'music' })], [fxClip('impact', 160, 60)]], { frames: 300 }), src = memory({ v: speechy, m: tone(330, 0.05, 10) });
    const all = await mixSequence(p, 's', src, full), part = await mixSequence(p, 's', src, { music: 'full', range: [211, 257] }), quick = await mixSequence(p, 's', src, { music: 'full', range: [211, 257], gainDb: all.gainDb });
    expect(part.master.channels[0].length).toBe(46 * F);
    let worst = 0; for (let i = 0; i < 46 * F; i++) worst = Math.max(worst, Math.abs(part.master.channels[0][i] - all.master.channels[0][211 * F + i]), Math.abs(quick.master.channels[0][i] - all.master.channels[0][211 * F + i]));
    expect(db(worst)).toBeLessThan(-70);
    const blocks: Float32Array[] = [], report = await mixStream(p, 's', src, full, (b) => { blocks.push(b.channels[0].slice()); });
    const joined = new Float32Array(report.samples); let at = 0; for (const b of blocks) { joined.set(b, at); at += b.length; }
    expect(at).toBe(300 * F); expect(joined).toEqual(all.master.channels[0]); expect(report.lufs).toBeCloseTo(all.lufs, 5);
  });
});

describe('honest reports', () => {
  it('names a recording that was clipped at its source', async () => {
    const hot = pcm(4, (t) => Math.max(-1, Math.min(1, 1.6 * Math.sin(2 * Math.PI * 200 * t) * (t > 1 ? 1 : 0.1)))), p = project([[audio('h', 30, 90, { name: 'Interview' })]], { frames: 150 });
    expect((await mixSequence(p, 's', memory({ h: hot }), full)).warnings.join()).toMatch(/“Interview” is distorted at its source: .* first at 0:02/);
    expect((await mixSequence(p, 's', memory({ h: tone(200, 0.99, 4) }), full)).warnings).toEqual([]);
  });
  it('reports empty and silent timelines, missing sound and broken expressions', async () => {
    const warnings = async (p: ReturnType<typeof project>, files = {}) => (await mixSequence(p, 's', memory(files), full)).warnings;
    expect(await warnings(project([[]], { frames: 30 }))).toEqual(['This timeline has no sound.']);
    expect((await warnings(project([[audio('z', 0, 30)]], { frames: 30 }), { z: pcm(2, () => 0) }))[0]).toMatch(/Nothing can be heard/);
    const p = project([[audio('t', 0, 30, { name: 'Tone', gain: { expr: 'nope(1)', base: -6 }, clean: true }), audio('v', 30, 30, { name: 'Clip' })]], { frames: 60, raw: true });
    p.assets.v = { ...asset('v'), kind: 'video', audio: undefined };
    const m = await mixSequence(p, 's', memory({ t: tone(400, 0.5, 2) }), full);
    expect(m.warnings.join('\n')).toMatch(/“Tone” has no noise-reduced version[^]*“Clip” has no sound[^]*volume expression on “Tone”/); expect(level(m.master.channels[0], 400, 5000, 40000)).toBeCloseTo(0.25, 2);
  });
  it('fails with the clip name when a file cannot be read', async () => {
    await expect(mixSequence(project([[audio('gone', 0, 30, { name: 'Take 2' })]], { frames: 30 }), 's', memory({}), full)).rejects.toThrow('The sound of “Take 2” could not be read: no file gone');
    const p = project([[audio('x', 0, 30, { name: 'Take 3' })]], { frames: 30 }); delete p.assets.x;
    await expect(mixSequence(p, 's', memory({}), full)).rejects.toThrow(/Relink it/);
  });
});
