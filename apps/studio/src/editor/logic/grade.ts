/** Arithmetic behind the colour controls. The renderer's grade multiplies light per channel; this inverts that step. */
const linear = (v: number): number => (Math.max(0, Math.min(255, v)) / 255) ** 2.2;
const clamp = (v: number): number => Math.max(-1, Math.min(1, v));

/**
 * Temperature and tint that turn a pixel grey. `now` is the balance the pixel was already drawn with, so picking twice
 * does not correct twice. Null when the pixel is too dark, too bright or too colourful to be something neutral.
 */
export function neutralBalance(rgb: [number, number, number], now: { temperature: number; tint: number }): { temperature: number; tint: number } | null {
  if (Math.max(...rgb) > 252 || Math.min(...rgb) < 6) return null;
  const { temperature: t, tint: m } = now, r = linear(rgb[0]) / (1 + t * 0.22 + m * 0.05), g = linear(rgb[1]) / (1 + t * 0.02 - m * 0.14), b = linear(rgb[2]) / (1 - t * 0.26 + m * 0.05);
  // Red and blue must each come out as bright as green: two equations, two unknowns.
  const a1 = 0.22 * r - 0.02 * g, b1 = 0.05 * r + 0.14 * g, c1 = g - r, a2 = -0.26 * b - 0.02 * g, b2 = 0.05 * b + 0.14 * g, c2 = g - b, det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-9) return null;
  const temperature = (c1 * b2 - c2 * b1) / det, tint = (a1 * c2 - a2 * c1) / det;
  return Math.abs(temperature) > 1.8 || Math.abs(tint) > 1.8 ? null : { temperature: Math.round(clamp(temperature) * 100) / 100, tint: Math.round(clamp(tint) * 100) / 100 };
}

export type ScopeKind = 'parade' | 'waveform' | 'vector' | 'histogram';
export interface Histogram { r: Float32Array; g: Float32Array; b: Float32Array; luma: Float32Array; /** Share of pixels with no detail left, 0..1. */ dark: number; bright: number }
export function histogramOf(d: Uint8ClampedArray, bins = 128): Histogram {
  const h = { r: new Float32Array(bins), g: new Float32Array(bins), b: new Float32Array(bins), luma: new Float32Array(bins) }, k = bins / 256, n = d.length / 4;
  let dark = 0, bright = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    h.r[(r * k) | 0]++; h.g[(g * k) | 0]++; h.b[(b * k) | 0]++; h.luma[(y * k) | 0]++;
    if (y <= 2) dark++; else if (Math.min(r, g, b) >= 253) bright++;
  }
  return { ...h, dark: n ? dark / n : 0, bright: n ? bright / n : 0 };
}
