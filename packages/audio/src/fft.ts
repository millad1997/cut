/** In-place radix-2 complex FFT for one fixed power-of-two size. */
export class Fft {
  readonly size: number;
  private cos: Float64Array; private sin: Float64Array; private rev: Uint32Array;
  constructor(size: number) {
    if (size < 2 || size & (size - 1)) throw new Error('FFT size must be a power of two.');
    this.size = size;
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
    const bits = Math.log2(size);
    this.rev = Uint32Array.from({ length: size }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); return r; });
  }
  /** The inverse is unscaled: divide by `size`. */
  run(re: Float64Array, im: Float64Array, inverse = false): void {
    const { size: n, cos, sin, rev } = this, dir = inverse ? 1 : -1;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let half = 1; half < n; half <<= 1) {
      const step = n / (half << 1);
      for (let i = 0; i < n; i += half << 1) for (let k = 0, t = 0; k < half; k++, t += step) {
        const c = cos[t], s = dir * sin[t], a = i + k, b = a + half;
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}
export const hann = (n: number): Float64Array => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
