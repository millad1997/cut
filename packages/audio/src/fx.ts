/** Insert effects for clips and buses. All are stereo, keep state across blocks, and work in place. */
import type { AudioClip } from '@cut/core';
import { Fft, hann } from './fft.ts';
import { Biquad, DelayLine } from './filters.ts';
import { clamp, dbToGain, poleFor, RATE, softClip } from './pcm.ts';

export type FxSpec = AudioClip['fx'][number];
export type FxType = FxSpec['type'];
export interface FxParam { key: string; label: string; min: number; max: number; step: number; default: number; unit?: string }

export interface Fx {
  /** The first `n` samples of each channel are processed in place. */
  process(l: Float32Array, r: Float32Array, n: number): void;
  /** Samples by which the output trails the input; the mixer compensates. */
  latency: number;
  /** How long the effect keeps sounding after its input stops. */
  tailSec: number;
  /** Lets an adaptive effect hear representative material before it has to work. */
  prime?(l: Float32Array, r: Float32Array): void;
}

const p = (key: string, label: string, min: number, max: number, step: number, def: number, unit?: string): FxParam => ({ key, label, min, max, step, default: def, unit });
export const FX_PARAMS: Record<FxType, FxParam[]> = {
  eq: [p('lowFreq', 'Low shelf', 40, 400, 5, 140, 'Hz'), p('lowGain', 'Low', -18, 18, 0.5, 0, 'dB'), p('midFreq', 'Mid frequency', 200, 8000, 10, 1200, 'Hz'), p('midGain', 'Mid', -18, 18, 0.5, 0, 'dB'), p('midQ', 'Mid width', 0.3, 6, 0.1, 0.9), p('highFreq', 'High shelf', 2000, 14000, 100, 7000, 'Hz'), p('highGain', 'High', -18, 18, 0.5, 0, 'dB')],
  compressor: [p('threshold', 'Threshold', -60, 0, 1, -22, 'dB'), p('ratio', 'Ratio', 1, 20, 0.5, 3, ':1'), p('attackMs', 'Attack', 0.1, 100, 0.5, 8, 'ms'), p('releaseMs', 'Release', 10, 1000, 10, 140, 'ms'), p('knee', 'Knee', 0, 24, 1, 6, 'dB'), p('makeup', 'Make-up', 0, 24, 0.5, 3, 'dB')],
  denoise: [p('amount', 'Reduction', 0, 24, 1, 9, 'dB'), p('sensitivity', 'Sensitivity', 0.5, 3, 0.1, 1.6)],
  gate: [p('threshold', 'Opens at', -80, 0, 1, -48, 'dB'), p('range', 'Reduction', 0, 60, 1, 24, 'dB'), p('attackMs', 'Attack', 0.1, 50, 0.1, 2, 'ms'), p('holdMs', 'Hold', 0, 500, 5, 90, 'ms'), p('releaseMs', 'Release', 5, 1000, 5, 140, 'ms')],
  reverb: [p('mix', 'Amount', 0, 1, 0.01, 0.2), p('decay', 'Length', 0.1, 8, 0.1, 1.2, 's'), p('size', 'Room size', 0.2, 2, 0.05, 1), p('damp', 'Damping', 0, 1, 0.05, 0.5), p('preDelayMs', 'Pre-delay', 0, 150, 1, 14, 'ms')],
  delay: [p('timeMs', 'Time', 10, 1500, 5, 280, 'ms'), p('feedback', 'Repeats', 0, 0.9, 0.01, 0.3), p('mix', 'Amount', 0, 1, 0.01, 0.22), p('spread', 'Side to side', 0, 1, 0.05, 0.6)],
  highpass: [p('freq', 'Cut below', 20, 4000, 5, 80, 'Hz')],
  lowpass: [p('freq', 'Cut above', 200, 20000, 50, 9000, 'Hz')],
  deess: [p('freq', 'Above', 3000, 10000, 100, 5500, 'Hz'), p('threshold', 'Sensitivity', -30, 0, 1, -14, 'dB'), p('range', 'Most reduction', 0, 18, 0.5, 8, 'dB')],
  telephone: [p('mix', 'Amount', 0, 1, 0.05, 1)],
  saturate: [p('drive', 'Drive', 0, 30, 0.5, 6, 'dB'), p('mix', 'Amount', 0, 1, 0.05, 1)],
};

/** Every parameter for an effect, with defaults filled in and values kept inside their documented range. */
export function resolveParams(spec: FxSpec): Record<string, number> {
  return Object.fromEntries((FX_PARAMS[spec.type] ?? []).map((d) => { const v = spec.params[d.key]; return [d.key, typeof v === 'number' && Number.isFinite(v) ? clamp(v, d.min, d.max) : d.default]; }));
}

const pair = (make: () => Biquad): [Biquad, Biquad] => [make(), make()];
const filterFx = (...stages: [Biquad, Biquad][]): Fx => ({ latency: 0, tailSec: 0, process(l, r, n) { for (const [a, b] of stages) { a.run(l, l, 0, n); b.run(r, r, 0, n); } } });

export function createFx(spec: FxSpec): Fx {
  const v = resolveParams(spec);
  switch (spec.type) {
    case 'eq': return filterFx(
      ...(v.lowGain ? [pair(() => new Biquad('lowshelf', v.lowFreq, 0.7, v.lowGain))] : []),
      ...(v.midGain ? [pair(() => new Biquad('peak', v.midFreq, v.midQ, v.midGain))] : []),
      ...(v.highGain ? [pair(() => new Biquad('highshelf', v.highFreq, 0.7, v.highGain))] : []));
    case 'highpass': return filterFx(pair(() => new Biquad('highpass', v.freq)));
    case 'lowpass': return filterFx(pair(() => new Biquad('lowpass', v.freq)));
    case 'compressor': return compressor(v);
    case 'gate': return gate(v);
    case 'deess': return deesser(v);
    case 'denoise': return new SpectralGate(v.amount, v.sensitivity);
    case 'reverb': return new Reverb(v);
    case 'delay': return echo(v);
    case 'telephone': return telephone(v);
    case 'saturate': return saturate(v.drive, v.mix);
    default: throw new Error(`CUT does not know the sound effect "${(spec as FxSpec).type}".`);
  }
}

/** Runs effects one after another. */
export class FxChain implements Fx {
  readonly latency: number; readonly tailSec: number; private list: Fx[];
  constructor(specs: FxSpec[]) {
    this.list = specs.map(createFx);
    this.latency = this.list.reduce((s, f) => s + f.latency, 0); this.tailSec = Math.min(10, this.list.reduce((s, f) => s + f.tailSec, 0));
  }
  get empty(): boolean { return this.list.length === 0; }
  process(l: Float32Array, r: Float32Array, n: number): void { for (const f of this.list) f.process(l, r, n); }
  prime(l: Float32Array, r: Float32Array): void { for (const f of this.list) f.prime?.(l, r); }
  get adaptive(): boolean { return this.list.some((f) => f.prime); }
}
/** Effects that keep ringing. A clip's fades are applied before these, so its echo is not cut off with it. */
export const rings = (t: FxType): boolean => t === 'reverb' || t === 'delay';

// ───────────── dynamics ─────────────

const toDb = (x: number): number => 20 * Math.log10(x + 1e-9);

function compressor(v: Record<string, number>): Fx {
  const att = poleFor(v.attackMs), rel = poleFor(v.releaseMs), slope = 1 - 1 / v.ratio, half = v.knee / 2, makeup = dbToGain(v.makeup);
  let gr = 0;
  return { latency: 0, tailSec: 0, process(l, r, n) {
    for (let i = 0; i < n; i++) {
      const over = toDb(Math.max(Math.abs(l[i]), Math.abs(r[i]))) - v.threshold;
      const want = over <= -half ? 0 : over >= half ? over * slope : (slope * (over + half) ** 2) / (2 * v.knee);
      gr += (want - gr) * (want > gr ? att : rel);
      const g = gr > 1e-4 ? makeup * Math.exp(gr * -0.1151292546) : makeup;
      l[i] *= g; r[i] *= g;
    }
  } };
}

function gate(v: Record<string, number>): Fx {
  const open = dbToGain(v.threshold), close = open * 0.6, shut = dbToGain(-v.range), att = poleFor(v.attackMs), rel = poleFor(v.releaseMs), fall = poleFor(25);
  const hold = (v.holdMs / 1000) * RATE;
  let env = 0, g = shut, left = 0;
  return { latency: 0, tailSec: 0, process(l, r, n) {
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      env = x > env ? x : env + (x - env) * fall;
      if (env > open || (left > 0 && env > close)) left = hold; else if (left > 0) left--;
      const want = left > 0 ? 1 : shut;
      g += (want - g) * (want > g ? att : rel);
      l[i] *= g; r[i] *= g;
    }
  } };
}

/** Turns down the top end only while it is unusually strong next to the rest of the voice, so the clip's level does not matter. */
function deesser(v: Record<string, number>): Fx {
  const step = 32, listen = pair(() => new Biquad('highpass', v.freq)), shelf = pair(() => new Biquad()), fast = poleFor(1), fall = poleFor(35), slow = poleFor(120);
  const into = poleFor(1.5, RATE / step), out = poleFor(45, RATE / step);
  let sharp = 0, body = 1e-4, cut = 0;
  return { latency: 0, tailSec: 0, process(l, r, n) {
    for (let i = 0; i < n; i += step) {
      const to = Math.min(n, i + step);
      for (let j = i; j < to; j++) {
        const h = Math.max(Math.abs(listen[0].tick(l[j])), Math.abs(listen[1].tick(r[j]))), a = Math.max(Math.abs(l[j]), Math.abs(r[j]));
        sharp += (h - sharp) * (h > sharp ? fast : fall); body += (a - body) * slow;
      }
      // 9.5 dB is about how far the peaks of speech stand above its average, which is what `body` follows.
      const want = clamp(toDb(sharp) - toDb(body + 1e-5) - 9.5 - v.threshold, 0, v.range);
      cut += (want - cut) * (want > cut ? into : out);
      for (const s of shelf) s.set('highshelf', v.freq * 0.9, 0.7, cut > 0.02 ? -cut : 0);
      shelf[0].run(l, l, i, to); shelf[1].run(r, r, i, to);
    }
  } };
}

// ───────────── colour ─────────────

/** Soft clipping that leaves quiet sound alone and roughly keeps the level. `drive` 0 is transparent. */
export function saturate(drive: number, mix = 1): Fx {
  const k = Math.max(1e-3, dbToGain(drive) - 1), g = Math.pow(1 + k, 0.3) / k, dry = 1 - mix;
  return { latency: 0, tailSec: 0, process(l, r, n) { for (let i = 0; i < n; i++) { l[i] = l[i] * dry + softClip(l[i] * k) * g * mix; r[i] = r[i] * dry + softClip(r[i] * k) * g * mix; } } };
}

function telephone(v: Record<string, number>): Fx {
  const f = [new Biquad('highpass', 340, 0.9), new Biquad('highpass', 300), new Biquad('peak', 1700, 0.8, 5), new Biquad('lowpass', 3300, 0.9), new Biquad('lowpass', 3500)];
  let wet = new Float32Array(0);
  return { latency: 0, tailSec: 0, process(l, r, n) {
    if (wet.length < n) wet = new Float32Array(n);
    for (let i = 0; i < n; i++) wet[i] = (l[i] + r[i]) / 2;
    f[0].run(wet, wet, 0, n); f[1].run(wet, wet, 0, n); f[2].run(wet, wet, 0, n);
    for (let i = 0; i < n; i++) wet[i] = softClip(wet[i] * 2.2) / 1.9;
    f[3].run(wet, wet, 0, n); f[4].run(wet, wet, 0, n);
    for (let i = 0; i < n; i++) { l[i] += (wet[i] - l[i]) * v.mix; r[i] += (wet[i] - r[i]) * v.mix; }
  } };
}

// ───────────── space ─────────────

function echo(v: Record<string, number>): Fx {
  const len = Math.round((v.timeMs / 1000) * RATE), bufL = new Float32Array(len), bufR = new Float32Array(len), lp = pair(() => new Biquad('lowpass', 4800, 0.6));
  const hp = pair(() => new Biquad('highpass', 180, 0.6));
  let at = 0;
  return {
    latency: 0, tailSec: (v.timeMs / 1000) * (v.feedback > 0.01 ? Math.min(20, 1 + Math.log(0.001) / Math.log(v.feedback)) : 1),
    process(l, r, n) {
      for (let i = 0; i < n; i++) {
        const el = bufL[at], er = bufR[at], fl = lp[0].tick(hp[0].tick(el)) * v.feedback, fr = lp[1].tick(hp[1].tick(er)) * v.feedback, mid = (l[i] + r[i]) / 2;
        // With spread, the first repeat leans left and each following one swaps sides.
        bufL[at] = l[i] + (mid * 1.2 - l[i]) * v.spread + fl + (fr - fl) * v.spread; bufR[at] = r[i] * (1 - v.spread) + fr + (fl - fr) * v.spread;
        if (++at === len) at = 0;
        l[i] += el * v.mix; r[i] += er * v.mix;
      }
    },
  };
}

/** Samples each delay line advances at a time; must stay below the shortest line at the smallest room size. */
const STEP = 128;
/**
 * Eight-line feedback delay network behind two diffusers. It runs at half the sample rate, which halves its cost and only loses
 * reflections above 10 kHz that damping removes anyway. Lows are kept out of the tail so voices and beds stay clear.
 */
export class Reverb implements Fx {
  readonly latency = 0; readonly tailSec: number;
  private lines: Float32Array[]; private at = new Int32Array(8); private gain: Float64Array; private lpf = new Float64Array(8); private damp: number; private mix: number;
  private dry: number;
  private pre: [DelayLine, DelayLine]; private aps: { buf: Float32Array; at: number }[];
  private tone = [0, 1].map(() => [new Biquad('highpass', 230), new Biquad('lowpass', 9500, 0.54), new Biquad('lowpass', 9500, 1.31)]);
  private wet: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)]; private tap = Array.from({ length: 8 }, () => new Float32Array(STEP));
  private sum = new Float32Array(STEP); private phase = 0; private last = [0, 0];
  constructor(v: Record<string, number>, dry = 1) {
    const size = clamp(v.size, 0.2, 2), rate = RATE / 2, pre = Math.round(((v.preDelayMs ?? 0) / 1000) * RATE);
    // Keeps `mix` meaning about the same amount of room whatever its size and length.
    this.dry = dry; this.mix = v.mix * 1.7 * Math.pow((1.2 * size) / Math.max(0.1, v.decay), 0.35); this.tailSec = (v.preDelayMs ?? 0) / 1000 + v.decay * 1.1;
    this.lines = [709, 821, 907, 997, 1109, 1229, 1361, 1481].map((d) => new Float32Array(Math.round(d * size)));
    this.gain = Float64Array.from(this.lines, (b) => Math.pow(10, (-3 * b.length) / (Math.max(0.05, v.decay) * rate)));
    this.damp = 1 - (0.75 * clamp(v.damp, 0, 1)) ** 2;
    this.pre = [new DelayLine(pre), new DelayLine(pre)];
    this.aps = [113, 173, 131, 191].map((d) => ({ buf: new Float32Array(d), at: 0 }));
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    if (this.wet[0].length < n) this.wet = [new Float32Array(n), new Float32Array(n)];
    const { wet, phase } = this, m = (n + 1 - phase) >> 1;
    for (let c = 0; c < 2; c++) {
      const x = c ? r : l, w = wet[c];
      for (let i = 0; i < n; i++) w[i] = x[i];
      this.pre[c].run(w, n);
      for (const f of this.tone[c]) f.run(w, w, 0, n);
      for (let i = phase, k = 0; i < n; i += 2, k++) w[k] = w[i];
      diffuse(this.aps[c * 2], w, m); diffuse(this.aps[c * 2 + 1], w, m);
    }
    for (let from = 0; from < m; from += STEP) this.advance(from, Math.min(STEP, m - from));
    for (let c = 0; c < 2; c++) this.last[c] = spread(wet[c], c ? r : l, n, phase, this.last[c], this.mix, this.dry);
    this.phase = (phase + n) & 1;
  }
  private advance(from: number, m: number): void {
    const { tap, sum, lines, at, lpf, damp, gain, wet: [wl, wr] } = this;
    sum.fill(0);
    for (let k = 0; k < 8; k++) lpf[k] = readLine(lines[k], at[k], tap[k], sum, m, gain[k], damp, lpf[k]);
    for (let k = 0; k < 8; k++) at[k] = writeLine(lines[k], at[k], tap[k], sum, k & 1 ? wr : wl, from, m);
    const [a, b, c, d, e, f, g, h] = tap;
    for (let i = 0, j = from; i < m; i++, j++) { wl[j] = a[i] - c[i] + e[i] - g[i] + 0.4 * (b[i] - f[i]); wr[j] = b[i] - d[i] + f[i] - h[i] + 0.4 * (c[i] - g[i]); }
  }
}
function diffuse(a: { buf: Float32Array; at: number }, x: Float32Array, n: number): void {
  const { buf } = a, len = buf.length;
  let p = a.at;
  for (let i = 0; i < n; i++) { const y = buf[p] - 0.62 * x[i]; buf[p] = x[i] + 0.62 * y; x[i] = y; if (++p === len) p = 0; }
  a.at = p;
}
function readLine(line: Float32Array, p: number, out: Float32Array, sum: Float32Array, n: number, gain: number, damp: number, z: number): number {
  for (let i = 0; i < n; i++) { z += (line[p] * gain - z) * damp + 1e-18; out[i] = z; sum[i] += z; if (++p === line.length) p = 0; }
  return z;
}
/** Householder feedback: every line returns itself minus a quarter of the sum, plus its share of the input. */
function writeLine(line: Float32Array, p: number, x: Float32Array, sum: Float32Array, input: Float32Array, from: number, n: number): number {
  for (let i = 0; i < n; i++) { line[p] = x[i] - sum[i] * 0.25 + input[from + i] * 0.5; if (++p === line.length) p = 0; }
  return p;
}
/** Brings the half-rate tail back to full rate by interpolation and mixes it with the dry sound. */
function spread(wet: Float32Array, out: Float32Array, n: number, phase: number, last: number, mix: number, dry: number): number {
  for (let i = 0, k = 0; i < n; i++) {
    let w = last;
    if (((i + phase) & 1) === 0) { w = (last + wet[k]) * 0.5; last = wet[k++]; }
    out[i] = out[i] * dry + w * mix;
  }
  return last;
}

// ───────────── denoise ─────────────

const N = 1024, HOP = 256, BINS = N / 2 + 1;
/** Frames per sub-window and number of sub-windows searched for the quietest moment (about 1.5 s together). */
const SUB = 35, SUBS = 8;

/**
 * Light broadband noise reduction. The noise in each band is taken from its quietest recent moment, and bands near that level
 * are lowered by at most `amount`. Meant for fan, hiss and room noise under speech; heavy repair belongs in @cut/speech.
 */
export class SpectralGate implements Fx {
  readonly latency = N; readonly tailSec = 0;
  private floor: number; private sense: number; private fft = new Fft(N); private win = hann(N);
  private inL = new Float32Array(N); private inR = new Float32Array(N); private outL = new Float32Array(N); private outR = new Float32Array(N); private fill = 0;
  private re = new Float64Array(N); private im = new Float64Array(N); private smooth = new Float64Array(BINS).fill(-1); private noise = new Float64Array(BINS);
  private gain = new Float64Array(BINS).fill(1); private want = new Float64Array(BINS);
  private subs = Array.from({ length: SUBS }, () => new Float64Array(BINS).fill(Infinity)); private past = new Float64Array(BINS); private power = new Float64Array(BINS); private frames = 0;
  constructor(amountDb: number, sensitivity: number) { this.floor = dbToGain(-amountDb); this.sense = sensitivity; }

  prime(l: Float32Array, r: Float32Array): void { for (let i = 0; i + N <= l.length; i += HOP) { this.analyse(l, r, i); this.track(); } }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const at = N - HOP + this.fill, o = this.fill, x = l[i], y = r[i];
      l[i] = this.outL[o]; r[i] = this.outR[o];
      this.inL[at] = x; this.inR[at] = y;
      if (++this.fill === HOP) { this.frame(); this.fill = 0; }
    }
  }
  private analyse(l: Float32Array, r: Float32Array, from: number): void {
    // Left and right share one complex transform; the gain is real and symmetric, so they separate again on the way back.
    for (let i = 0; i < N; i++) { this.re[i] = l[from + i] * this.win[i]; this.im[i] = r[from + i] * this.win[i]; }
    this.fft.run(this.re, this.im);
  }
  /** Follows the quietest smoothed level of each band, one sub-window at a time. */
  private track(): void {
    const { re, im, power, smooth, noise, past } = this, sub = this.subs[Math.floor(this.frames / SUB) % SUBS];
    if (this.frames % SUB === 0) {
      sub.fill(Infinity); past.fill(Infinity);
      for (const s of this.subs) for (let k = 0; k < BINS; k++) if (s[k] < past[k]) past[k] = s[k];
    }
    for (let k = 0; k < BINS; k++) {
      const j = (N - k) & (N - 1), pw = (re[k] * re[k] + im[k] * im[k] + re[j] * re[j] + im[j] * im[j]) / 2, s = smooth[k] < 0 ? pw : smooth[k] + (pw - smooth[k]) * 0.12;
      power[k] = pw; smooth[k] = s;
      if (s < sub[k]) sub[k] = s;
      // The minimum of a smoothed spectrum sits well below its mean, hence the factor.
      noise[k] = Math.min(past[k], sub[k]) * 2.3;
    }
    this.frames++;
  }
  private frame(): void {
    const { re, im, gain, want, power, noise } = this;
    this.analyse(this.inL, this.inR, 0); this.track();
    // With under half a second heard, a "quietest moment" may still be the voice itself, so ease in.
    const trust = clamp((this.frames - 40) / 60, 0, 1);
    for (let k = 0; k < BINS; k++) want[k] = 1 - trust * (1 - clamp(1 - (noise[k] * this.sense) / (power[k] + 1e-12), this.floor, 1));
    for (let k = 0; k < BINS; k++) {
      const w = (want[Math.max(0, k - 1)] + 2 * want[k] + want[Math.min(BINS - 1, k + 1)]) / 4;
      gain[k] += (w - gain[k]) * (w > gain[k] ? 0.7 : 0.12);
      re[k] *= gain[k]; im[k] *= gain[k];
      if (k > 0 && k < N / 2) { re[N - k] *= gain[k]; im[N - k] *= gain[k]; }
    }
    this.fft.run(re, im, true);
    const { outL, outR, inL, inR, win } = this, scale = 1 / (N * 1.5);
    outL.copyWithin(0, HOP); outR.copyWithin(0, HOP); outL.fill(0, N - HOP); outR.fill(0, N - HOP);
    for (let i = 0; i < N; i++) { outL[i] += re[i] * win[i] * scale; outR[i] += im[i] * win[i] * scale; }
    inL.copyWithin(0, HOP); inR.copyWithin(0, HOP);
  }
}
