import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from '@cut/audio/wav.ts';
import { rng } from '@cut/core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { align, coarse, fitLine, lagOf, onsetCurve } from '../../src/long/angles/align.ts';

const RATE = 48000, dir = mkdtempSync(join(tmpdir(), 'cut-align-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** Something like talk: bursts of filtered noise with a voice-like buzz, different every time. */
function talk(seconds: number, seed: number): Float32Array {
  const r = rng(seed), out = new Float32Array(seconds * RATE);
  for (let at = 0.2; at < seconds - 1;) {
    const len = 0.08 + r() * 0.3, pitch = 90 + r() * 140, tone = 500 + r() * 1800, n = Math.floor(len * RATE), s = Math.floor(at * RATE);
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) { const env = Math.sin((Math.PI * i) / n) ** 0.6, x = (((i * pitch) / RATE) % 1 < 0.12 ? 1 : 0) + (r() - 0.5) * 0.3, w = (2 * Math.PI * tone) / RATE; const y = x + 1.94 * Math.cos(w) * a - 0.94 * b; b = a; a = y; out[s + i] += y * env * 0.02; }
    at += len + (r() < 0.2 ? 0.5 + r() : 0.03 + r() * 0.12);
  }
  return out;
}
/** The same sound as another recorder hears it: started later, its clock a little off, duller, with noise. */
function heard(x: Float32Array, start: number, drift: number, noise: number, seed: number): Float32Array {
  const r = rng(seed), out = new Float32Array(Math.floor((x.length / RATE - start) * (1 + drift) * RATE)); let lp = 0;
  for (let i = 0; i < out.length; i++) { const p = (i / RATE / (1 + drift) + start) * RATE, k = Math.floor(p), v = (x[k] ?? 0) + ((x[k + 1] ?? 0) - (x[k] ?? 0)) * (p - k); lp += (v - lp) * 0.35; out[i] = lp * 0.4 + (r() - 0.5) * noise; }
  return out;
}
const save = (name: string, x: Float32Array) => { const f = join(dir, name); writeFileSync(f, encodeWav({ sampleRate: RATE, channels: [x, x] }, 16)); return f; };
let a: string, b: string, c: string;
beforeAll(() => { const x = talk(90, 1); a = save('a.wav', x); b = save('b.wav', heard(x, 12.345, -0.0002, 0.02, 5)); c = save('c.wav', talk(80, 99)); }, 90_000);

test('finds a later, duller, faster-running recorder to a millisecond at every point', async () => {
  const r = await align({ path: a, curve: await onsetCurve(a) }, { path: b, curve: await onsetCurve(b) });
  expect(r).not.toBeNull();
  // Its own second for an event second t is (t - 12.345) * 0.9998.
  for (const t of [13, 50, 88]) expect(Math.abs(r!.rate * t + r!.offset - (t - 12.345) * 0.9998)).toBeLessThan(0.001);
  expect((r!.rate - 1) * 1e6).toBeCloseTo(-200, -1);
  expect(r!.confidence).toBeGreaterThan(0.6);
}, 60_000);
test('two different conversations are not the same event', async () => { expect(await align({ path: a, curve: await onsetCurve(a) }, { path: c, curve: await onsetCurve(c) })).toBeNull(); }, 60_000);
test('the rough comparison finds the shift inside a longer curve', () => { const r = rng(3), x = Float32Array.from({ length: 4000 }, () => r() - 0.5); expect(coarse(x, x.slice(700, 2700) as Float32Array).shift).toBe(-700); });
test('a lag is found between samples', () => { const x = talk(3, 4), y = new Float32Array(x.length); for (let i = 1; i < y.length; i++) { const p = i - 24.5, k = Math.floor(p); y[i] = p > 0 ? (x[k] + x[k + 1]) / 2 : 0; } const d = (s: Float32Array) => { const o = new Float32Array(Math.floor(s.length / 4)); for (let i = 0; i < o.length; i++) o[i] = (s[i * 4] + s[i * 4 + 1] + s[i * 4 + 2] + s[i * 4 + 3]) / 4; return o; }; expect(lagOf(d(x), d(y), 0.05).lag * 48000).toBeCloseTo(24.5, 0); });
test('one wrong measurement does not bend the line', () => { const p = Array.from({ length: 12 }, (_, i) => ({ t: i * 30, lag: 1 + i * 30 * 1e-4 + (i === 5 ? 0.2 : 0), quality: 1 })), f = fitLine(p); expect(f.slope).toBeCloseTo(1e-4, 7); expect(f.used[5]).toBe(false); });
