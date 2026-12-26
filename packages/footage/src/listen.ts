/**
 * What can be measured in the sound itself, beside the words: passages where something other than a voice is heard, steady
 * hum and hiss under them, two passages that play the same thing, jumps in the background, and clipped or missing sound.
 * Everything returned is a measurement. Nothing here guesses what a sound is.
 */
import { open } from 'node:fs/promises';
import { loudness } from '@cut/audio';
import { Fft, hann } from '@cut/audio/fft.ts';
import { wavLayout } from '@cut/media';

export type Span = [number, number];
const RATE = 48000, HOP = 480, FFT = 4096, BANDS = 24, LOW = 50, HIGH = 14000;
/** Upper edges of the bands in Hz, evenly spaced in pitch. */
export const BAND_EDGES = Array.from({ length: BANDS + 1 }, (_, i) => LOW * (HIGH / LOW) ** (i / BANDS));

export interface Passage {
  t0: number; t1: number;
  /** Average level, dBFS. */
  level: number;
  /** Loudness as people hear it, LUFS. */
  lufs: number;
  /** Level of what never stops during the passage: hum, hiss, fans. dBFS. */
  steady: number;
  /** How many dB the mains harmonics (50 or 60 Hz and multiples) stand above their neighbours. Above about 10 it hums audibly. */
  hum: number; humHz: 50 | 60 | null;
  /** Average level per band, dBFS. */
  bands: number[];
  /** Times at which a new sound starts, from the beginning of the passage. */
  onsets: number[];
}
export interface PassagePair {
  /** Indexes into `passages`. */
  a: number; b: number;
  /** 0..1: how alike the melody or rhythm is once steady noise is ignored. */
  same: number;
  /** Seconds to add to a time in `a` to find the same point in `b`, both counted from their starts. */
  shift: number;
  /** b minus a, dB. */
  steady: number; hum: number; level: number;
}
export interface SoundMap {
  /** dBFS per 10 ms, mono. */
  level: Float32Array;
  /** Level of the room between sounds, dBFS. */
  floor: number;
  passages: Passage[]; pairs: PassagePair[];
  /** The background becomes louder or quieter and stays that way. */
  jumps: { t: number; db: number }[];
  clipped: Span[];
  /** Digital silence longer than half a second: a muted or missing track. */
  dead: Span[];
}

/** Reads part of a 48 kHz stereo working copy as mono. */
export class Wav {
  private file; private start: number; readonly samples: number;
  private constructor(file: Awaited<ReturnType<typeof open>>, start: number, samples: number) { this.file = file; this.start = start; this.samples = samples; }
  static async open(path: string): Promise<Wav> { const l = await wavLayout(path); return new Wav(await open(path, 'r'), l.dataStart, Math.floor(l.dataBytes / 4)); }
  get seconds(): number { return this.samples / RATE; }
  async read(from: number, to: number): Promise<{ mono: Float32Array; peak: Float32Array }> {
    const a = Math.max(0, Math.round(from * RATE)), b = Math.min(this.samples, Math.round(to * RATE)), n = Math.max(0, b - a), buf = Buffer.alloc(n * 4), mono = new Float32Array(n), peak = new Float32Array(n);
    let got = 0;
    while (got < buf.length) { const { bytesRead } = await this.file.read(buf, got, buf.length - got, this.start + a * 4 + got); if (!bytesRead) break; got += bytesRead; }
    for (let i = 0; i < n; i++) { const l = buf.readInt16LE(i * 4), r = buf.readInt16LE(i * 4 + 2); mono[i] = (l + r) / 65536; peak[i] = Math.max(Math.abs(l), Math.abs(r)) / 32768; }
    return { mono, peak };
  }
  close(): Promise<void> { return this.file.close(); }
}

const db = (power: number) => (power > 1e-12 ? 10 * Math.log10(power) : -120);
const pct = (v: ArrayLike<number>, p: number) => { const s = Array.from(v).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : -120; };

/** `speech` marks where a voice was found; those stretches are never reported as passages. */
export async function measureSound(path: string, speech: Span[], o: { signal?: AbortSignal; onProgress?(done: number): void } = {}): Promise<SoundMap> {
  const wav = await Wav.open(path);
  try {
    const level = new Float32Array(Math.ceil(wav.samples / HOP)), clipped: Span[] = [], dead: Span[] = [], BLOCK = 60;
    for (let at = 0; at < wav.seconds; at += BLOCK) {
      o.signal?.throwIfAborted();
      const { mono, peak } = await wav.read(at, at + BLOCK), base = Math.round((at * RATE) / HOP);
      for (let k = 0; k * HOP < mono.length; k++) {
        let p = 0, hot = 0, run = 0, n = 0;
        for (let i = k * HOP; i < Math.min(mono.length, (k + 1) * HOP); i++) { p += mono[i] ** 2; n++; run = peak[i] > 0.985 ? run + 1 : 0; hot = Math.max(hot, run); }
        const t = at + (k * HOP) / RATE;
        level[base + k] = Math.max(-120, db(p / n));
        // Three samples in a row at full scale do not happen in an undamaged recording.
        if (hot >= 3) grow(clipped, t, 0.25);
        if (p === 0) grow(dead, t, 0.02);
      }
      o.onProgress?.(Math.min(1, (at + BLOCK) / wav.seconds));
    }
    const spoken = new Uint8Array(level.length);
    for (const [a, b] of speech) spoken.fill(1, Math.max(0, Math.round((a - 0.08) * 100)), Math.round((b + 0.12) * 100));
    const quiet = Array.from(level).filter((v, i) => !spoken[i] && v > -110), floor = quiet.length > 30 ? pct(quiet, 0.2) : pct(level, 0.05);
    const passages: Passage[] = [];
    for (const [a, b] of loudSpans(level, spoken, floor)) passages.push(await measurePassage(wav, a, b));
    const pairs: PassagePair[] = [];
    for (let a = 0; a < passages.length; a++) for (let b = a + 1; b < Math.min(passages.length, a + 12); b++) { const p = await comparePassages(wav, passages, a, b); if (p) pairs.push(p); }
    return { level, floor, passages, pairs, jumps: floorJumps(level, spoken), clipped: clipped.filter(([a, b]) => b - a >= 0.01), dead: dead.filter(([a, b]) => b - a >= 0.5) };
  } finally { await wav.close(); }
}
function grow(list: Span[], t: number, join: number): void { const last = list.at(-1); if (last && t - last[1] <= join) last[1] = t + 0.01; else list.push([t, t + 0.01]); }

/** Stretches of at least 0.8 s without a voice that are clearly louder than the room. Dips up to 0.25 s belong to them. */
export function loudSpans(level: ArrayLike<number>, spoken: Uint8Array, floor: number): Span[] {
  const loud = floor + 14, out: Span[] = [];
  for (let i = 0; i < level.length; i++) {
    if (spoken[i] || level[i] < loud) continue;
    let end = i, quiet = 0;
    for (let j = i; j < level.length && !spoken[j] && quiet < 25; j++) if (level[j] >= loud) { end = j; quiet = 0; } else quiet++;
    if (end - i >= 80) out.push([i / 100, (end + 1) / 100]);
    i = Math.max(i, end);
  }
  return out;
}

async function spectra(wav: Wav, t0: number, t1: number, step: number): Promise<Float64Array[]> {
  const { mono } = await wav.read(t0, t1), fft = new Fft(FFT), win = hann(FFT), out: Float64Array[] = [];
  for (let at = 0; at + FFT <= mono.length; at += step) {
    const re = new Float64Array(FFT), im = new Float64Array(FFT), bands = new Float64Array(BANDS);
    for (let i = 0; i < FFT; i++) re[i] = mono[at + i] * win[i];
    fft.run(re, im);
    // Scaled so that a band's value is its share of the signal's mean square.
    for (let k = 1, b = 0; k < FFT / 2; k++) { const f = (k * RATE) / FFT; while (b < BANDS && f >= BAND_EDGES[b + 1]) b++; if (b >= BANDS) break; if (f >= LOW) bands[b] += ((re[k] ** 2 + im[k] ** 2) * 2 * 8) / 3 / FFT ** 2; }
    out.push(bands);
  }
  return out;
}

async function measurePassage(wav: Wav, t0: number, t1: number): Promise<Passage> {
  const frames = await spectra(wav, t0, t1, 960), { mono } = await wav.read(t0, t1);
  const bands = Array.from({ length: BANDS }, (_, b) => db(frames.reduce((s, f) => s + f[b], 0) / Math.max(1, frames.length)));
  // Edges fade in and out, so only the middle counts as "never stops".
  const mid = frames.slice(Math.floor(frames.length * 0.08), Math.ceil(frames.length * 0.92));
  const steady = db(Array.from({ length: BANDS }, (_, b) => pct(mid.map((f) => f[b]), 0.1)).reduce((s, x) => s + Math.max(0, x), 0));
  const h50 = humOf(mono, 50), h60 = humOf(mono, 60), hum = Math.max(h50, h60);
  return { t0: r3(t0), t1: r3(t1), level: r1(db(mono.reduce((s, x) => s + x * x, 0) / Math.max(1, mono.length))), lufs: r1(loudness({ sampleRate: RATE, channels: [mono, mono] }).integrated), steady: r1(steady), hum: r1(hum), humHz: hum < 6 ? null : h60 >= h50 ? 60 : 50, bands: bands.map(r1), onsets: onsetsOf(flux(frames)).map((i) => r3((i * 960) / RATE)) };
}
/** Median, over the first eight harmonics, of how far each one stands above the spectrum around it. */
export function humOf(x: Float32Array, base: number): number {
  const n = 65536, fft = new Fft(n), re = new Float64Array(n), im = new Float64Array(n), len = Math.min(n, x.length), win = hann(len);
  if (len < RATE * 0.6) return 0;
  const off = Math.floor((x.length - len) / 2);
  for (let i = 0; i < len; i++) re[i] = x[off + i] * win[i];
  fft.run(re, im);
  const power = (hz: number) => { const k = (hz * n) / RATE; let m = 0; for (let i = Math.floor(k - 2); i <= Math.ceil(k + 2); i++) m = Math.max(m, re[i] ** 2 + im[i] ** 2); return m; };
  const over = Array.from({ length: 8 }, (_, i) => { const f = base * (i + 1), side = [f - base * 0.35, f - base * 0.25, f + base * 0.25, f + base * 0.35].map(power); return db(power(f) + 1e-9) - db(pct(side, 0.5) + 1e-9); });
  return Math.max(0, pct(over, 0.4));
}

/** New energy per moment and band. Steady noise adds nothing here, which is what makes noisy and clean versions comparable. */
const flux = (frames: Float64Array[]): number[][] => frames.map((f, i) => Array.from(f, (v, b) => (i ? Math.max(0, Math.log10(v + 1e-9) - Math.log10(frames[i - 1][b] + 1e-9)) : 0)));
function onsetsOf(fl: number[][]): number[] {
  const s = fl.map((f) => f.reduce((a, b) => a + b, 0)), top = Math.max(0.5, pct(s, 0.98)), out: number[] = [];
  s.forEach((v, i) => { if (v > top * 0.45 && v >= (s[i - 1] ?? 0) && v > (s[i + 1] ?? 0) && i - (out.at(-1) ?? -9) >= 4) out.push(i); });
  return out;
}

async function comparePassages(wav: Wav, all: Passage[], a: number, b: number): Promise<PassagePair | null> {
  const A = all[a], B = all[b], la = A.t1 - A.t0, lb = B.t1 - B.t0;
  if (Math.min(la, lb) < 1 || Math.min(la, lb) / Math.max(la, lb) < 0.6) return null;
  const [fa, fb] = [await spectra(wav, A.t0, A.t1, 960), await spectra(wav, B.t0, B.t1, 960)].map(flux);
  let same = 0, shift = 0;
  for (let d = -30; d <= 30; d++) {
    const r = Array.from({ length: BANDS }, (_, k) => correlate(fa.map((f) => f[k]), fb.map((f) => f[k]), d)).sort((x, y) => y - x);
    // Noise can bury some bands entirely; the melody only has to show in a third of them.
    const s = r.slice(0, 8).reduce((x, y) => x + y, 0) / 8;
    if (s > same) { same = s; shift = d; }
  }
  if (same < 0.45) return null;
  return { a, b, same: Math.round(same * 100) / 100, shift: r3((shift * 960) / RATE), steady: r1(B.steady - A.steady), hum: r1(B.hum - A.hum), level: r1(B.level - A.level) };
}
function correlate(x: number[], y: number[], d: number): number {
  let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
  for (let i = Math.max(0, -d); i < x.length && i + d < y.length; i++) { const u = x[i], v = y[i + d]; n++; sx += u; sy += v; xx += u * u; yy += v * v; xy += u * v; }
  const vx = xx - (sx * sx) / n, vy = yy - (sy * sy) / n;
  return n > 20 && vx > 1e-6 && vy > 1e-6 ? (xy - (sx * sy) / n) / Math.sqrt(vx * vy) : 0;
}

/** Steps of 8 dB or more in the background that last at least two seconds on both sides. */
export function floorJumps(level: ArrayLike<number>, spoken: Uint8Array): { t: number; db: number }[] {
  const win = 200, out: { t: number; db: number }[] = [];
  const floorAt = (a: number, b: number) => { const v: number[] = []; for (let i = Math.max(0, a); i < Math.min(level.length, b); i++) if (!spoken[i]) v.push(level[i]); return v.length > 40 ? pct(v, 0.25) : null; };
  for (let i = win; i + win < level.length; i += 20) {
    const before = floorAt(i - win, i), after = floorAt(i, i + win);
    if (before === null || after === null || Math.abs(after - before) < 8) continue;
    const last = out.at(-1);
    if (last && i / 100 - last.t < 2.5) { if (Math.abs(after - before) > Math.abs(last.db)) out[out.length - 1] = { t: i / 100, db: r1(after - before) }; } else out.push({ t: i / 100, db: r1(after - before) });
  }
  return out;
}
/** Quiet stretches inside speech and between words: where a cut can be made without being heard. */
export function quietSpans(level: ArrayLike<number>, floor: number, from: number, to: number, least = 0.12): Span[] {
  const out: Span[] = [], cut = floor + 9;
  for (let i = Math.round(from * 100); i < Math.min(level.length, Math.round(to * 100)); i++) { if (level[i] > cut) continue; const a = i; while (i < level.length && i < to * 100 && level[i] <= cut) i++; if (i - a >= least * 100) out.push([a / 100, i / 100]); }
  return out;
}
const r1 = (x: number) => Math.round(x * 10) / 10, r3 = (x: number) => Math.round(x * 1000) / 1000;
