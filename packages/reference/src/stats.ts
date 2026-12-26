/** Small, exact statistics with honest ranges. No Node imports. */
import type { Certainty, Share, Spread } from './types.ts';

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const round = (x: number, places = 4): number => { const k = 10 ** places; return Math.round(x * k) / k; };
export const mean = (v: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; return v.length ? s / v.length : 0; };
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Linear between neighbours; the input must be sorted. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  if (!sorted.length) return 0;
  const p = clamp(q, 0, 1) * (sorted.length - 1), i = Math.floor(p), a = sorted[i], b = sorted[Math.min(sorted.length - 1, i + 1)];
  return a + (b - a) * (p - i);
}
export const median = (v: number[]): number => quantile([...v].sort((a, b) => a - b), 0.5);

/** Ranks between which the true median lies with 90% confidence, whatever the distribution. */
function medianRanks(n: number): [number, number] {
  if (n < 5) return [0, n - 1]; // too few to narrow it down: the range is everything seen
  let p = 0.5 ** n, c = 0, k = 0;
  for (; k < n / 2; k++) { if (c + p > 0.05) break; c += p; p = (p * (n - k)) / (k + 1); }
  k = Math.max(0, k - 1);
  return [k, n - 1 - k];
}
const KEEP = 120;
/** Summarises values. Long lists are thinned evenly, so what is kept has the same shape. */
export function spread(input: number[], places = 4): Spread {
  const v = input.filter(Number.isFinite).sort((a, b) => a - b), n = v.length, r = (x: number) => round(x, places);
  if (!n) return { n: 0, values: [], p10: 0, p25: 0, median: 0, p75: 0, p90: 0, lo: 0, hi: 0 };
  const [i, j] = medianRanks(n), kept = n <= KEEP ? v : Array.from({ length: KEEP }, (_, k) => quantile(v, k / (KEEP - 1)));
  return { n, values: kept.map(r), p10: r(quantile(v, 0.1)), p25: r(quantile(v, 0.25)), median: r(quantile(v, 0.5)), p75: r(quantile(v, 0.75)), p90: r(quantile(v, 0.9)), lo: r(v[i]), hi: r(v[j]) };
}
/** Wilson range for a proportion: sensible for small samples and for 0 or n hits. */
export function share(hits: number, n: number): Share {
  if (!n) return { value: 0, lo: 0, hi: 1, n: 0 };
  const z = 1.645, p = hits / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { value: round(p), lo: round(Math.max(0, (c - w) / d)), hi: round(Math.min(1, (c + w) / d)), n };
}
/** Several references count equally, however long each one is. */
export function pool(list: Spread[]): Spread {
  const use = list.filter((s) => s.n);
  if (use.length <= 1) return use[0] ?? spread([]);
  const most = Math.min(KEEP / use.length, Math.max(...use.map((s) => s.values.length)));
  const all = use.flatMap((s) => Array.from({ length: Math.ceil(most) }, (_, k) => quantile(s.values, most <= 1 ? 0.5 : k / (Math.ceil(most) - 1))));
  const out = spread(all);
  // Repeating values to weigh them equally must not make the result look more certain than its parts.
  return { ...out, n: use.reduce((n, s) => n + s.n, 0), lo: Math.min(...use.map((s) => s.lo)), hi: Math.max(...use.map((s) => s.hi)) };
}
export const certaintyFor = (n: number, good: number, fair: number): Certainty => (n >= good ? 'good' : n >= fair ? 'fair' : n > 0 ? 'low' : 'none');
const ORDER: Certainty[] = ['none', 'low', 'fair', 'good'];
export const least = (...c: Certainty[]): Certainty => c.reduce((a, b) => (ORDER.indexOf(b) < ORDER.indexOf(a) ? b : a));
export const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('')}`;
export function rgbOf(h: string): [number, number, number] { const n = parseInt(h.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
export const lumaOf = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
