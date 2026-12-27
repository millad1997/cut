import { RATE } from './pcm.ts';

export type BiquadKind = 'lowpass' | 'highpass' | 'bandpass' | 'peak' | 'lowshelf' | 'highshelf' | 'notch';

/** Second-order filter (RBJ cookbook), one instance per channel. Coefficients can change between blocks without clicks. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;
  constructor(kind?: BiquadKind, freq = 1000, q = Math.SQRT1_2, gainDb = 0, rate = RATE) { if (kind) this.set(kind, freq, q, gainDb, rate); }

  static raw(b0: number, b1: number, b2: number, a1: number, a2: number): Biquad {
    const f = new Biquad(); f.b0 = b0; f.b1 = b1; f.b2 = b2; f.a1 = a1; f.a2 = a2; return f;
  }

  set(kind: BiquadKind, freq: number, q = Math.SQRT1_2, gainDb = 0, rate = RATE): this {
    const w = (2 * Math.PI * Math.min(Math.max(freq, 5), rate * 0.49)) / rate, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Math.max(q, 0.05)), A = Math.pow(10, gainDb / 40);
    let b0: number, b1: number, b2: number, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
    if (kind === 'lowpass') { b1 = 1 - c; b0 = b2 = b1 / 2; }
    else if (kind === 'highpass') { b1 = -(1 + c); b0 = b2 = -b1 / 2; }
    else if (kind === 'bandpass') { b0 = al; b1 = 0; b2 = -al; }
    else if (kind === 'notch') { b0 = b2 = 1; b1 = a1; }
    else if (kind === 'peak') { b0 = 1 + al * A; b1 = a1; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
    else {
      const k = 2 * Math.sqrt(A) * al, d = kind === 'lowshelf' ? 1 : -1;
      b0 = A * (A + 1 - d * (A - 1) * c + k); b1 = d * 2 * A * (A - 1 - d * (A + 1) * c); b2 = A * (A + 1 - d * (A - 1) * c - k);
      a0 = A + 1 + d * (A - 1) * c + k; a1 = -d * 2 * (A - 1 + d * (A + 1) * c); a2 = A + 1 + d * (A - 1) * c - k;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }

  tick(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  /** Filters `x` into `out` (which may be the same array). */
  run(x: Float32Array, out: Float32Array = x, from = 0, to = x.length): void {
    const { b0, b1, b2, a1, a2 } = this;
    let z1 = this.z1, z2 = this.z2;
    for (let i = from; i < to; i++) {
      const s = x[i], y = b0 * s + z1;
      z1 = b1 * s - a1 * y + z2;
      z2 = b2 * s - a2 * y;
      out[i] = y;
    }
    // Decaying state would otherwise drift into very slow denormal arithmetic during silence.
    this.z1 = Math.abs(z1) < 1e-20 ? 0 : z1; this.z2 = Math.abs(z2) < 1e-20 ? 0 : z2;
  }
}

/** Integer-sample delay that keeps state across blocks. */
export class DelayLine {
  private buf: Float32Array; private at = 0;
  constructor(samples: number) { this.buf = new Float32Array(samples); }
  run(x: Float32Array, n = x.length): void {
    const b = this.buf, len = b.length;
    if (!len) return;
    let p = this.at;
    for (let i = 0; i < n; i++) { const y = b[p]; b[p] = x[i]; x[i] = y; if (++p === len) p = 0; }
    this.at = p;
  }
}
