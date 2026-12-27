/** Loudness targeting and a look-ahead true-peak limiter. */
import { gateOf, HOP, integrate, interpolatedPeak, mayExceed, TP_TAPS, type Meter } from './loudness.ts';
import { dbToGain, gainToDb, lerp, peakOf, poleFor, RATE, SILENCE_LUFS, smoothstep } from './pcm.ts';

/** 4 ms: long enough to turn down before a peak without audible distortion. */
const LOOK = 192;
const RELEASE_MS = 90;
/** Gain changes can lift an inter-sample peak by a hair, so the limiter aims slightly below the ceiling. */
const MARGIN_DB = 0.1;
/** Nothing is ever raised by more than this: past it we would be amplifying room noise. */
const MAX_BOOST_DB = 30;

/** Sliding minimum over the last `size` values. */
class RunningMin {
  private at: Float64Array; private val: Float64Array; private head = 0; private tail = 0; private n = 0; private size: number;
  constructor(size: number) { this.size = size; this.at = new Float64Array(size + 1); this.val = new Float64Array(size + 1); }
  push(v: number): number {
    const cap = this.size + 1;
    while (this.head !== this.tail) { const last = (this.tail + cap - 1) % cap; if (this.val[last] < v) break; this.tail = last; }
    this.val[this.tail] = v; this.at[this.tail] = this.n; this.tail = (this.tail + 1) % cap;
    if (this.at[this.head] <= this.n - this.size) this.head = (this.head + 1) % cap;
    this.n++;
    return this.val[this.head];
  }
}
class RunningMean {
  private buf: Float64Array; private p = 0; private sum: number; private size: number;
  constructor(size: number) { this.size = size; this.buf = new Float64Array(size).fill(1); this.sum = size; }
  push(v: number): number { this.sum += v - this.buf[this.p]; this.buf[this.p] = v; if (++this.p === this.size) { this.p = 0; this.sum = this.buf.reduce((a, b) => a + b, 0); } return this.sum / this.size; }
}

/** The gain computer shared by the real limiter and the prediction that picks the loudness gain. `step` is samples per call. */
class GainCurve {
  private min: RunningMin; private a: RunningMean; private b: RunningMean; private env = 1; private rel: number; private calm = 0;
  /** Calls until a value pushed now is fully reflected in the output. */
  readonly delay: number;
  constructor(step: number) {
    const look = Math.max(2, Math.round(LOOK / step)), half = Math.max(1, look >> 1);
    this.min = new RunningMin(look + 1); this.a = new RunningMean(half); this.b = new RunningMean(half);
    this.delay = look; this.rel = poleFor(RELEASE_MS, RATE / step);
  }
  /** True once every value still in the windows is exactly 1, so further ones need no arithmetic. */
  get idle(): boolean { return this.calm > this.delay * 2 + 4; }
  push(needed: number): number {
    if (needed >= 1 && this.idle) return 1;
    this.env = Math.min(needed, this.env + (1 - this.env) * this.rel);
    if (this.env > 0.99999) { this.env = 1; this.calm++; } else this.calm = 0;
    return this.b.push(this.a.push(this.min.push(this.env)));
  }
}

/**
 * Turns mixed audio into a gain curve (make-up gain included). Push blocks in order; each call returns the gains for the
 * next samples whose look-ahead is complete, starting at sample 0. The caller multiplies, so stems can share the curve.
 */
export class Limiter {
  private curve = new GainCurve(1); private gain: number; private ceiling: number;
  private hist: Float32Array[]; private skip: number;
  readonly latency: number;
  constructor(channels: number, gain: number, ceilingDb: number) {
    this.gain = gain; this.ceiling = dbToGain(ceilingDb - MARGIN_DB) / gain;
    this.hist = Array.from({ length: channels }, () => new Float32Array(TP_TAPS - 1));
    this.latency = TP_TAPS / 2 + this.curve.delay; this.skip = this.latency;
  }
  push(ch: Float32Array[]): Float32Array {
    const n = ch[0].length, keep = TP_TAPS - 1, out = new Float32Array(n), { ceiling, gain } = this;
    const x = ch.map((c, k) => { const s = new Float32Array(n + keep); s.set(this.hist[k]); s.set(c, keep); this.hist[k] = s.slice(n); return s; });
    for (let from = 0; from < n; from += 32) {
      const to = Math.min(n, from + 32), near = Math.max(...x.map((c) => peakOf(c, from, to + keep)));
      if (near <= ceiling * 0.55) { if (this.curve.idle) out.fill(gain, from, to); else for (let i = from; i < to; i++) out[i] = gain * this.curve.push(1); }
      else for (let i = from; i < to; i++) {
        let peak = 0;
        for (const c of x) if (mayExceed(c, i, ceiling)) { const v = interpolatedPeak(c, i); if (v > peak) peak = v; }
        // A peak between two samples needs both turned down; the look-ahead minimum already covers the later one.
        out[i] = gain * this.curve.push(peak > ceiling ? ceiling / peak : 1);
      }
    }
    const drop = Math.min(this.skip, n); this.skip -= drop;
    return drop ? out.subarray(drop) : out;
  }
  flush(): Float32Array { return this.push(this.hist.map(() => new Float32Array(this.latency))); }
}

export interface GainPlan { gain: number; /** Loudness the finished mix is expected to reach. */ lufs: number; limitedBy: 'nothing' | 'spiky' | 'peaks' | 'quiet' | 'silent' }

/**
 * Picks the make-up gain that lands on `target` after limiting, by replaying the limiter over the meter's 1 ms cells.
 * Stops early where reaching the target would mean flattening short sounds or amplifying noise.
 */
export function planGain(m: Meter, target: number, ceilingDb: number): GainPlan {
  const before = m.integrated();
  if (before <= SILENCE_LUFS) return { gain: 1, lufs: before, limitedBy: 'silent' };
  const peaks = m.peak.view(), ceiling = dbToGain(ceilingDb - MARGIN_DB);
  const after = (gain: number): number => {
    if (m.truePeak * gain <= ceiling) return before + gainToDb(gain);
    const curve = new GainCurve(m.cell), g2 = new Float32Array(peaks.length + curve.delay);
    for (let i = 0; i < g2.length; i++) { const p = (peaks[i] ?? 0) * gain, g = curve.push(p > ceiling ? ceiling / p : 1); g2[i] = g * g; }
    return integrate(m.blocks((c) => g2[c + curve.delay])) + gainToDb(gain);
  };

  const spikes = headroomFor(m);
  const mostDb = Math.min(MAX_BOOST_DB, ceilingDb + spikes.overshootDb - spikes.peakDb);
  let db = target - before;
  for (let i = 0; i < 6 && db < mostDb; i++) { const miss = target - after(dbToGain(db)); if (Math.abs(miss) < 0.02) break; db += miss * 1.15; }
  const capped = db >= mostDb;
  if (capped) db = mostDb;
  const gain = dbToGain(db), lufs = after(gain);
  return { gain, lufs, limitedBy: capped && lufs < target - 0.3 ? (mostDb === MAX_BOOST_DB ? 'quiet' : spikes.overshootDb < 0 ? 'spiky' : 'peaks') : 'nothing' };
}

/**
 * How far typical peaks may exceed the ceiling. Speech and music (peaks 10–15 dB over their loudness) can be limited by a few dB
 * unnoticed. Isolated taps and clicks measure as very quiet although each one is loud, so those keep headroom instead.
 */
function headroomFor(m: Meter): { peakDb: number; overshootDb: number } {
  const z = m.blocks(), gate = gateOf(z), peaks = m.peak.view(), tops: number[] = [], crests: number[] = [];
  for (let b = 0; b < z.length; b++) {
    if (z[b] <= gate) continue;
    let top = 0;
    for (let i = b * HOP, end = Math.min(peaks.length, i + HOP * 4); i < end; i++) if (peaks[i] > top) top = peaks[i];
    tops.push(gainToDb(top)); crests.push(gainToDb(top) + 0.691 - 10 * Math.log10(z[b]));
  }
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
  return { peakDb: median(tops), overshootDb: lerp(6, -6, smoothstep(16, 23, median(crests))) };
}
