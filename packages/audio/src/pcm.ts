/** Shared vocabulary: planar float audio, decibels, and a seeded random source. */

export interface Pcm { sampleRate: number; channels: Float32Array[] }

/** Every mix, synth and source in CUT runs at this rate. */
export const RATE = 48_000;
/** Reported instead of -Infinity, so readings survive JSON. */
export const SILENCE_LUFS = -70;
export const SILENCE_DB = -120;

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => (g > 1e-6 ? 20 * Math.log10(g) : SILENCE_DB);
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Smooth saturation: follows tanh within 2.5%, reaches exactly ±1, and costs a fraction of it. */
export const softClip = (x: number): number => (x >= 3 ? 1 : x <= -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x));
/** One-pole coefficient that covers 63% of a step in `ms`. */
export const poleFor = (ms: number, rate = RATE): number => 1 - Math.exp(-1 / Math.max(1e-3, (ms / 1000) * rate));

export const stereo = (samples: number, sampleRate = RATE): Pcm => ({ sampleRate, channels: [new Float32Array(samples), new Float32Array(samples)] });
export const frameCount = (pcm: Pcm): number => pcm.channels[0]?.length ?? 0;
export function slice(pcm: Pcm, from: number, to: number): Pcm { return { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.slice(from, to)) }; }

/** Fast seeded generator (mulberry32). The same seed gives the same sound on every machine. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bf03635) >>> 0; this.next(); }
  /** 0..1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** -1..1 */
  bi(): number { return this.next() * 2 - 1; }
  range(lo: number, hi: number): number { return lo + (hi - lo) * this.next(); }
}

/** A Float32Array that grows; used for per-millisecond measurements of long mixes. */
export class Series {
  private buf = new Float32Array(4096);
  length = 0;
  push(v: number): void {
    if (this.length === this.buf.length) { const b = new Float32Array(this.buf.length * 2); b.set(this.buf); this.buf = b; }
    this.buf[this.length++] = v;
  }
  view(): Float32Array { return this.buf.subarray(0, this.length); }
}

// The loops below are where a mix spends its time. They stay this small so the engine compiles each once and well.
/** dst[to + i] += src[from + i] · gain */
export function addScaled(dst: Float32Array, to: number, src: Float32Array, from: number, n: number, gain: number): void { for (let i = 0; i < n; i++) dst[to + i] += src[from + i] * gain; }
export function scale(x: Float32Array, n: number, gain: number): void { if (gain !== 1) for (let i = 0; i < n; i++) x[i] *= gain; }
export function multiply(x: Float32Array, n: number, by: Float32Array): void { for (let i = 0; i < n; i++) x[i] *= by[i]; }
export function peakOf(x: Float32Array, from: number, to: number): number { let m = 0; for (let i = from; i < to; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > m) m = v; } return m; }
