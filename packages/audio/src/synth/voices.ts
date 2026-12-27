/** Every instrument CUT can play, built from oscillators, noise and decaying resonances. Nothing here is sampled. */
import { Biquad } from '../filters.ts';
import { clamp, peakOf, RATE, softClip, type Rng } from '../pcm.ts';

export type Sample = Float32Array | [Float32Array, Float32Array];
export interface Note { hz: number; /** Held length, seconds. Ringing instruments may go on for longer. */ sec: number; /** 0..1; louder is also brighter. */ vel: number; rng: Rng }

const TAU = Math.PI * 2;
const samples = (sec: number): number => Math.max(1, Math.round(sec * RATE));
export const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** Fades the last few milliseconds so nothing ends on a step. */
export function seal(x: Float32Array, ms = 5): Float32Array {
  const n = Math.min(x.length, samples(ms / 1000));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  return x;
}
/** Drops the end of a sound once it has fallen 66 dB below its peak: nobody hears it, and mixing it would take real time. */
export function audible(x: Float32Array): Float32Array {
  const floor = peakOf(x, 0, x.length) * 0.0005;
  let end = x.length;
  while (end > 1 && Math.abs(x[end - 1]) < floor) end--;
  return end === x.length ? x : seal(x.slice(0, end));
}
/** A resonance: frequency, level, and time constant of its decay in seconds. */
export type Mode = [hz: number, amp: number, tau: number];

/** Adds decaying sine modes. Two multiplications per sample and mode, so even a piano note is cheap. */
export function modes(out: Float32Array, list: Mode[], attackMs = 0.4, from = 0): Float32Array {
  const rise = Math.max(1, (attackMs / 1000) * RATE);
  for (const [hz, amp, tau] of list) {
    if (hz >= RATE * 0.45 || amp === 0) continue;
    const w = (TAU * hz) / RATE, d = Math.exp(-1 / (tau * RATE)), k1 = 2 * d * Math.cos(w), k2 = d * d, end = Math.min(out.length, from + Math.ceil(tau * 9 * RATE));
    let y1 = 0, y2 = (-amp * Math.sin(w)) / d;
    for (let i = from, k = 0; i < end; i++, k++) { const y = k1 * y1 - k2 * y2; y2 = y1; y1 = y; out[i] += k < rise ? (y2 * k) / rise : y2; }
  }
  return out;
}

/** Filtered noise burst with an exponential decay. */
export function burst(out: Float32Array, rng: Rng, o: { amp: number; tau: number; hp?: number; lp?: number; q?: number; attackMs?: number; from?: number }): Float32Array {
  const from = o.from ?? 0, n = Math.min(out.length - from, Math.ceil(o.tau * 9 * RATE)), rise = Math.max(1, ((o.attackMs ?? 0.2) / 1000) * RATE);
  if (n <= 0) return out;
  const x = new Float32Array(n), d = Math.exp(-1 / (o.tau * RATE));
  for (let i = 0; i < n; i++) x[i] = rng.bi();
  if (o.hp) new Biquad('highpass', o.hp, o.q).run(x);
  if (o.lp) new Biquad('lowpass', o.lp, o.q).run(x);
  for (let i = 0, e = o.amp; i < n; i++, e *= d) out[from + i] += x[i] * e * (i < rise ? i / rise : 1);
  return out;
}

/** State-variable filter whose cutoff may move every sample. */
class Svf {
  private s1 = 0; private s2 = 0; private a1 = 0; private a2 = 0; private a3 = 0; private k = 1;
  set(hz: number, q: number): void { const g = Math.tan((Math.PI * clamp(hz, 20, RATE * 0.45)) / RATE); this.k = 1 / q; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
  low(x: number): number {
    const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    return v2;
  }
}

/** Adds a band-limited sawtooth (or square, which is a saw minus itself half a cycle later). */
function saw(out: Float32Array, hz: number, phase: number, amp: number): void {
  const d = hz / RATE;
  for (let i = 0, p = phase; i < out.length; i++) {
    let y = 2 * p - 1;
    if (p < d) { const t = p / d; y -= t + t - t * t - 1; } else if (p > 1 - d) { const t = (p - 1) / d; y -= t * t + t + t + 1; }
    out[i] += y * amp;
    p += d; if (p >= 1) p -= 1;
  }
}

/** Filtered saws under an envelope: stabs, plucks, synth basses and pads all come from here. */
function saws(n: Note, o: { detune: number[]; from: number; to: number; sweep: number; q?: number; attack: number; decay?: number; release: number; square?: boolean; sub?: number }): Float32Array {
  const len = samples(n.sec + o.release), out = new Float32Array(len), f = new Svf(), hold = samples(n.sec), rel = o.release * RATE, att = Math.max(1, o.attack * RATE);
  const sub = (TAU * n.hz) / RATE, drop = o.decay ? Math.exp(-1 / (o.decay * RATE)) : 1;
  for (const cents of o.detune) {
    const hz = n.hz * Math.pow(2, cents / 1200), phase = n.rng.next();
    saw(out, hz, phase, 1 / o.detune.length);
    if (o.square) saw(out, hz, (phase + 0.5) % 1, -1 / o.detune.length);
  }
  for (let i = 0, fade = 1; i < len; i++) {
    if (i % 16 === 0) f.set(o.to + (o.from - o.to) * Math.exp(-i / (o.sweep * RATE)), o.q ?? 0.8);
    let x = f.low(out[i]);
    if (o.sub) x += Math.sin(i * sub) * o.sub;
    fade *= drop;
    if (i < att) x *= i / att;
    if (i > hold) { const u = Math.max(0, 1 - (i - hold) / rel); x *= u * u; }
    out[i] = x * fade;
  }
  return out;
}

/** Plucked string (Karplus–Strong with a tuned fractional delay). */
function string(n: Note, o: { bright: number; t60: number; pick: number }): Float32Array {
  const len = samples(Math.min(n.sec + 0.6, o.t60)), out = new Float32Array(len), period = RATE / n.hz - 0.5, N = Math.floor(period - 0.1), frac = period - N, ap = (1 - frac) / (1 + frac);
  const buf = new Float32Array(N), soft = new Biquad('lowpass', clamp(n.hz * (3 + 14 * o.bright * n.vel), 400, 14000), 0.6), lag = Math.max(1, Math.round(N * o.pick));
  // A string pulled aside at `pick` and let go, plus a little scrape. Noise alone would give every note a different tone.
  for (let i = 0; i < N; i++) buf[i] = (i < lag ? 1 - o.pick : -o.pick) + n.rng.bi() * 0.16;
  for (let turn = 0; turn < 2; turn++) for (let i = 0; i < N; i++) { const y = soft.tick(buf[i]); if (turn) buf[i] = y; }
  const rho = Math.pow(10, -3 / (n.hz * o.t60)), hold = samples(n.sec);
  let p = 0, prev = 0, ax = 0, ay = 0;
  for (let i = 0; i < len; i++) {
    const y = buf[p], lp = (y + prev) * 0.5 * (i > hold ? rho * 0.985 : rho);
    prev = y;
    const a = ap * (lp - ay) + ax; ax = lp; ay = a;
    buf[p] = a; if (++p === N) p = 0;
    out[i] = y;
  }
  return seal(out, 20);
}

const drive = (x: Float32Array, k: number): Float32Array => { const g = 1 / softClip(k); for (let i = 0; i < x.length; i++) x[i] = softClip(x[i] * k) * g; return x; };
const lowpassed = (x: Float32Array, hz: number): Float32Array => { new Biquad('lowpass', hz).run(x); return x; };
/** Moves a pitch by octaves into [lo, lo·2). */
export const fold = (hz: number, lo: number): number => { let f = hz; while (f < lo) f *= 2; while (f >= lo * 2) f /= 2; return f; };

// ───────────── drums ─────────────

const kick = (o: { from: number; bend: number; tau: number; click: number; drive: number; lp?: number }) => (n: Note): Float32Array => {
  const f0 = fold(n.hz, 42), out = new Float32Array(samples(o.tau * 6));
  for (let i = 0, ph = 0; i < out.length; i++) {
    const t = i / RATE;
    ph += (TAU * (f0 + (o.from - f0) * Math.exp(-t / o.bend) + f0 * 0.35 * Math.exp(-t / (o.bend * 3.5)))) / RATE;
    out[i] = Math.sin(ph) * Math.exp(-Math.max(0, t - 0.03) / o.tau) * Math.min(1, t / 0.0006);
  }
  burst(out, n.rng, { amp: o.click, tau: 0.004, hp: 900, lp: 6500 });
  if (o.lp) lowpassed(out, o.lp);
  return seal(drive(out, o.drive), 12);
};

const snare = (o: { tone: number; body: number; noise: number; tau: number; hp: number; lp: number; drive: number }) => (n: Note): Float32Array => {
  const out = new Float32Array(samples(o.tau * 8)), f = o.tone * (1 + n.rng.bi() * 0.015);
  modes(out, [[f, o.body, 0.055], [f * 1.61, o.body * 0.55, 0.035], [f * 2.4, o.body * 0.2, 0.02]]);
  burst(out, n.rng, { amp: o.noise, tau: o.tau, hp: o.hp, lp: o.lp });
  burst(out, n.rng, { amp: o.noise * 0.8, tau: 0.006, hp: 1800, lp: 9000 });
  return seal(drive(out, o.drive), 10);
};

const clap = (n: Note): Float32Array => {
  const out = new Float32Array(samples(0.42)), at = [0, 0.0105, 0.0205, 0.031].map((t) => samples(Math.max(0, t + n.rng.bi() * 0.0012)));
  at.forEach((from, i) => burst(out, n.rng, { amp: i === 3 ? 0.9 : 0.75, tau: i === 3 ? 0.062 : 0.0045, hp: 850, lp: 5200, q: 0.8, from }));
  return seal(out, 20);
};

/** Six clashing squares and noise, high-passed: a cymbal-like shimmer without samples. */
const metal = (tau: number, tone: number, hp: number, lp: number) => (n: Note): Float32Array => {
  const out = new Float32Array(samples(tau * 7)), parts = [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => ({ d: (f * tone * (1 + n.rng.bi() * 0.01)) / RATE, p: n.rng.next() }));
  const d = Math.exp(-1 / (tau * RATE)), a = new Biquad('highpass', hp, 0.8), b = new Biquad('highpass', hp * 0.8), c = new Biquad('lowpass', lp);
  for (let i = 0, e = 1; i < out.length; i++, e *= d) {
    let s = 0;
    for (const o of parts) { o.p += o.d; if (o.p >= 1) o.p -= Math.floor(o.p); s += o.p < 0.5 ? 1 : -1; }
    out[i] = c.tick(b.tick(a.tick(s * 0.11 + n.rng.bi() * 0.55))) * e * Math.min(1, i / 18);
  }
  return seal(out, 8);
};

const shaker = (n: Note): Float32Array => {
  const out = new Float32Array(samples(0.11)), a = new Biquad('highpass', 4800, 0.7), b = new Biquad('lowpass', 10500, 0.7), rise = 0.012 + n.rng.next() * 0.006;
  for (let i = 0; i < out.length; i++) { const t = i / RATE; out[i] = b.tick(a.tick(n.rng.bi())) * (t < rise ? (t / rise) ** 2 : Math.exp(-(t - rise) / 0.02)); }
  return seal(out);
};
const modal = (sec: number, list: (hz: number) => Mode[], noise?: { amp: number; tau: number; hp?: number; lp?: number }) => (n: Note): Float32Array => {
  const out = new Float32Array(samples(sec)), bend = 1 + n.rng.bi() * 0.006;
  modes(out, list(n.hz * bend));
  if (noise) burst(out, n.rng, noise);
  return seal(out, 10);
};
/** Skin drum: a mode that falls slightly in pitch, with a soft hand on top. */
const skin = (hz: number, tau: number, slap: number) => (n: Note): Float32Array => {
  const out = new Float32Array(samples(tau * 7)), f = hz * (1 + n.rng.bi() * 0.02);
  for (let i = 0, ph = 0; i < out.length; i++) { const t = i / RATE; ph += (TAU * f * (1 + 0.16 * Math.exp(-t / 0.018))) / RATE; out[i] = (Math.sin(ph) + 0.22 * Math.sin(ph * 1.59) * Math.exp(-t / 0.03)) * Math.exp(-t / tau) * Math.min(1, t / 0.0008); }
  burst(out, n.rng, { amp: slap, tau: 0.007, hp: 700, lp: 4200 });
  return seal(out, 10);
};
const brush = (n: Note): Float32Array => {
  const out = new Float32Array(samples(0.42)), a = new Biquad('highpass', 1500, 0.6), b = new Biquad('lowpass', 7000, 0.6);
  for (let i = 0; i < out.length; i++) { const t = i / RATE; out[i] = b.tick(a.tick(n.rng.bi())) * (Math.exp(-t / 0.03) * 0.7 + 0.5 * Math.min(1, t / 0.03) * Math.exp(-t / 0.085)); }
  modes(out, [[196, 0.16, 0.05]]);
  return seal(out, 20);
};
/** Soft filtered noise wash that marks a new section. */
const wash = (n: Note): Float32Array => {
  const out = new Float32Array(samples(2.6)), a = new Biquad('highpass', 3800, 0.6), f = new Svf();
  for (let i = 0; i < out.length; i++) { const t = i / RATE; if (i % 32 === 0) f.set(3500 + 8500 * Math.exp(-t / 0.5), 0.7); out[i] = f.low(a.tick(n.rng.bi())) * Math.min(1, t / 0.002) * (0.75 * Math.exp(-t / 0.55) + 0.25 * Math.exp(-t / 0.08)); }
  return seal(out, 300);
};
/** Noise that opens up over the note and stops dead: the breath before a section. */
const lift = (n: Note): Float32Array => {
  const out = new Float32Array(samples(n.sec)), a = new Biquad('highpass', 500, 0.6), f = new Svf();
  for (let i = 0; i < out.length; i++) { const u = i / out.length; if (i % 32 === 0) f.set(700 + 8000 * u * u, 1.1); out[i] = f.low(a.tick(n.rng.bi())) * u * u; }
  return seal(out, 12);
};
/** Sparse dust and faint hiss, like a worn record. */
const dust = (n: Note): Float32Array => {
  const out = new Float32Array(samples(n.sec)), lp = new Biquad('lowpass', 5200), hp = new Biquad('highpass', 700);
  for (let i = 0; i < out.length; i++) { const r = n.rng.next(); out[i] = r > 0.99982 ? n.rng.bi() * (0.4 + n.rng.next()) : n.rng.bi() * 0.012; }
  lp.run(out); hp.run(out);
  return out;
};

// ───────────── bass ─────────────

const subBass = (n: Note): Float32Array => {
  const out = new Float32Array(samples(n.sec + 0.05)), hold = samples(n.sec), rel = 0.05 * RATE;
  // The octave above keeps the line audible on a phone speaker.
  modes(out, [[n.hz, 0.8, 1.7], [n.hz * 2, 0.26, 1.2], [n.hz * 3, 0.08, 0.8]], 5.4);
  for (let i = 0; i < out.length; i++) out[i] *= (0.72 + 0.28 * Math.exp(-i / (0.12 * RATE))) * (i > hold ? Math.max(0, 1 - (i - hold) / rel) : 1);
  return drive(out, 0.9);
};
/** Long, driven kick-bass whose pitch slides to `to` when asked. */
const slideBass = (n: Note & { to?: number }): Float32Array => {
  const out = new Float32Array(samples(n.sec + 0.08)), hold = n.sec * RATE;
  for (let i = 0, ph = 0; i < out.length; i++) {
    const t = i / RATE, u = clamp((t / n.sec - 0.55) / 0.25, 0, 1), f = n.hz * Math.pow((n.to ?? n.hz) / n.hz, u * u * (3 - 2 * u)) * (1 + 0.9 * Math.exp(-t / 0.018));
    ph += (TAU * f) / RATE;
    out[i] = Math.sin(ph) * Math.min(1, i / 60) * Math.exp(-t / 0.75) * (i > hold ? Math.max(0, 1 - (i - hold) / (0.08 * RATE)) : 1);
  }
  drive(out, 2.4);
  return lowpassed(out, 1400);
};
/** Log drum: a struck, falling tone somewhere between a tom and a bass. */
const logBass = (n: Note): Float32Array => {
  const out = new Float32Array(samples(Math.min(0.6, n.sec + 0.15)));
  for (let i = 0, ph = 0; i < out.length; i++) { const t = i / RATE; ph += (TAU * n.hz * (1 + 1.3 * Math.exp(-t / 0.014) + 0.05 * Math.exp(-t / 0.1))) / RATE; out[i] = Math.sin(ph + 0.9 * Math.exp(-t / 0.05) * Math.sin(ph * 2)) * Math.exp(-t / 0.17) * Math.min(1, i / 40); }
  return seal(lowpassed(drive(out, 1.6), 2600), 30);
};
const upright = (n: Note): Float32Array => {
  const out = new Float32Array(samples(Math.min(1.3, n.sec + 0.25))), f = n.hz, k = 0.6 + 0.6 * n.vel;
  modes(out, [[f, 1, 0.34], [f * 2.003, 0.5 * k, 0.2], [f * 3.01, 0.26 * k, 0.11], [f * 4.03, 0.12 * k, 0.07], [f * 5.06, 0.07 * k, 0.045]], 3);
  burst(out, n.rng, { amp: 0.12, tau: 0.008, hp: 250, lp: 1600 });
  const hold = samples(n.sec), rel = 0.09 * RATE;
  for (let i = hold; i < out.length; i++) out[i] *= Math.max(0, 1 - (i - hold) / (rel * 2.5));
  return seal(drive(out, 0.7), 10);
};

// ───────────── keys ─────────────

const rhodes = (n: Note): Float32Array => {
  const out = new Float32Array(samples(n.sec + 0.35)), w = (TAU * n.hz) / RATE, tau = clamp(1.5 * Math.pow(260 / n.hz, 0.5), 0.4, 2.2), hold = n.sec * RATE, idx = 0.8 + 1.5 * n.vel;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE, m = Math.sin(w * i) * idx * Math.exp(-t / (tau * 0.45)), tine = n.hz * 14 < 9000 ? 0.09 * n.vel * Math.sin(w * 14 * i) * Math.exp(-t / 0.045) : 0;
    out[i] = (Math.sin(w * i + m) + tine) * Math.exp(-t / tau) * Math.min(1, i / 90) * (i > hold ? Math.max(0, 1 - (i - hold) / (0.35 * RATE)) ** 2 : 1);
  }
  return out;
};
const piano = (n: Note): Float32Array => {
  const out = new Float32Array(samples(Math.min(4, n.sec + 0.7))), list: Mode[] = [], base = clamp(2.6 * Math.pow(220 / n.hz, 0.6), 0.6, 4), soft = 0.82 - 0.55 * n.vel;
  for (let k = 1; k <= 12; k++) {
    const f = k * n.hz * Math.sqrt(1 + 0.00035 * k * k), a = Math.pow(k, -1.1) * Math.exp(-(k - 1) * soft * 0.55 * Math.pow(n.hz / 260, 0.35)) * Math.abs(Math.sin((Math.PI * k) / 7.5));
    // Two strings a hair apart, one decaying faster, give the note its bloom.
    list.push([f, a * 2.1, base / (1 + 0.35 * k)], [f * 1.0006, a * 0.9, (base * 0.35) / (1 + 0.2 * k)]);
  }
  modes(out, list, 4);
  burst(out, n.rng, { amp: 0.05, tau: 0.012, hp: 180, lp: 1200, attackMs: 1.5 });
  const hold = samples(n.sec), rel = 0.7 * RATE;
  for (let i = hold; i < out.length; i++) out[i] *= Math.max(0, 1 - (i - hold) / rel) ** 2;
  return seal(out, 20);
};
const glass = (n: Note): Float32Array => modes(new Float32Array(samples(1.9)), [[n.hz, 1, 0.42], [n.hz * 2.001, 0.34 * n.vel, 0.25], [n.hz * 3.012, 0.2 * n.vel, 0.12], [n.hz * 5.43, 0.12 * n.vel, 0.045], [n.hz * 8.9, 0.05 * n.vel, 0.02]], 1.2);
const bell = (n: Note): Float32Array => {
  const out = new Float32Array(samples(1.8)), w = (TAU * n.hz) / RATE, tau = 0.5;
  for (let i = 0; i < out.length; i++) { const t = i / RATE; out[i] = Math.sin(w * i + (0.5 + 1.3 * n.vel) * Math.exp(-t / 0.16) * Math.sin(w * 3.5 * i)) * Math.exp(-t / tau) * Math.min(1, i / 60); }
  return seal(out, 60);
};
const marimba = (n: Note): Float32Array => {
  const tau = clamp(0.32 * Math.pow(262 / n.hz, 0.55), 0.08, 0.6), out = new Float32Array(samples(Math.min(1.4, tau * 7)));
  modes(out, [[n.hz, 1, tau], [n.hz * 3.93, 0.3 * n.vel, tau * 0.28], [n.hz * 9.4, 0.12 * n.vel, tau * 0.1]], 0.8);
  burst(out, n.rng, { amp: 0.12, tau: 0.005, hp: 300, lp: 2200 });
  return seal(out, 20);
};
const organ = (n: Note): Float32Array => {
  const out = new Float32Array(samples(n.sec + 0.04)), hold = samples(n.sec), rel = 0.04 * RATE;
  modes(out, [[n.hz, 0.42, 0.5], [n.hz * 2, 0.3, 0.5], [n.hz * 3, 0.18, 0.5], [n.hz * 4, 0.085, 0.5], [n.hz / 2, 0.15, 0.5]], 2.3);
  burst(out, n.rng, { amp: 0.06, tau: 0.003, hp: 1500 });
  for (let i = hold; i < out.length; i++) out[i] *= Math.max(0, 1 - (i - hold) / rel);
  return seal(out, 4);
};
/** Slow opposite tremolo on the two sides: the stereo sway of a suitcase piano or a rotating speaker. */
const sway = (x: Float32Array, hz: number, depth: number): Sample => {
  const l = new Float32Array(x.length), r = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { const m = depth * Math.sin((TAU * hz * i) / RATE + 0.6); l[i] = x[i] * (1 + m); r[i] = x[i] * (1 - m); }
  return [l, r];
};
const pad = (warm: number) => (n: Note): Sample => {
  const side = (k: number) => saws(n, { detune: k ? [-7, 5] : [-4, 8], from: warm * 0.6, to: warm, sweep: 0.8, q: 0.6, attack: Math.min(0.4, n.sec * 0.3), release: 0.6 });
  return [side(0), side(1)];
};

export type Group = 'drums' | 'bass' | 'music' | 'lead';
export interface Instrument {
  group: Group; make(n: Note & { to?: number }): Sample;
  /** Linear level that puts instruments on an even footing before a style balances them. */
  level: number; pan?: number;
  /** Share sent to the style's reverb. */
  send?: number;
  /** How many slightly different takes to rotate through, so repeats do not sound like a machine gun. */
  takes?: number;
}

export const INSTRUMENTS = {
  kickSoft: { group: 'drums', level: 0.384, make: kick({ from: 120, bend: 0.02, tau: 0.13, click: 0.06, drive: 1 }) },
  kickPunch: { group: 'drums', level: 0.409, make: kick({ from: 230, bend: 0.016, tau: 0.15, click: 0.22, drive: 1.7 }) },
  kickDusty: { group: 'drums', level: 0.384, make: kick({ from: 170, bend: 0.018, tau: 0.1, click: 0.2, drive: 2.3, lp: 3200 }) },
  kickHeart: { group: 'drums', level: 0.372, make: kick({ from: 74, bend: 0.03, tau: 0.17, click: 0.02, drive: 0.9 }) },
  stomp: { group: 'drums', level: 0.372, send: 0.12, takes: 3, make: kick({ from: 150, bend: 0.024, tau: 0.09, click: 0.35, drive: 1.6, lp: 2200 }) },
  snareDusty: { group: 'drums', level: 0.546, send: 0.06, takes: 3, make: snare({ tone: 190, body: 0.8, noise: 0.6, tau: 0.06, hp: 900, lp: 6200, drive: 1.7 }) },
  snareCrisp: { group: 'drums', level: 0.468, send: 0.08, takes: 3, make: snare({ tone: 205, body: 0.65, noise: 0.7, tau: 0.045, hp: 1600, lp: 11000, drive: 1.3 }) },
  snareGated: { group: 'drums', level: 0.52, send: 0.3, takes: 2, make: snare({ tone: 178, body: 0.9, noise: 0.75, tau: 0.1, hp: 700, lp: 8500, drive: 1.8 }) },
  snareTight: { group: 'drums', level: 0.52, send: 0.14, takes: 2, make: snare({ tone: 220, body: 0.75, noise: 0.8, tau: 0.075, hp: 1300, lp: 10500, drive: 2 }) },
  brush: { group: 'drums', level: 0.39, send: 0.16, takes: 3, make: brush },
  clap: { group: 'drums', level: 0.52, send: 0.14, takes: 3, make: clap },
  snap: { group: 'drums', level: 0.442, send: 0.16, takes: 3, make: modal(0.2, () => [[1720, 0.5, 0.009], [2480, 0.3, 0.006]], { amp: 0.8, tau: 0.011, hp: 1200, lp: 6000 }) },
  rim: { group: 'drums', level: 0.468, pan: -0.2, send: 0.08, takes: 3, make: modal(0.12, () => [[830, 0.8, 0.009], [1690, 0.6, 0.007], [465, 0.4, 0.012]], { amp: 0.25, tau: 0.003, hp: 2000 }) },
  hat: { group: 'drums', level: 0.38, pan: 0.34, takes: 4, make: metal(0.021, 1.9, 7000, 14000) },
  hatSoft: { group: 'drums', level: 0.323, pan: 0.38, takes: 4, make: metal(0.017, 1.5, 6200, 10000) },
  hatOpen: { group: 'drums', level: 0.323, pan: 0.3, takes: 2, make: metal(0.085, 1.8, 6800, 13500) },
  shaker: { group: 'drums', level: 0.456, pan: -0.48, takes: 5, make: shaker },
  tick: { group: 'drums', level: 0.38, pan: 0.35, send: 0.12, takes: 3, make: modal(0.08, () => [[3150, 0.6, 0.006], [5200, 0.35, 0.004]], { amp: 0.2, tau: 0.002, hp: 4000 }) },
  wood: { group: 'drums', level: 0.52, pan: 0.38, send: 0.12, takes: 2, make: modal(0.22, (f) => [[f, 0.9, 0.022], [f * 1.47, 0.45, 0.014], [f * 2.6, 0.15, 0.006]], { amp: 0.15, tau: 0.002, hp: 1500 }) },
  conga: { group: 'drums', level: 0.52, pan: -0.38, send: 0.1, takes: 3, make: skin(232, 0.085, 0.2) },
  bongo: { group: 'drums', level: 0.442, pan: 0.4, send: 0.1, takes: 3, make: skin(388, 0.05, 0.25) },
  tom: { group: 'drums', level: 0.45, pan: 0.12, send: 0.16, takes: 2, make: skin(104, 0.16, 0.12) },
  wash: { group: 'drums', level: 0.247, send: 0.2, make: wash },
  lift: { group: 'drums', level: 0.156, send: 0.15, make: lift },
  dust: { group: 'drums', level: 0.34, takes: 4, make: dust },
  sub: { group: 'bass', level: 0.231, make: subBass },
  slide: { group: 'bass', level: 0.23, make: slideBass },
  log: { group: 'bass', level: 0.31, make: logBass },
  upright: { group: 'bass', level: 0.31, make: upright },
  round: { group: 'bass', level: 0.31, make: (n) => drive(saws(n, { detune: [0], from: 320 + 500 * n.vel, to: 150, sweep: 0.09, attack: 0.004, decay: 0.7, release: 0.05, sub: 0.55 }), 1.1) },
  sawBass: { group: 'bass', level: 0.248, make: (n) => saws(n, { detune: [-5, 5], from: 500 + 900 * n.vel, to: 220, sweep: 0.06, q: 1.4, attack: 0.002, decay: 0.45, release: 0.025, sub: 0.5 }) },
  rhodes: { group: 'music', level: 0.2, send: 0.14, make: (n) => sway(rhodes(n), 4.3, 0.3) },
  piano: { group: 'music', level: 0.25, send: 0.22, takes: 2, make: piano },
  organ: { group: 'music', level: 0.213, send: 0.12, make: (n) => sway(organ(n), 6.1, 0.45) },
  stab: { group: 'music', level: 0.25, send: 0.2, make: (n) => [saws(n, { detune: [-9, 6], from: 600 + 2600 * n.vel, to: 380, sweep: 0.07, q: 1.1, attack: 0.002, decay: 0.28, release: 0.09 }), saws(n, { detune: [-5, 10], from: 600 + 2600 * n.vel, to: 380, sweep: 0.07, q: 1.1, attack: 0.002, decay: 0.28, release: 0.09 })] },
  pulse: { group: 'music', level: 0.325, send: 0.14, make: (n) => saws(n, { detune: [-4, 4], from: 350 + 1300 * n.vel, to: 260, sweep: 0.045, q: 1.6, attack: 0.002, decay: 0.16, release: 0.06 }) },
  arp: { group: 'lead', level: 0.188, send: 0.18, make: (n) => saws(n, { detune: [0], square: true, from: 900 + 2600 * n.vel, to: 500, sweep: 0.06, q: 1.3, attack: 0.002, decay: 0.2, release: 0.05 }) },
  pad: { group: 'music', level: 0.123, send: 0.2, make: pad(1500) },
  padDark: { group: 'music', level: 0.15, send: 0.2, make: pad(700) },
  glass: { group: 'lead', level: 0.25, send: 0.26, make: glass },
  bell: { group: 'lead', level: 0.213, send: 0.24, make: bell },
  marimba: { group: 'lead', level: 0.336, send: 0.12, takes: 2, make: marimba },
  pluck: { group: 'lead', level: 0.42, send: 0.14, takes: 3, make: (n) => string(n, { bright: 0.55, t60: 1.6, pick: 0.21 }) },
} satisfies Record<string, Instrument>;
export type InstrumentId = keyof typeof INSTRUMENTS;
