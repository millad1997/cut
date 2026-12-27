import { kaiser } from './loudness.ts';

/** Zero crossings on each side of the interpolation kernel. */
const WING = 12;
const STEPS = 256;
/** Windowed sinc, one wing, `STEPS` entries per zero crossing. Linear lookup between entries is accurate to about -100 dB. */
const KERNEL = Float32Array.from({ length: WING * STEPS + 2 }, (_, i) => { const t = i / STEPS; return (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * kaiser(t / WING, 8); });

/** Extra source samples needed on both sides of the positions being read. */
export const reach = (rate: number): number => Math.ceil(WING * Math.max(1, Math.abs(rate))) + 2;

/**
 * Reads `n` samples at source positions `at`, `at + rate`, … into `out[from…]`. `x[0]` is source sample `base`.
 * Faster playback lowers the kernel's cutoff so nothing folds back into the audible range. A negative rate plays backwards.
 */
export function resample(x: Float32Array, base: number, at: number, rate: number, out: Float32Array, from: number, n: number): void {
  const r = Math.abs(rate), cut = r > 1 ? 1 / r : 1, wing = WING / cut, scale = cut * STEPS, last = x.length - 1;
  for (let i = 0; i < n; i++) {
    const p = at - base + i * rate;
    const lo = Math.max(0, Math.ceil(p - wing)), hi = Math.min(last, Math.floor(p + wing));
    let s = 0;
    for (let k = lo; k <= hi; k++) {
      const u = Math.abs(k - p) * scale, j = u | 0, h = KERNEL[j];
      s += x[k] * (h + (KERNEL[j + 1] - h) * (u - j));
    }
    out[from + i] = s * cut;
  }
}
