/** Checks our measurements against ffmpeg and the promises that need whole beds or long mixes. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BED_STYLES, bedGrid, detectBeats, encodeWav, loudness, mixSequence, mixStream, RATE, synth, type Pcm, type PcmSource } from '../src/index.ts';
import { Rng } from '../src/pcm.ts';
import { audio, fxClip, memory, pcm, project } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'cut-audio-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** Integrated loudness and true peak according to ffmpeg's EBU R128 meter. */
function ebur128(x: Pcm): { lufs: number; peak: number; range: number } {
  const file = join(dir, 'x.wav'); writeFileSync(file, encodeWav(x, 32));
  const out = spawnSync(process.env.CUT_FFMPEG ?? 'ffmpeg', ['-hide_banner', '-nostats', '-threads', '1', '-i', file, '-filter_complex', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' }).stderr, text = out.slice(out.lastIndexOf('Summary:')), read = (re: RegExp) => Number(re.exec(text)?.[1]);
  return { lufs: read(/I:\s+(-?[\d.]+) LUFS/), peak: read(/Peak:\s+(-?[\d.]+) dBFS/), range: read(/LRA:\s+(-?[\d.]+) LU/) };
}
const rng = new Rng(11), rnd = () => rng.bi();
const speech = pcm(30, (t) => { const word = Math.max(0, Math.sin(2 * Math.PI * 1.7 * t)) * (t % 7 < 5.4 ? 1 : 0); return word * (0.16 * Math.sin(2 * Math.PI * 140 * t) + 0.12 * Math.sin(2 * Math.PI * 560 * t) + 0.06 * Math.sin(2 * Math.PI * 1900 * t) + 0.03 * rnd()) + 0.0006 * rnd(); });
const film = () => project([
  Array.from({ length: 8 }, (_, i) => audio('v', i * 110, 100, { sourceIn: i * 3.6, fx: [{ type: 'highpass', params: {} }, { type: 'compressor', params: {} }] })),
  Array.from({ length: 11 }, (_, i) => fxClip((['tap', 'whoosh', 'key', 'pop', 'impact'] as const)[i % 5], 20 + i * 78, 24, { seed: i, pan: i % 2 ? 0.3 : -0.3 })),
  [fxClip('bed', 0, 900, { params: { style: 'runner' }, seed: 77, gain: -4 })],
], { frames: 900 });

describe('against ffmpeg', () => {
  it('measures loudness, range and true peak like ebur128', () => {
    const signals: Record<string, Pcm> = {
      tone: pcm(8, (t) => 0.1 * Math.sin(2 * Math.PI * 997 * t)), low: pcm(8, (t) => 0.4 * Math.sin(2 * Math.PI * 60 * t)), left: pcm(8, (t, c) => (c ? 0 : 0.3 * Math.sin(2 * Math.PI * 400 * t))),
      noise: pcm(8, () => 0.3 * rnd()), pauses: pcm(20, (t) => rnd() * (t % 5 < 2 ? 0.4 : 0.004)), swell: pcm(30, (t) => rnd() * (0.01 + 0.3 * Math.sin(t * 0.2) ** 2)), speech, bed: synth('bed', { style: 'pocket' }, 3, 20),
    };
    for (const [name, x] of Object.entries(signals)) { const a = loudness(x), b = ebur128(x); expect(Math.abs(a.integrated - b.lufs), name).toBeLessThan(0.15); expect(Math.abs(a.range - b.range), name).toBeLessThan(0.3); expect(Math.abs(a.truePeak - b.peak), name).toBeLessThan(0.25); }
  });
  it('delivers mixes at the target loudness, under the ceiling', async () => {
    for (const music of ['full', 'none'] as const) { const m = await mixSequence(film(), 's', memory({ v: speech }), { music }), e = ebur128(m.master); expect(m.warnings).toEqual([]); expect(Math.abs(e.lufs + 14), music).toBeLessThan(0.3); expect(e.peak, music).toBeLessThanOrEqual(-0.9); }
  });
});

describe('beds', () => {
  it.each(BED_STYLES.map((b) => b.id))('%s sits at its reference level and its tempo can be found from the sound', (style) => {
    for (const [seed, seconds, bpm] of [[1, 24, 0], [5, 30, 0], [8, 18, 1.06]]) {
      const params = { style, ...(bpm ? { bpm: Math.round(BED_STYLES.find((b) => b.id === style)!.bpm * bpm) } : {}) }, x = synth('bed', params, seed, seconds), l = loudness(x), grid = bedGrid(params, seconds), found = detectBeats(x);
      expect(Math.abs(l.integrated + 18), `${style} ${seed} loudness`).toBeLessThan(1.3); expect(l.truePeak).toBeLessThan(-1);
      expect(Math.abs(found.bpm - grid.bpm), `${style} ${seed} tempo`).toBeLessThan(1);
      const beat = 60 / grid.bpm, off = found.beats.map((t) => Math.abs(((t + beat / 2) % beat) - beat / 2)); expect(off.reduce((a, b) => a + b, 0) / off.length, `${style} ${seed} phase`).toBeLessThan(0.02);
    }
  });
});

describe('cost', () => {
  it('mixes 30 seconds with 20 clips quickly', async () => {
    const p = film(), src = memory({ v: speech }), time = async () => { const c = process.cpuUsage(); await mixSequence(p, 's', src, { music: 'full' }); return process.cpuUsage(c).user / 1000; };
    const first = await time(), again = await time();
    console.log(`30 s, 20 clips: ${first.toFixed(0)} ms CPU including the new bed, ${again.toFixed(0)} ms after an edit`);
    expect(again).toBeLessThan(3000);
  });
  it('streams a long mix without holding it (15 minutes here; memory does not grow with length)', async () => {
    const minutes = 15, frames = minutes * 1800, buffer = speech.channels[0];
    const endless: PcmSource = { async read(_id, { from, to }) { const a = Math.round(from * RATE), n = Math.round(to * RATE) - a, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = buffer[(((a + i) % buffer.length) + buffer.length) % buffer.length]; return { sampleRate: RATE, channels: [x, x] }; } };
    const p = project([[audio('v', 0, frames)], [fxClip('bed', 0, frames, { params: { style: 'undercurrent' }, gain: -8 })]], { frames });
    global.gc?.(); const before = process.memoryUsage(); let peak = 0, samples = 0;
    const r = await mixStream(p, 's', endless, { music: 'full' }, (b) => { samples += b.channels[0].length; const m = process.memoryUsage(); peak = Math.max(peak, m.arrayBuffers + m.heapUsed - before.arrayBuffers - before.heapUsed); });
    console.log(`${minutes} min streamed: ${r.lufs.toFixed(2)} LUFS, ${r.truePeak.toFixed(2)} dBTP, at most ${(peak / 1e6).toFixed(0)} MB above the start`);
    expect(samples).toBe(minutes * 60 * RATE); expect(Math.abs(r.lufs + 14)).toBeLessThan(0.3); // The finished mix alone would be 346 MB.
    expect(peak).toBeLessThan(200e6);
  }, 900_000);
});
