/** Runs the real models on speech made by the narrator itself, where every start and end is known. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NarrationResult } from '@cut/core';
import { decodeWav, encodeWav } from '@cut/audio/wav.ts';
import { alignTranscript, createNarrator, createWriter, denoise, detectSounds, detectSpeech, importTranscript, modelStatus, transcribe } from '../src/index.ts';
import { resampleMono } from '../src/engine/wav-file.ts';
import { recogniseSpan } from '../src/listen/transcribe.ts';
import { modelDir } from '../src/models/registry.ts';

const RATE = 48_000, core = ['vad-silero', 'asr-parakeet-v3', 'tts-kokoro-en', 'diar-pyannote', 'spk-titanet', 'tag-ced-mini', 'denoise-gtcrn'];
const ready = core.every((id) => modelStatus(id).state === 'ready');
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'cut-speech-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const mono = (file: string) => { const p = decodeWav(readFileSync(file)); return resampleMono(p.channels[0], p.sampleRate, RATE); };
const save = (name: string, x: Float32Array) => { const f = join(dir, name); writeFileSync(f, encodeWav({ sampleRate: RATE, channels: [x, x] }, 16)); return f; };
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** The same noise every run. */
function noise(n: number): Float32Array { let s = 7, lp = 0; return Float32Array.from({ length: n }, () => { s = (s * 1664525 + 1013904223) >>> 0; lp += 0.15 * (s / 2147483648 - 1 - lp); return lp * 2; }); }

describe.skipIf(!ready)('speech models', () => {
  const script: [string, string][] = [
    ['bella', 'So what made you start building your own guitar pedals?'], ['michael', "Um, honestly, I was broke. I couldn't afford the one I wanted, so I copied it."],
    ['bella', 'And did it work the first time?'], ['michael', "Not even close. It wasn't the- it wasn't the battery, it was the ground wire."],
  ];
  const gaps = [0.4, 0.55, 0.35, 0.5];
  let takes: NarrationResult[], clean: Float32Array, truth: { t0: number; t1: number; voice: string }[], file: string;

  beforeAll(async () => {
    const n = (await createNarrator())!;
    takes = [];
    for (const [voice, text] of script) takes.push(await n.speak({ projectDir: dir, lines: [{ id: 'l', text }], voice }));
    const parts: Float32Array[] = [new Float32Array(RATE / 2)];
    truth = [];
    let at = RATE / 2;
    takes.forEach((t, i) => {
      const { words } = t.lines[0], x = mono(join(dir, t.asset.file.path)).slice(Math.round(words[0].t0 * RATE), Math.round(words.at(-1)!.t1 * RATE)), gap = new Float32Array(gaps[i] * RATE);
      truth.push({ t0: at / RATE, t1: (at + x.length) / RATE, voice: script[i][0] });
      parts.push(x, gap); at += x.length + gap.length;
    });
    clean = new Float32Array(at); at = 0;
    for (const p of parts) { clean.set(p, at); at += p.length; }
    const hiss = noise(clean.length);
    file = save('talk.wav', clean.map((v, i) => v + hiss[i] * 0.002));
  });

  it('narration: words are the script’s own, in order, inside their line, and are reused when nothing changed', async () => {
    const n = (await createNarrator())!, lines = [{ id: 'a', text: 'Tap 6 names & save $1,250.', pauseAfter: 0.5 }, { id: 'b', text: "Okay, who's booking it?" }];
    const r = await n.speak({ projectDir: dir, lines });
    expect(r.lines.map((l) => l.words.map((w) => w.text).join(' '))).toEqual(lines.map((l) => l.text));
    for (const l of r.lines) l.words.forEach((w, i) => { expect(w.t1).toBeGreaterThan(w.t0); expect(w.t0).toBeGreaterThanOrEqual(i ? l.words[i - 1].t1 - 0.001 : l.t0 - 0.001); expect(w.t1).toBeLessThanOrEqual(l.t1 + 0.001); });
    expect(r.lines[1].t0 - r.lines[0].t1).toBeCloseTo(0.5, 2);
    expect(r.asset).toMatchObject({ kind: 'audio', origin: 'narration', file: { scope: 'project' }, audio: { sampleRate: RATE, channels: 2 }, meta: { wordTimes: 'measured' } });
    const x = mono(join(dir, r.asset.file.path)), level = r.lines.map((l) => 20 * Math.log10(rms(x.slice(l.t0 * RATE, l.t1 * RATE))));
    expect(Math.abs(level[0] - level[1])).toBeLessThan(3);
    const t = Date.now(); expect(await n.speak({ projectDir: dir, lines })).toEqual(r); expect(Date.now() - t).toBeLessThan(500);
    await expect(n.speak({ projectDir: dir, lines, voice: 'nobody' })).rejects.toThrow(/no voice called/);
  });

  it('transcription: exact edges, two speakers, stumbles marked', async () => {
    const t = await transcribe(file, { assetId: 'a' });
    expect(t.lang).toBe('en');
    truth.forEach((x) => {
      const own = t.words.filter((w) => (w.t0 + w.t1) / 2 > x.t0 && (w.t0 + w.t1) / 2 < x.t1);
      expect(Math.abs(own[0].t0 - x.t0)).toBeLessThan(0.05); expect(Math.abs(own.at(-1)!.t1 - x.t1)).toBeLessThan(0.08);
      expect(new Set(own.map((w) => w.speaker)).size).toBe(1);
    });
    expect(Object.values(t.speakers).map((s) => s.label)).toEqual(['Speaker 1', 'Speaker 2']);
    expect(t.words.find((w) => /^um/i.test(w.text))?.flags).toContain('filler');
    expect(t.words.filter((w) => w.flags?.includes('repeat')).map((w) => w.text.toLowerCase().replace(/\W/g, ''))).toEqual(['it', 'wasnt', 'the']);
    expect(t.sentences.map((s) => t.words.slice(s.w0, s.w1).map((w) => w.text).join(' '))).toEqual(t.sentences.map((s) => s.text));
  });

  it('plain text is timed from the recording and keeps its own spelling', async () => {
    const text = script.map(([, l]) => l).join('\n').replace('guitar pedals', 'guitar Pedalz');
    const { transcript } = importTranscript(text, 'txt', 'a', clean.length / RATE), r = await alignTranscript(file, transcript);
    expect(r.matched).toBeGreaterThan(0.95); expect(r.transcript.words.some((w) => w.text === 'Pedalz?')).toBe(true);
    expect(Math.abs(r.transcript.words[0].t0 - truth[0].t0)).toBeLessThan(0.06);
    expect(Math.abs(r.transcript.words.at(-1)!.t1 - truth.at(-1)!.t1)).toBeLessThan(0.1);
    const other = await alignTranscript(file, importTranscript('Preheat the oven and whisk three eggs with sugar until pale.', 'txt', 'a', 15).transcript);
    expect(other.problems[0]).toMatch(/Only \d+% of this text was heard/);
  });

  it('noise reduction: better signal, same length, room kept; declines when it cannot help', async () => {
    const hiss = noise(clean.length), hum = Float32Array.from({ length: clean.length }, (_, i) => { const w = (2 * Math.PI * i) / RATE; return 0.012 * (Math.sin(120 * w) + 0.5 * Math.sin(240 * w) + 0.35 * Math.sin(360 * w)); });
    const noisy = save('noisy.wav', clean.map((v, i) => v + hiss[i] * 0.02 + hum[i])), out = join(dir, 'out.wav');
    const r = await denoise(noisy, out, { strength: 0.5 });
    expect(r.applied).toBe(true);
    const lower = r.noiseFloorBefore - r.noiseFloorAfter;
    expect(lower).toBeGreaterThan(6); expect(lower).toBeLessThanOrEqual(13);
    const a = mono(noisy), b = mono(out);
    expect(b.length).toBe(a.length);
    const snr = (x: Float32Array) => { let cc = 0, cx = 0; clean.forEach((c, i) => { cc += c * c; cx += c * x[i]; }); const g = cx / cc; let e = 0; clean.forEach((c, i) => { e += (x[i] - g * c) ** 2; }); return 10 * Math.log10((g * g * cc) / e); };
    expect(snr(b) - snr(a)).toBeGreaterThan(1.5);

    expect(await denoise(file, join(dir, 'no.wav'), { strength: 0.5 })).toMatchObject({ applied: false, reason: expect.stringContaining('already quiet') });
    expect(await denoise(save('hiss.wav', hiss.map((v) => v * 0.05)), join(dir, 'no.wav'), { strength: 0.5 })).toMatchObject({ applied: false, reason: expect.stringContaining('No speech') });
    expect(existsSync(join(dir, 'no.wav'))).toBe(false);
  });

  // A real recording of a snicker ships with the tagger, which saves pretending to synthesise laughter.
  const laugh = join(modelDir('tag-ced-mini'), 'test_wavs', '4.wav');
  it.skipIf(!existsSync(laugh))('sound events: finds a real laugh and a hum between speech', async () => {
    const l = mono(laugh).subarray(0, RATE * 2.5), hum = Float32Array.from({ length: RATE * 4 }, (_, i) => { let v = 0; for (let h = 1; h <= 10; h++) v += (0.08 / h) * Math.sin((2 * Math.PI * 60 * h * i) / RATE + h); return v; }), gap = new Float32Array(RATE / 2);
    const x = new Float32Array(clean.length + l.length + hum.length + gap.length * 2);
    x.set(clean); x.set(l, clean.length + gap.length); x.set(hum, clean.length + l.length + gap.length * 2);
    const at = clean.length / RATE + 0.5, events = await detectSounds(save('events.wav', x.map((v, i) => v + 0.0005 * Math.sin(i * i))));
    const found = events.find((e) => e.label === 'laughter');
    expect(found).toBeTruthy(); expect(Math.abs(found!.t0 - at)).toBeLessThan(0.6);
    expect(events.some((e) => e.label === 'hum' && e.t1 > at + 4)).toBe(true);
    expect(events.filter((e) => e.t1 < at - 0.6)).toEqual([]);
  });

  it.skipIf(!existsSync(laugh))('noise reduction leaves a laugh alone while lowering the hiss around it', async () => {
    const l = mono(laugh).subarray(0, RATE * 2.5), from = clean.length + RATE / 2, x = new Float32Array(from + l.length + RATE);
    x.set(clean); x.set(l, from);
    const hiss = noise(x.length), before = save('laugh.wav', x.map((v, i) => v + hiss[i] * 0.02)), after = join(dir, 'laugh-clean.wav');
    const r = await denoise(before, after, { strength: 0.6 });
    expect(r.noiseFloorBefore - r.noiseFloorAfter).toBeGreaterThan(8);
    const level = (f: string) => 20 * Math.log10(rms(mono(f).slice(from, from + l.length)));
    expect(level(before) - level(after)).toBeLessThan(4);
  });

  it.skipIf(process.platform !== 'linux' || modelStatus('asr-parakeet-110m').state !== 'ready')('changing the recogniser gives the memory of the last one back', async () => {
    const own = () => { for (const d of readdirSync('/proc')) if (/^\d+$/.test(d)) try { const s = readFileSync(`/proc/${d}/status`, 'utf8'); if (readFileSync(`/proc/${d}/cmdline`, 'utf8').includes('listen-child') && new RegExp(`PPid:\\s+${process.pid}\\b`).test(s)) return Number(/RssAnon:\s+(\d+)/.exec(s)![1]) / 1000; } catch { /* it has just gone */ } return 0; }, peak: number[] = [];
    for (let i = 0; i < 5; i++) for (const m of ['asr-parakeet-v3', 'asr-parakeet-110m']) { expect((await recogniseSpan(file, truth[0].t0, truth[0].t1, m)).length).toBeGreaterThan(5); peak.push(own()); }
    // One after the other they would add up to more than two gigabytes.
    expect(peak[0]).toBeGreaterThan(100); expect(Math.max(...peak)).toBeLessThan(Math.max(peak[0], peak[2]) * 1.5);
  }, 180_000);
  it('speech regions leave the pauses out, and work can be cancelled', async () => {
    const s = await detectSpeech(file);
    expect(s.length).toBeGreaterThanOrEqual(4); expect(Math.abs(s[0][0] - truth[0].t0)).toBeLessThan(0.15);
    const stop = new AbortController(); setTimeout(() => stop.abort(), 100);
    await expect(transcribe(file, { assetId: 'a', signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe.skipIf(modelStatus('writer-qwen3-4b').state !== 'ready')('local writer', () => {
  it('returns exactly the requested form, the same for the same seed', async () => {
    const w = (await createWriter({ provider: 'local' }))!;
    const o = { system: 'You write short, plain lines.', prompt: 'Fact: six friends share one free weekend, Oct 17-18. Write 2 hooks of at most five words.', schema: { type: 'object', required: ['hooks'], properties: { hooks: { type: 'array', items: { type: 'string', maxLength: 40 }, minItems: 2, maxItems: 2 } } }, maxTokens: 60, temperature: 0.7, seed: 3 };
    try {
      const a = await w.json<{ hooks: string[] }>(o), b = await w.json<{ hooks: string[] }>(o);
      expect(a.hooks).toHaveLength(2); expect(b).toEqual(a);
    } finally { w.close(); }
  }, 900_000);   // seconds on a Mac, minutes on a busy machine without a GPU
});
