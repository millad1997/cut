/** ITU-R BS.1770-4 loudness and 4× oversampled true peak, measured in roughly 1 ms cells so long mixes stay small in memory. */
import { Biquad } from './filters.ts';
import type { Pcm } from './pcm.ts';
import { frameCount, gainToDb, peakOf, RATE, Series, SILENCE_LUFS } from './pcm.ts';

/** Cells per 100 ms hop. */
export const HOP = 100;

const powerToLufs = (z: number): number => (z > 0 ? Math.max(SILENCE_LUFS, -0.691 + 10 * Math.log10(z)) : SILENCE_LUFS);
const lufsToPower = (l: number): number => Math.pow(10, (l + 0.691) / 10);

function kWeighting(rate: number): [Biquad, Biquad] {
  let K = Math.tan((Math.PI * 1681.974450955533) / rate), Q = 0.7071752369554196;
  const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = Biquad.raw((Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  K = Math.tan((Math.PI * 38.13547087602444) / rate); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
  return [shelf, Biquad.raw(1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0)];
}

// ───────────── true peak ─────────────

export const TP_TAPS = 24;
const HALF = TP_TAPS / 2;
const bessel = (x: number): number => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
export const kaiser = (t: number, beta: number): number => (Math.abs(t) >= 1 ? 0 : bessel(beta * Math.sqrt(1 - t * t)) / bessel(beta));
/** Interpolators for the three points between two samples; sample k = HALF-1 is the left neighbour. */
const PHASES = [0.25, 0.5, 0.75].map((f) => Float64Array.from({ length: TP_TAPS }, (_, k) => { const t = k - (HALF - 1) - f; return (Math.sin(Math.PI * t) / (Math.PI * t)) * kaiser(t / HALF, 5); }));
/** An interpolated value can exceed its neighbours by at most this factor, which lets quiet stretches skip the filter. */
const TP_BOUND = Math.max(...PHASES.map((h) => h.reduce((s, v) => s + Math.abs(v), 0)));

/** Largest value between x[i + HALF - 1] and the sample after it. */
export function interpolatedPeak(x: Float32Array, i: number): number {
  let m = Math.abs(x[i + HALF - 1]);
  for (let p = 0; p < 3; p++) {
    const h = PHASES[p];
    let s = 0;
    for (let k = 0; k < TP_TAPS; k += 4) s += h[k] * x[i + k] + h[k + 1] * x[i + k + 1] + h[k + 2] * x[i + k + 2] + h[k + 3] * x[i + k + 3];
    if (s < 0) s = -s;
    if (s > m) m = s;
  }
  return m;
}
/** A peak between two samples has a neighbour more than half as high; gaps without one need no filtering. */
export function mayExceed(x: Float32Array, i: number, limit: number): boolean { const a = x[i + HALF - 1], b = x[i + HALF], h = limit * 0.55; return a > h || a < -h || b > h || b < -h; }
/** Largest interpolated value over windows [from, to), given the largest sample near them. */
function interpolatedMax(x: Float32Array, from: number, to: number, near: number): number {
  let m = 0;
  for (let i = from; i < to; i++) if (mayExceed(x, i, near)) { const v = interpolatedPeak(x, i); if (v > m) m = v; }
  return m;
}

/** Streaming meter. Push blocks of any size, then `finish()`. */
export class Meter {
  /** Samples per cell. */
  readonly cell: number;
  /** K-weighted energy (sum over samples and channels) per cell. */
  readonly energy = new Series();
  /** True peak per cell. Cells more than 12 dB under the loudest so far hold the plain sample peak, which is all the limiter needs to know. */
  readonly peak = new Series();
  private filters: [Biquad, Biquad][]; private weights: number[];
  private tails: Float32Array[]; private scratch: Float32Array[]; private work: Float32Array;
  private pos = 0; private acc = 0; private cellPeak = 0; private loudest = 0;

  private maxOnly: boolean;

  /** `maxOnly` skips per-cell peaks and is much faster when only the overall true peak matters. */
  constructor(channels: number, rate = RATE, maxOnly = false) {
    this.maxOnly = maxOnly;
    this.cell = Math.max(1, Math.round(rate / 1000));
    this.filters = Array.from({ length: channels }, () => kWeighting(rate));
    this.weights = channels === 6 ? [1, 1, 1, 0, 1.41, 1.41] : Array(channels).fill(1);
    this.tails = Array.from({ length: channels }, () => new Float32Array(TP_TAPS - 1));
    this.scratch = this.tails; this.work = new Float32Array(0);
  }

  push(ch: Float32Array[], n = ch[0].length): void {
    if (!n) return;
    if (this.work.length < n) { this.work = new Float32Array(n); this.scratch = ch.map(() => new Float32Array(n + TP_TAPS - 1)); }
    this.measureEnergy(ch, n); this.measurePeak(ch, n);
    this.pos += n;
  }

  private measureEnergy(ch: Float32Array[], n: number): void {
    const { cell, work } = this, first = Math.min(n, cell - (this.pos % cell));
    const sums = new Float64Array(1 + Math.ceil((n - first) / cell));
    for (let c = 0; c < ch.length; c++) {
      if (!this.weights[c]) continue;
      this.filters[c][0].run(ch[c], work, 0, n); this.filters[c][1].run(work, work, 0, n);
      for (let k = 0, from = 0, to = first; from < n; k++, from = to, to = Math.min(n, to + cell)) {
        let s = 0;
        for (let i = from; i < to; i++) s += work[i] * work[i];
        sums[k] += s * this.weights[c];
      }
    }
    for (let k = 0, to = first; k < sums.length; k++, to = Math.min(n, to + cell)) {
      this.acc += sums[k];
      if ((this.pos + to) % cell === 0) { this.energy.push(this.acc); this.acc = 0; }
    }
  }

  private measurePeak(ch: Float32Array[], n: number): void {
    const keep = TP_TAPS - 1, { cell } = this;
    for (let c = 0; c < ch.length; c++) {
      this.scratch[c].set(this.tails[c]); this.scratch[c].set(n === ch[c].length ? ch[c] : ch[c].subarray(0, n), keep);
      this.tails[c].set(this.scratch[c].subarray(n, n + keep));
    }
    for (let i = 0; i < n;) {
      const at = this.pos + i - HALF;   // position of the interval this filter window interpolates
      if (at < 0) { i++; continue; }
      const to = Math.min(n, i + cell - (at % cell));
      for (const x of this.scratch) {
        const near = peakOf(x, i, to + keep), skip = this.maxOnly ? near * TP_BOUND <= this.loudest : near < this.loudest * 0.25;
        this.cellPeak = Math.max(this.cellPeak, skip ? near : interpolatedMax(x, i, to, near));
      }
      if (this.cellPeak > this.loudest) this.loudest = this.cellPeak;
      i = to;
      if ((this.pos + i - HALF) % cell === 0) { this.peak.push(this.cellPeak); this.cellPeak = 0; }
    }
  }

  finish(): this {
    const samples = this.pos, pad = ch0(this.tails.length, HALF);
    this.measurePeak(pad, HALF);
    if (samples % this.cell) { this.energy.push(this.acc); this.peak.push(this.cellPeak); }
    this.acc = 0; this.cellPeak = 0;
    return this;
  }
  /** Linear, over everything pushed so far. */
  get truePeak(): number { return this.loudest; }
  integrated(): number { return integrate(this.blocks()); }

  /** Mean-square power of every gating block (400 ms, 75% overlap). `gain` optionally scales each cell's energy. */
  blocks(gain?: (cell: number) => number): Float32Array {
    const e = this.energy.view(), hops = Math.max(1, Math.floor(e.length / HOP)), sums = new Float64Array(hops);
    const all = e.length < HOP * 4;
    for (let i = 0; i < e.length; i++) { const h = Math.floor(i / HOP); if (h < hops || all) sums[Math.min(h, hops - 1)] += gain ? e[i] * gain(i) : e[i]; }
    // Sounds shorter than one block are measured as a single block padded with silence.
    const n = Math.max(1, hops - 3), out = new Float32Array(n), size = this.cell * HOP * 4;
    for (let b = 0; b < n; b++) out[b] = (sums[b] + (sums[b + 1] ?? 0) + (sums[b + 2] ?? 0) + (sums[b + 3] ?? 0)) / size;
    return out;
  }
}
const ch0 = (channels: number, n: number): Float32Array[] => Array.from({ length: channels }, () => new Float32Array(n));

const mean = (z: ArrayLike<number>, above: number): number => { let s = 0, n = 0; for (let i = 0; i < z.length; i++) if (z[i] > above) { s += z[i]; n++; } return n ? s / n : 0; };
export const absoluteGate = lufsToPower(SILENCE_LUFS);
/** The relative gate in power terms: blocks quieter than this do not count. */
export const gateOf = (z: Float32Array): number => Math.max(absoluteGate, mean(z, absoluteGate) * 0.1);
export const integrate = (z: Float32Array): number => powerToLufs(mean(z, gateOf(z)));

export interface Loudness {
  /** LUFS; -70 means nothing passed the gate. */
  integrated: number;
  /** dBTP. */
  truePeak: number;
  /** LUFS over the preceding 3 s, one value every 100 ms (the first values cover what has been heard so far). */
  shortTerm: Float32Array;
  /** Loudness range (EBU 3342), LU. */
  range: number;
}

export function loudnessOf(m: Meter): Loudness {
  const e = m.energy.view(), hops = Math.ceil(e.length / HOP), sums = new Float64Array(hops), shortTerm = new Float32Array(hops);
  for (let i = 0; i < e.length; i++) sums[Math.floor(i / HOP)] += e[i];
  const full: number[] = [];
  let run = 0;
  for (let h = 0; h < hops; h++) {
    run += sums[h]; if (h >= 30) run -= sums[h - 30];
    const span = Math.min(30, h + 1), z = Math.max(0, run) / (span * HOP * m.cell);
    shortTerm[h] = powerToLufs(z);
    if (h >= 29) full.push(z);
  }
  const gate = Math.max(absoluteGate, mean(full, absoluteGate) * 0.01), kept = full.filter((z) => z > gate).sort((a, b) => a - b);
  const at = (q: number) => powerToLufs(kept[Math.round((kept.length - 1) * q)]);
  return { integrated: m.integrated(), truePeak: gainToDb(m.truePeak), shortTerm, range: kept.length > 1 ? at(0.95) - at(0.1) : 0 };
}

export function loudness(pcm: Pcm): Loudness {
  const m = new Meter(pcm.channels.length, pcm.sampleRate, true), n = frameCount(pcm);
  for (let i = 0; i < n; i += 65536) m.push(pcm.channels.map((c) => c.subarray(i, Math.min(n, i + 65536))));
  return loudnessOf(m.finish());
}
