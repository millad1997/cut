/** Onsets, tempo and waveform peaks. */
import { Fft, hann } from './fft.ts';
import type { Pcm } from './pcm.ts';
import { clamp, frameCount } from './pcm.ts';

/** Lowest and highest sample in each of `perSecond` slices per second, across all channels. */
export function peaks(pcm: Pcm, perSecond: number): { min: number[]; max: number[] } {
  const n = frameCount(pcm), size = pcm.sampleRate / perSecond, count = Math.ceil(n / size), min: number[] = new Array(count), max: number[] = new Array(count);
  for (let k = 0; k < count; k++) {
    let lo = Infinity, hi = -Infinity;
    for (const x of pcm.channels) for (let i = Math.floor(k * size), end = Math.min(n, Math.max(i + 1, Math.floor((k + 1) * size))); i < end; i++) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
    min[k] = Number.isFinite(lo) ? lo : 0; max[k] = Number.isFinite(hi) ? hi : 0;
  }
  return { min, max };
}

const FRAME = 1024, BANDS = 24;
/** Compression of band levels: enough to notice quiet sounds, little enough that a kick still outweighs a shaker. */
const GAMMA = 60 / (FRAME / 4);

/** How much new energy appears in each moment: log-compressed spectral flux over 24 bands. `step` is seconds per value. */
function novelty(pcm: Pcm): { flux: Float32Array; low: Float32Array; accent: Float32Array; step: number } {
  const n = frameCount(pcm), rate = pcm.sampleRate, hop = Math.round(rate / 200), frames = Math.max(0, Math.floor(n / hop)), flux = new Float32Array(frames);
  const low = new Float32Array(frames), accent = new Float32Array(frames), fft = new Fft(FRAME), win = hann(FRAME), re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.round(((60 * Math.pow(Math.min(14000, rate * 0.45) / 60, b / BANDS)) / rate) * FRAME));
  let before = new Float64Array(BANDS), older = new Float64Array(BANDS), loudBefore = 0, loudOlder = 0;
  // Two frames share one transform: frame f in the real part, f + 1 in the imaginary part.
  for (let f = 0; f < frames; f += 2) {
    for (let i = 0; i < FRAME; i++) {
      let a = 0, b = 0;
      const p = f * hop + i - FRAME / 2, q = p + hop;
      for (const x of pcm.channels) { if (p >= 0 && p < n) a += x[p]; if (q >= 0 && q < n) b += x[q]; }
      re[i] = a * win[i]; im[i] = b * win[i];
    }
    fft.run(re, im);
    for (let half = 0; half < 2 && f + half < frames; half++) {
      const bands = new Float64Array(BANDS);
      let loud = 0;
      for (let b = 0; b < BANDS; b++) {
        const from = Math.max(1, edges[b]), to = Math.max(from + 1, edges[b + 1]);
        let e = 0;
        for (let k = from; k < to; k++) { const j = FRAME - k, xr = half ? (im[k] + im[j]) / 2 : (re[k] + re[j]) / 2, xi = half ? (re[j] - re[k]) / 2 : (im[k] - im[j]) / 2; e += xr * xr + xi * xi; }
        loud += Math.sqrt(Math.sqrt(e));
        bands[b] = Math.log1p(GAMMA * Math.sqrt(e / (to - from)));
        // Comparing with the louder of the two earlier frames ignores vibrato and slow swells.
        const rise = Math.max(0, bands[b] - Math.max(before[b], older[b]));
        flux[f + half] += rise; if (b < 6) low[f + half] += rise;
      }
      accent[f + half] = Math.max(0, loud - Math.max(loudBefore, loudOlder));
      loudOlder = loudBefore; loudBefore = loud; older = before; before = bands;
    }
  }
  return { flux, low, accent, step: hop / rate };
}

/** Subtracts the local average and scales by overall spread, so quiet and dense passages compare fairly. */
function whiten(x: Float32Array, reach: number): Float32Array {
  const n = x.length, sums = new Float64Array(n + 1), out = new Float32Array(n);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + x[i];
  let sq = 0;
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - reach), b = Math.min(n, i + reach + 1); out[i] = Math.max(0, x[i] - (sums[b] - sums[a]) / (b - a)); sq += out[i] ** 2; }
  const rms = Math.sqrt(sq / Math.max(1, n));
  if (rms > 1e-9) for (let i = 0; i < n; i++) out[i] /= rms;
  return out;
}

/** Times (seconds) at which a new sound clearly starts. */
export function detectOnsets(pcm: Pcm): number[] {
  const { flux, step } = novelty(pcm), n = flux.length, out: number[] = [];
  if (!n) return out;
  const near = Math.round(0.03 / step), wide = Math.round(0.3 / step), gap = 0.05, sums = new Float64Array(n + 1);
  let top = 0;
  for (let i = 0; i < n; i++) { sums[i + 1] = sums[i] + flux[i]; if (flux[i] > top) top = flux[i]; }
  for (let i = 0; i < n; i++) {
    const v = flux[i], a = Math.max(0, i - wide), b = Math.min(n, i + wide + 1);
    // Steady noise flickers up to about three times its average; a new sound stands out from it.
    if (v < Math.max(0.6, top * 0.05) || v < (3.4 * (sums[b] - sums[a])) / (b - a)) continue;
    let best = true;
    for (let j = Math.max(0, i - near); j <= Math.min(n - 1, i + near); j++) if (flux[j] > v || (flux[j] === v && j < i)) best = false;
    if (!best) continue;
    const t = refine(pcm, i * step);
    if (!out.length || t - out[out.length - 1] >= gap) out.push(t);
  }
  return out;
}

/** The analysis frame says roughly where a sound starts; the first steep rise in level nearby says exactly where. */
function refine(pcm: Pcm, t: number): number {
  const rate = pcm.sampleRate, cell = Math.max(1, Math.round(rate / 1000)), a = Math.max(0, Math.round((t - 0.014) * rate)), cells = 28, env = new Float64Array(cells), n = frameCount(pcm);
  for (let k = 0; k < cells; k++) for (const x of pcm.channels) for (let i = a + k * cell, e = Math.min(n, i + cell); i < e; i++) env[k] = Math.max(env[k], Math.abs(x[i]));
  let floor = Infinity, top = 0;
  for (const v of env) { if (v > top) top = v; }
  for (let k = 0; k < cells; k++) { floor = Math.min(floor, env[k]); if (env[k] > floor + (top - floor) * 0.3) return (a + k * cell) / rate; }
  return t;
}

export interface Beats {
  /** 0 when no steady pulse was found. */
  bpm: number;
  /** 0..1. Below about 0.3 the pulse is a guess. */
  confidence: number;
  /** Seconds. */
  beats: number[];
}

/** Tempo and beat positions, assuming one steady tempo throughout. */
export function detectBeats(pcm: Pcm): Beats {
  const { flux, low, accent, step } = novelty(pcm), n = flux.length, none: Beats = { bpm: 0, confidence: 0, beats: [] };
  if (n * step < 2) return none;
  const mixd = new Float32Array(n);
  for (let i = 0; i < n; i++) mixd[i] = flux[i] + low[i] * 1.5;
  const x = whiten(mixd, Math.round(0.4 / step));
  let energy = 0;
  for (const v of x) energy += v * v;
  if (energy < 1e-6) return none;

  // Self-similarity at every delay up to eight slow beats, on a slightly blurred curve so a few milliseconds of feel do not matter.
  const lagOf = (bpm: number) => 60 / bpm / step, most = Math.min(Math.floor(n * 0.6), Math.ceil(lagOf(50) * 8) + 1);
  const soft3 = x.map((v, i) => v * 0.5 + ((x[i - 1] ?? 0) + (x[i + 1] ?? 0)) * 0.25), self = new Float64Array(most + 1);
  for (let k = 0; k <= most; k++) { let s = 0; for (let i = 0; i < n - k; i++) s += soft3[i] * soft3[i + k]; self[k] = s / (n - k); }
  const corr = (lag: number): number => { const k = Math.floor(lag); return k >= most ? 0 : (self[k] + (self[k + 1] - self[k]) * (lag - k)) / self[0]; };
  // A true beat also repeats at two, three and four beats and divides into halves and quarters. Four beats count most, since music
  // repeats by the bar; eight only add to that, or half-bar pulses would win. The mild preference for 70–170 settles half/double time.
  const score = (bpm: number): number => {
    const l = lagOf(bpm), bar = corr(4 * l), pulse = corr(l) + 0.8 * corr(2 * l) + 0.4 * corr(3 * l) + 1.1 * bar + 0.5 * Math.sqrt(Math.max(0, bar * corr(8 * l)));
    return (pulse + 0.8 * corr(l / 2) + 0.25 * corr(l / 4)) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.75) ** 2);
  };
  let bpm = 0, top = 0;
  for (let b = 50; b <= 200; b *= 1.002) { const s = score(b); if (s > top) { top = s; bpm = b; } }
  if (!bpm) return none;

  // Slide a steady grid over the whole recording; tempo and phase are refined together until the grid sits on the sound.
  const at = (p: number): number => { const i = Math.floor(p); return i < 0 || i + 1 >= n ? 0 : x[i] + (x[i + 1] - x[i]) * (p - i); };
  const soft = (p: number): number => at(p) + 0.6 * (at(p - 1) + at(p + 1)) + 0.25 * (at(p - 2) + at(p + 2));
  const fit = (lag: number, phase: number): number => { let s = 0, c = 0; for (let p = phase; p < n; p += lag, c++) s += soft(p); return c ? s / c : 0; };
  let best = { lag: lagOf(bpm), phase: 0, v: -1 };
  const span = Math.min(0.03, 1.2 / Math.max(4, (n * step) / 2));
  for (let l = lagOf(bpm) * (1 - span); l <= lagOf(bpm) * (1 + span); l += lagOf(bpm) / n) for (let ph = 0; ph < l; ph += 1) { const v = fit(l, ph); if (v > best.v) best = { lag: l, phase: ph, v }; }
  for (let d = 0.5; d > 0.05; d /= 2) {
    const slow = (d * best.lag) / n;
    for (const [dl, dp] of [[0, d], [0, -d], [slow, 0], [-slow, 0], [slow, -d], [-slow, d]]) { const lag = best.lag + dl, phase = best.phase + dp, v = fit(lag, phase); if (v > best.v) best = { lag, phase, v }; }
  }

  // Busy off-beats can attract the grid half a beat away. Squaring lets the few strong hits outvote the many light ones.
  const weight = (phase: number): number => {
    let s = 0;
    for (let p = phase; p < n; p += best.lag) {
      let v = 0;
      for (let j = Math.max(0, Math.round(p) - 3), end = Math.min(n - 1, Math.round(p) + 3); j <= end; j++) v = Math.max(v, accent[j]);
      s += v * v;
    }
    return s;
  };
  const other = best.phase >= best.lag / 2 ? best.phase - best.lag / 2 : best.phase + best.lag / 2;
  if (weight(other) > weight(best.phase)) best.phase = other;

  const beats: number[] = [];
  let onBeat = 0;
  for (let p = best.phase < 0 ? best.phase + best.lag : best.phase; p < n; p += best.lag) { beats.push(p * step); let v = 0; for (let j = -3; j <= 3; j++) v = Math.max(v, at(p + j)); if (v > 0.8) onBeat++; }
  // Even noise correlates with itself a little because every value is positive; only what rises above that counts as regular.
  const mean = soft3.reduce((a, v) => a + v, 0) / n, idle = (mean * mean) / self[0], above = (lag: number) => (corr(lag) - idle) / (1 - idle);
  const regular = clamp((above(best.lag * 4) + Math.max(above(best.lag), above(best.lag * 2))) / 1.1, 0, 1), landed = onBeat / Math.max(1, beats.length);
  return { bpm: 60 / (best.lag * step), confidence: clamp(Math.sqrt(regular * landed), 0, 1), beats };
}
