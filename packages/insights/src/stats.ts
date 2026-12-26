import { rng } from '@cut/core';

export function quantile(a: number[], q: number): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo);
}
export const median = (a: number[]): number => quantile(a, 0.5);

/** Middle value when some observations count for more than others. */
export function weightedMedian(a: number[], w: number[]): number {
  const s = a.map((x, i) => [x, w[i]]).sort((x, y) => x[0] - y[0]), half = w.reduce((n, x) => n + x, 0) / 2;
  let sum = 0;
  for (const [x, k] of s) { sum += k; if (sum >= half) return x; }
  return NaN;
}

/** One simulated count out of `n` when each has chance `p`. Large counts use the normal approximation. `p` above 1 means people can do it more than once. */
function drawCount(n: number, p: number, rand: () => number): number {
  const mean = n * p, spread = p < 1 ? mean * (1 - p) : mean;
  if (spread > 25) return Math.max(0, mean + Math.sqrt(spread) * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand()));
  if (n <= 1000 && p < 1) { let k = 0; for (let i = 0; i < n; i++) if (rand() < p) k++; return k; }
  const stop = Math.exp(-mean);
  let k = 0, x = rand();
  while (x > stop && k < 1000) { k++; x *= rand(); }
  return k;
}

export interface Rate { num: number; den: number }
/** Half an event is added to each side so that "none out of 300" still has honest uncertainty. */
const chance = (r: Rate) => (r.num + 0.5) / (r.den + 1);

/**
 * 95% interval for (typical rate of `a`) minus (typical rate of `b`), where typical is the median post.
 * Both sources of luck are simulated: which posts happened to be in the group, and which viewers happened to act.
 */
export function bootstrapRateDifference(a: Rate[], b: Rate[], o: { seed?: number; rounds?: number } = {}): [number, number] {
  const rand = rng(o.seed ?? 1), rounds = o.rounds ?? 2000, out: number[] = [];
  const typical = (g: Rate[]) => median(g.map(() => { const r = g[Math.min(g.length - 1, Math.floor(rand() * g.length))]; return drawCount(r.den, chance(r), rand) / r.den; }));
  for (let i = 0; i < rounds; i++) out.push(typical(a) - typical(b));
  return [quantile(out, 0.025), quantile(out, 0.975)];
}

/** Smallest gap, in percentage points, that `n` viewers per version could reliably show (80% power, 5% false alarms). */
export const detectable = (pct: number, n: number): number => { const p = Math.min(0.98, Math.max(0.02, pct / 100)); return 280 * Math.sqrt((2 * p * (1 - p)) / n); };
/** Viewers per version needed to show a gap of `points`. */
export const viewersFor = (pct: number, points: number): number => { const p = Math.min(0.98, Math.max(0.02, pct / 100)); return Math.ceil((2 * p * (1 - p) * 280 ** 2) / points ** 2); };
