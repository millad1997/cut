import { describe, expect, it } from 'vitest';
import { decodeWav, detectBeats, detectOnsets, encodeSamples, encodeWav, FX_PARAMS, loudness, peaks, RATE, wavHeader, type FxType } from '../src/index.ts';
import { createFx } from '../src/fx.ts';
import { Fft } from '../src/fft.ts';
import { Rng } from '../src/pcm.ts';
import { resample } from '../src/resample.ts';
import { db, jump, level, pcm, rms, tone } from './helpers.ts';

describe('wav', () => {
  it('round-trips 16-bit, 24-bit and float', () => {
    const x = pcm(0.05, (t, c) => 0.7 * Math.sin(2 * Math.PI * (440 + c * 100) * t));
    for (const [bits, limit] of [[16, -88], [24, -136], [32, -200]] as const) {
      const y = decodeWav(encodeWav(x, bits));
      expect(y.sampleRate).toBe(RATE); expect(y.channels).toHaveLength(2);
      expect(db(Math.max(...x.channels[1].map((v, i) => Math.abs(v - y.channels[1][i]))))).toBeLessThan(limit);
    }
  });
  it('clamps instead of wrapping, and writes block by block', () => {
    const hot = pcm(0.01, () => 1.7), y = decodeWav(encodeWav(hot, 16)); expect(y.channels[0][5]).toBeCloseTo(1, 3);
    const x = tone(300, 0.5, 0.02), n = x.channels[0].length, half = n / 2, cut = (a: number, b: number) => encodeSamples({ sampleRate: RATE, channels: x.channels.map((c) => c.subarray(a, b)) }, 24);
    expect(Buffer.concat([wavHeader(n, 2, RATE, 24), cut(0, half), cut(half, n)])).toEqual(Buffer.from(encodeWav(x, 24)));
  });
  it('reads streamed and extensible files and explains what it cannot read', () => {
    const b = encodeWav(tone(300, 0.5, 0.02), 16), open = b.slice(); new DataView(open.buffer).setUint32(40, 0xffffffff, true);
    expect(decodeWav(open).channels[0]).toEqual(decodeWav(b).channels[0]);
    const ext = new Uint8Array(b.length + 24); ext.set(b.subarray(0, 36)); ext.set(b.subarray(36), 60); const v = new DataView(ext.buffer); v.setUint32(16, 40, true); v.setUint16(20, 0xfffe, true); v.setUint16(44, 1, true);
    expect(decodeWav(ext).channels[0]).toEqual(decodeWav(b).channels[0]);
    expect(() => decodeWav(new Uint8Array(60))).toThrow('This is not a WAV file.'); expect(() => decodeWav(b.subarray(0, 30))).toThrow(/cut off/);
    const alaw = b.slice(); new DataView(alaw.buffer).setUint16(20, 6, true); expect(() => decodeWav(alaw)).toThrow(/Convert it/);
  });
});

describe('measurement', () => {
  it('reads the EBU reference tone', () => { const l = loudness(tone(997, Math.pow(10, -23 / 20), 5)); expect(l.integrated).toBeCloseTo(-23, 1); expect(l.truePeak).toBeCloseTo(-23, 1); expect(l.shortTerm).toHaveLength(50); expect(l.shortTerm[40]).toBeCloseTo(-23, 1); });
  it('ignores silence between sounds', () => { const x = pcm(20, (t) => (t % 10 < 3 ? 0.1 * Math.sin(2 * Math.PI * 997 * t) : 0)); expect(loudness(x).integrated).toBeGreaterThan(-21.5); });
  it('finds peaks between samples', () => { const x = pcm(1, (_t, _c, i) => 0.7 * Math.sin((Math.PI / 2) * i + Math.PI / 4) * Math.min(1, i / 2000, (RATE - i) / 2000)); expect(Math.max(...x.channels[0])).toBeLessThan(0.5); expect(loudness(x).truePeak).toBeCloseTo(db(0.7), 1); });
  it('reports silence as numbers', () => { const l = loudness(pcm(1, () => 0)); expect([l.integrated, l.truePeak, l.range]).toEqual([-70, -120, 0]); });
  it('summarises a waveform', () => { const p = peaks(pcm(1, (t, c) => (t < 0.5 ? 0.2 : -0.6) * (c ? 1 : 0.5)), 10); expect(p.max).toHaveLength(10); expect(p.max[2]).toBeCloseTo(0.2); expect(p.min[8]).toBeCloseTo(-0.6); });
  it('hears no beat in noise, a held tone or silence', () => {
    const rng = new Rng(5);
    for (const x of [pcm(12, () => rng.bi() * 0.2), tone(220, 0.3, 12), pcm(5, () => 0), pcm(0, () => 0)]) { expect(detectBeats(x).confidence).toBeLessThan(0.1); expect(detectOnsets(x).length).toBeLessThan(9); }
  });
  it('finds onsets within a few milliseconds', () => {
    const at = [0.4, 0.9, 1.33, 2.05, 2.6], x = pcm(3, (t) => at.reduce((s, a) => s + (t >= a ? 0.5 * Math.sin(2 * Math.PI * 700 * (t - a)) * Math.exp(-(t - a) / 0.06) : 0), 0)), found = detectOnsets(x);
    expect(found).toHaveLength(at.length); found.forEach((t, i) => expect(Math.abs(t - at[i])).toBeLessThan(0.006));
  });
});

describe('building blocks', () => {
  it('transforms and inverts', () => { const f = new Fft(256), re = Float64Array.from({ length: 256 }, (_, i) => Math.sin(i) + i / 100), im = new Float64Array(256), was = re.slice(); f.run(re, im); f.run(re, im, true); expect(Math.max(...re.map((v, i) => Math.abs(v / 256 - was[i])))).toBeLessThan(1e-12); });
  it('interpolates between samples to better than -75 dB', () => {
    for (const hz of [500, 5000, 14000]) { const x = Float32Array.from({ length: 4000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE)), y = new Float32Array(2000); resample(x, 0, 500.37, 1.0003, y, 0, 2000); let e = 0; for (let i = 0; i < 2000; i++) e = Math.max(e, Math.abs(y[i] - Math.sin((2 * Math.PI * hz * (500.37 + i * 1.0003)) / RATE))); expect(db(e)).toBeLessThan(hz > 10000 ? -50 : -75); }
  });
});

describe('effects', () => {
  const run = (type: FxType, params: Record<string, number>, x = tone(1000, 0.5, 1)) => { const f = createFx({ type, params }), n = x.channels[0].length, l = x.channels[0].slice(), r = x.channels[1].slice(); for (let i = 0; i < n; i += 5000) f.process(l.subarray(i, i + 5000), r.subarray(i, i + 5000), Math.min(5000, n - i)); return { l, r, f }; };
  it('all run at their defaults and extremes without blowing up', () => {
    const rng = new Rng(7), noise = pcm(0.6, () => rng.bi() * 0.5);
    for (const [type, defs] of Object.entries(FX_PARAMS) as [FxType, (typeof FX_PARAMS)[FxType]][]) for (const pick of ['default', 'min', 'max'] as const) {
      const { l, r } = run(type, Object.fromEntries(defs.map((d) => [d.key, d[pick]])), noise), top = Math.max(...[l, r].map((x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
      expect(Number.isFinite(top), type).toBe(true); expect(top, `${type} ${pick}`).toBeLessThan(type === 'eq' || type === 'compressor' || type === 'delay' ? 12 : 4);
    }
  });
  it('shape tone as labelled', () => {
    const at = (type: FxType, params: Record<string, number>, hz: number) => db(level(run(type, params, tone(hz, 0.1, 1)).l, hz, 20000, 44000) / 0.1);
    expect(at('highpass', { freq: 200 }, 50)).toBeLessThan(-22); expect(at('highpass', { freq: 200 }, 2000)).toBeCloseTo(0, 1);
    expect(at('lowpass', { freq: 1000 }, 8000)).toBeLessThan(-34); expect(at('eq', { midFreq: 1000, midGain: 6 }, 1000)).toBeCloseTo(6, 1); expect(at('eq', { lowFreq: 200, lowGain: -9 }, 40)).toBeCloseTo(-9, 0);
    expect(at('telephone', {}, 120)).toBeLessThan(-25); expect(at('telephone', {}, 9000)).toBeLessThan(-25);
  });
  it('compress by ratio, gate below threshold, and tame sibilance only', () => {
    const squeezed = db(rms(run('compressor', { threshold: -26, ratio: 4, makeup: 0, knee: 0 }).l, 30000) / (0.5 * Math.SQRT1_2)); expect(squeezed).toBeLessThan(-13.5); expect(squeezed).toBeGreaterThan(-15.1);
    expect(db(rms(run('gate', { threshold: -40, range: 30 }, tone(400, 0.002, 1)).l, 30000) / (0.002 * Math.SQRT1_2))).toBeCloseTo(-30, 0); expect(rms(run('gate', { threshold: -40 }).l, 30000)).toBeCloseTo(0.5 * Math.SQRT1_2, 2);
    const hiss = pcm(1, (t) => 0.3 * Math.sin(2 * Math.PI * 8500 * t)), voice = tone(300, 0.3, 1);
    expect(db(rms(run('deess', {}, hiss).l, 20000) / rms(hiss.channels[0]))).toBeLessThan(-5); expect(db(rms(run('deess', {}, voice).l, 20000) / rms(voice.channels[0]))).toBeCloseTo(0, 1);
  });
  it('lower steady noise while speech-like bursts pass', () => {
    const rng = new Rng(3), rnd = () => rng.bi();
    const x = pcm(6, (t, c) => (c ? 0 : 0.01 * rnd()) + (t % 1.5 > 0.9 ? 0.3 * Math.sin(2 * Math.PI * 440 * t) : 0)), { l, f } = run('denoise', { amount: 12 }, { sampleRate: RATE, channels: [x.channels[0], x.channels[0].slice()] }), d = f.latency;
    const quiet = [3.2, 3.8].map((t) => t * RATE), loud = [4.05, 4.4].map((t) => t * RATE);
    expect(db(rms(l, quiet[0] + d, quiet[1] + d) / rms(x.channels[0], ...(quiet as [number, number])))).toBeLessThan(-8); expect(db(level(l, 440, loud[0] + d, loud[1] + d) / 0.3)).toBeGreaterThan(-0.5);
  });
  it('ring on after the input stops, then die away', () => {
    const burst = pcm(4, (t) => (t < 0.05 ? 0.5 * Math.sin(2 * Math.PI * 900 * t) : 0));
    for (const [type, params] of [['reverb', { decay: 1, mix: 0.5 }], ['delay', { timeMs: 200, feedback: 0.4 }]] as const) { const { l, f } = run(type, params, burst), tail = f.tailSec; expect(rms(l, 0.2 * RATE, 0.4 * RATE)).toBeGreaterThan(1e-3); expect(db(rms(l, Math.min(3.8, tail) * RATE))).toBeLessThan(-60); expect(jump(l, 0.3 * RATE)).toBeLessThan(0.1); }
  });
});
