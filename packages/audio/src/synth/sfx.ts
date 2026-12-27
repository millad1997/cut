/** One-shot sound effects. Each builder returns mono or stereo at a natural length; index.ts sets the level, length and fades. */
import { Biquad } from '../filters.ts';
import { Reverb } from '../fx.ts';
import { clamp, RATE, Rng, stereo } from '../pcm.ts';
import { burst, midiHz, modes, seal, type Mode, type Sample } from './voices.ts';

const TAU = Math.PI * 2;
const alloc = (sec: number): Float32Array => new Float32Array(Math.max(1, Math.round(sec * RATE)));

export interface Shape {
  rng: Rng;
  /** Length of the clip. Sweeps fill it; struck sounds ring naturally and may end sooner. */
  seconds: number;
  /** Frequency multiplier. */
  pitch: number;
  /** 0 dark – 1 bright. */
  bright: number;
  /** Decay multiplier. */
  decay: number;
  /** Where a whoosh or shimmer is loudest, 0..1. */
  peak: number;
  /** Direction of travel for a whoosh: -1 right to left, 1 left to right. */
  travel: number;
}

function space(x: Sample, decay: number, mix: number, extra: number, size = 1): Sample {
  const [a, b] = x instanceof Float32Array ? [x, x] : x, n = a.length + Math.round(extra * RATE), l = new Float32Array(n), r = new Float32Array(n);
  l.set(a); r.set(b);
  new Reverb({ mix, decay, size, damp: 0.45, preDelayMs: 6 }).process(l, r, n);
  return [seal(l, 60), seal(r, 60)];
}

/** A fingertip on glass: a soft thud, a very short breath of contact noise and two small glassy resonances. */
export function tap(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(0.13 * Math.max(1, d)), v = s.pitch * (1 + rng.bi() * 0.045), glass = 0.32 + 0.4 * s.bright;
  modes(out, [[178 * v, 0.62, 0.0125 * d], [292 * v, 0.3, 0.008 * d], [1080 * v * (1 + rng.bi() * 0.02), glass * 0.5, 0.0085 * d], [1730 * v, glass * 0.24, 0.0055 * d], [2950 * v, glass * 0.08, 0.003 * d]], 0.7);
  burst(out, rng, { amp: 0.34 + 0.3 * s.bright, tau: 0.0032 * d, hp: 900, lp: 2600 + 4200 * s.bright, attackMs: 0.5 });
  return seal(out, 12);
}

/** Mouse button: a crisp press and a lighter release. */
export function click(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(0.17), v = s.pitch * (1 + rng.bi() * 0.03), gap = Math.round(rng.range(0.066, 0.088) * RATE);
  const press = (from: number, amp: number, up: number) => {
    modes(out, [[410 * v * up, 0.3 * amp, 0.006 * d], [2240 * v * up, 0.36 * amp, 0.0028 * d], [3890 * v * up, (0.12 + 0.24 * s.bright) * amp, 0.0019 * d]], 0.12, from);
    burst(out, rng, { amp: 0.5 * amp, tau: 0.0014 * d, hp: 1500, lp: 5000 + 6000 * s.bright, attackMs: 0.1, from });
  };
  press(0, 1, 1); press(gap, 0.42, 1.13);
  return seal(out, 10);
}

/** Keyboard key: the cap landing, then a quiet return. Seeds sound like different keys. */
export function key(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(0.2), v = s.pitch * rng.range(0.86, 1.16), gap = Math.round(rng.range(0.062, 0.095) * RATE);
  const list = (a: number, up: number): Mode[] => [[158 * v * up, 0.55 * a, 0.015 * d], [335 * v * up, 0.42 * a, 0.01 * d], [905 * v * up, 0.3 * a, 0.006 * d], [2350 * v * up, 0.12 * a, 0.0028 * d]];
  modes(out, list(1, 1), 0.35); modes(out, list(0.24, 1.35), 0.25, gap);
  burst(out, rng, { amp: 0.42, tau: 0.0042 * d, hp: 700, lp: 3200 + 4200 * s.bright });
  burst(out, rng, { amp: 0.15, tau: 0.0026 * d, hp: 1400, lp: 6500, from: gap });
  return seal(out, 12);
}

/** The smallest mark: one step of a counter or slider. */
export function tick(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(0.06), v = s.pitch * (1 + rng.bi() * 0.03);
  modes(out, [[1420 * v, 0.55, 0.0042 * d], [2630 * v, 0.4, 0.0028 * d], [4300 * v, 0.1 + 0.2 * s.bright, 0.0016 * d]], 0.2);
  burst(out, rng, { amp: 0.16, tau: 0.001, hp: 2500, lp: 9000 });
  return seal(out, 8);
}

/** A small bubble: a sine that jumps upward and is gone. */
export function pop(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(0.16 * Math.max(1, d)), base = 330 * s.pitch * (1 + rng.bi() * 0.06);
  for (let i = 0, ph = 0; i < out.length; i++) {
    const t = i / RATE, f = base * (1 + 1.35 * (1 - Math.exp(-t / 0.016)));
    ph += (TAU * f) / RATE;
    out[i] = (Math.sin(ph) + 0.16 * s.bright * Math.sin(2 * ph)) * Math.min(1, t / 0.0025) * Math.exp(-t / (0.024 * d));
  }
  burst(out, rng, { amp: 0.09, tau: 0.002, hp: 900, lp: 5000 });
  return seal(out, 12);
}

/** Air moving past: two noise bands that open and close around the peak while crossing the stereo field. */
export function whoosh(s: Shape): Sample {
  const n = Math.max(1, Math.round(s.seconds * RATE)), out = stereo(n).channels as [Float32Array, Float32Array], peak = clamp(s.peak, 0.1, 0.9);
  const top = (700 + 2200 * s.bright) * s.pitch, wobble = s.rng.next() * 9;
  // Each ear hears its own noise plus a shared core, so the pass is wide but survives mono.
  const own = [new Rng(s.rng.next() * 1e9), new Rng(s.rng.next() * 1e9)], core = new Rng(s.rng.next() * 1e9), body = [0, 1].map(() => new Biquad('bandpass'));
  const air = [0, 1].map(() => new Biquad('bandpass')), low = [0, 1].map(() => new Biquad('highpass', 110)), scale = Math.min(1, Math.max(0.35, s.seconds / 0.45));
  for (let i = 0; i < n; i++) {
    const u = i / n, x = u < peak ? u / peak : (1 - u) / (1 - peak), e = u < peak ? Math.pow(x, 2.4) : Math.pow(x, 1.7);
    if (i % 32 === 0) {
      const fc = 210 + top * Math.pow(x, 1.8) * (1 + 0.05 * Math.sin(wobble + u * 21));
      for (let c = 0; c < 2; c++) { body[c].set('bandpass', fc, 1.1); air[c].set('bandpass', Math.min(9000, fc * 2.4), 0.8); }
    }
    const shared = core.bi(), p = s.travel * (u - peak) * 1.5, pan = clamp(p, -0.85, 0.85);
    for (let c = 0; c < 2; c++) {
      const w = shared * 0.65 + own[c].bi() * 0.75, y = low[c].tick(body[c].tick(w) * 1.5 + air[c].tick(w) * (0.08 + 0.36 * s.bright) * x);
      out[c][i] = y * e * scale * Math.sqrt(1 + (c ? pan : -pan));
    }
  }
  return out;
}

/** Tension that climbs to the clip's end and stops there, so the cut itself is the release. */
export function riser(s: Shape): Sample {
  const n = Math.max(1, Math.round(s.seconds * RATE)), out = stereo(n).channels as [Float32Array, Float32Array], root = 146.83 * s.pitch;
  const filt = [0, 1].map(() => new Biquad('bandpass')), low = [0, 1].map(() => new Biquad('highpass', 160));
  const noise = [new Rng(s.rng.next() * 1e9), new Rng(s.rng.next() * 1e9)];
  const parts = [1, 1.5, 2, 3, 4].map((r, k) => ({ r, a: 0.34 / (1 + k * 0.7), pl: s.rng.next() * TAU, pr: s.rng.next() * TAU, d: 1 + s.rng.bi() * 0.004 }));
  let beat = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n, e = 0.05 * Math.min(1, u * 12) + 0.95 * Math.pow(u, 2.3), glide = Math.pow(2, u * u);
    if (i % 32 === 0) for (const f of filt) f.set('bandpass', (450 + (5200 + 3500 * s.bright) * u * u) * s.pitch, 0.9);
    beat += (5 + 13 * u * u) / RATE;
    const trem = 1 - 0.32 * u * (0.5 + 0.5 * Math.cos(TAU * beat));
    let tl = 0, tr = 0;
    for (const p of parts) { const w = (TAU * root * p.r * glide) / RATE; p.pl += w; p.pr += w * p.d; const a = p.a * (p.r > 1 ? u : 1); tl += Math.sin(p.pl) * a; tr += Math.sin(p.pr) * a; }
    out[0][i] = low[0].tick(filt[0].tick(noise[0].bi()) * 0.95 + tl * 0.55) * e * trem; out[1][i] = low[1].tick(filt[1].tick(noise[1].bi()) * 0.95 + tr * 0.55) * e * trem;
  }
  return out;
}

/** A weighty hit: sub, chest thump, a short crack and a dark room behind it. */
export function impact(s: Shape): Sample {
  const { rng, decay: d } = s, out = alloc(Math.min(3, 1.7 * d));
  for (let i = 0, a = 0, b = 0; i < out.length; i++) {
    const t = i / RATE;
    a += (TAU * s.pitch * (43 + 62 * Math.exp(-t / 0.045))) / RATE; b += (TAU * s.pitch * (88 + 150 * Math.exp(-t / 0.02))) / RATE;
    out[i] = (Math.sin(a) * Math.exp(-t / (0.36 * d)) + 0.55 * Math.sin(b) * Math.exp(-t / 0.075)) * Math.min(1, t / 0.0012);
  }
  burst(out, rng, { amp: 0.55, tau: 0.035, hp: 220, lp: 900 + 1500 * s.bright });
  burst(out, rng, { amp: 0.1 + 0.25 * s.bright, tau: 0.006, hp: 1800, lp: 8000 });
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 1.5);
  return space(seal(out, 350), 1.5 * d, 0.24, 0.9, 1.5);
}

const chime = (out: Float32Array, hz: number, amp: number, from: number, bright: number, d: number): void => { modes(out, [[hz, amp, 0.17 * d], [hz * 2.002, amp * 0.24, 0.1 * d], [hz * 3.01, amp * (0.05 + 0.12 * bright), 0.05 * d], [hz * 4.07, amp * 0.05 * bright, 0.03 * d]], 2.2, from); };

/** Two rising notes, a fifth apart, over a quiet third: settled rather than triumphant. */
export function success(s: Shape): Sample {
  const out = alloc(0.95 * Math.max(0.6, s.decay)), root = midiHz(74) * s.pitch, gap = Math.round(s.rng.range(0.088, 0.1) * RATE);
  chime(out, root, 0.62, 0, s.bright, s.decay); chime(out, root * 1.4983, 0.8, gap, s.bright, s.decay * 1.25); chime(out, root * 1.2599, 0.2, gap, s.bright, s.decay);
  burst(out, s.rng, { amp: 0.05, tau: 0.004, hp: 1200, lp: 5000 });
  return space(seal(out, 40), 0.9, 0.16, 0.4);
}
/** Two low, muffled notes stepping down. Clear, but never a buzzer. */
export function error(s: Shape): Sample {
  const out = alloc(0.55 * Math.max(0.6, s.decay)), f = midiHz(57) * s.pitch, gap = Math.round(s.rng.range(0.118, 0.13) * RATE), d = s.decay;
  const note = (hz: number, amp: number, from: number) => { modes(out, [[hz, amp, 0.065 * d], [hz * 2, amp * 0.42, 0.045 * d], [hz * 3, amp * (0.1 + 0.2 * s.bright), 0.028 * d], [hz * 5.02, amp * 0.07, 0.012 * d]], 1.6, from); burst(out, s.rng, { amp: 0.1 * amp, tau: 0.006, hp: 300, lp: 1800, from }); };
  note(f, 0.9, 0); note(f * 0.8409, 1, gap);
  return space(seal(out, 25), 0.5, 0.1, 0.25, 0.6);
}

/** The floor falling away: a sine sliding to the bottom, with enough harmonics to be noticed on a phone. */
export function subDrop(s: Shape): Sample {
  const len = clamp(s.seconds, 0.3, 4), out = alloc(len);
  for (let i = 0, ph = 0; i < out.length; i++) {
    const t = i / RATE, u = t / len, f = s.pitch * (31 + 104 * Math.pow(1 - Math.min(1, u * 1.15), 2.6));
    ph += (TAU * f) / RATE;
    const x = Math.sin(ph) * Math.min(1, t / 0.006) * Math.pow(1 - u, 1.4);
    out[i] = Math.tanh(x * 2.1) * 0.8 + 0.12 * Math.sin(2 * ph) * Math.pow(1 - u, 3);
  }
  return seal(out, 40);
}

/** A scatter of small bells from a pentatonic scale, thickest around the peak. */
export function shimmer(s: Shape): Sample {
  const n = Math.max(1, Math.round(s.seconds * RATE)), out = stereo(n).channels as [Float32Array, Float32Array], scale = [0, 2, 4, 7, 9];
  const count = Math.round(clamp(s.seconds * 26, 10, 160)), ring = Math.min(0.55, s.seconds * 0.3);
  for (let k = 0; k < count; k++) {
    // Two draws averaged around the peak cluster the notes there without hard edges.
    const u = Math.min(0.94, Math.abs(s.peak + (s.rng.bi() + s.rng.bi()) * 0.36)), from = Math.floor(u * n);
    const midi = 91 + scale[Math.floor(s.rng.next() * 5)] + 12 * Math.floor(s.rng.next() * (1.4 + s.bright)), hz = midiHz(midi) * s.pitch;
    const amp = (0.1 + 0.2 * s.rng.next()) * (1 - 0.7 * Math.abs(u - s.peak)), p = s.rng.bi() * 0.9, tau = ring * s.rng.range(0.25, 0.6) * s.decay;
    const list = (g: number): Mode[] => [[hz, amp * g, tau], [hz * 2.76, amp * g * 0.18, tau * 0.35]];
    modes(out[0], list(Math.sqrt((1 - p) / 2)), 2.5, from); modes(out[1], list(Math.sqrt((1 + p) / 2)), 2.5, from);
  }
  const wet = space(out, 1.6, 0.4, 0, 1.3) as [Float32Array, Float32Array], tail = Math.round(Math.min(0.5, s.seconds * 0.35) * RATE);
  for (const c of wet) for (let i = 0; i < tail; i++) c[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / tail);
  return wet;
}

/** Quiet air for gaps in an edit. Any part can be read without computing what came before, so it can run for an hour. */
export class RoomTone {
  private seed: number; private f: Biquad[] = []; private cursor = NaN; private bright: number;
  constructor(seed: number, bright: number) { this.seed = seed; this.bright = bright; }
  private noise(channel: number, i: number): number {
    let h = Math.imul(i ^ (this.seed * 2654435761), 0x85ebca6b) ^ Math.imul(channel + 1, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
  }
  read(from: number, n: number, l: Float32Array, r: Float32Array): void {
    if (from !== this.cursor) {
      this.f = [0, 1].flatMap(() => [new Biquad('lowpass', 260 + 500 * this.bright, 0.4), new Biquad('highpass', 45, 0.6), new Biquad('peak', 118, 1.2, 4)]);
      const warm = new Float32Array(RATE / 4), other = new Float32Array(RATE / 4);
      this.fill(from - warm.length, warm.length, warm, other);
    }
    this.fill(from, n, l, r); this.cursor = from + n;
  }
  private fill(from: number, n: number, l: Float32Array, r: Float32Array): void {
    [l, r].forEach((x, c) => {
      const [a, b, p] = this.f.slice(c * 3, c * 3 + 3);
      // Mostly independent sides: a real room is wide even when nothing happens in it.
      for (let i = 0; i < n; i++) x[i] = (this.noise(c, from + i) * 0.85 + this.noise(2, from + i) * 0.4) * 0.0062;
      a.run(x, x, 0, n); b.run(x, x, 0, n); p.run(x, x, 0, n);
      for (let i = 0; i < n; i++) x[i] += this.noise(c, from + i + 7) * 0.00007;
    });
  }
}
