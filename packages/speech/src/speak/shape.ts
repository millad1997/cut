/** Turns raw synthesised lines into one even recording: no dead air, matched loudness, clean joins. Pure functions. */
import { loudness } from '@cut/audio/loudness.ts';

const FRAME = 0.005;
/** Silence longer than this inside a line is shortened to it. */
const LONGEST_PAUSE = 0.42;
export const LINE_LUFS = -19, PEAK_DB = -1.5;

function quietFrames(x: Float32Array, rate: number): { quiet: boolean[]; n: number } {
  const n = Math.round(rate * FRAME), count = Math.floor(x.length / n), rms = new Float64Array(count);
  let peak = 0;
  for (let f = 0; f < count; f++) { let s = 0; for (let i = f * n; i < (f + 1) * n; i++) s += x[i] * x[i]; rms[f] = Math.sqrt(s / n); peak = Math.max(peak, rms[f]); }
  const edge = peak * 0.01;
  return { quiet: Array.from(rms, (r) => r < edge), n };
}

/** Removes silence at both ends and shortens long pauses inside. */
export function tighten(x: Float32Array, rate: number): Float32Array {
  const { quiet, n } = quietFrames(x, rate), first = quiet.indexOf(false), last = quiet.lastIndexOf(false);
  if (first < 0) return new Float32Array(0);
  const margin = Math.round(0.015 / FRAME), keep: [number, number][] = [];
  let from = Math.max(0, first - margin);
  const end = Math.min(quiet.length, last + 1 + margin * 2), longest = Math.round(LONGEST_PAUSE / FRAME);
  for (let f = first; f <= last; f++) {
    if (!quiet[f]) continue;
    const a = f;
    while (quiet[f]) f++;
    if (f - a > longest) { const half = Math.floor(longest / 2); keep.push([from, a + half]); from = f - half; }
  }
  keep.push([from, end]);
  const out = new Float32Array(keep.reduce((s, [a, b]) => s + (b - a) * n, 0)), fade = Math.round(rate * 0.004);
  let at = 0;
  for (const [a, b] of keep) {
    const piece = x.slice(a * n, b * n);
    for (let i = 0; i < Math.min(fade, piece.length); i++) { piece[i] *= i / fade; piece[piece.length - 1 - i] *= i / fade; }
    out.set(piece, at); at += piece.length;
  }
  return out;
}

/** One gain per line, so every line sounds equally loud and none clips. */
export function levelLines(lines: Float32Array[], rate: number): number[] {
  const measured = lines.map((x) => (x.length ? loudness({ sampleRate: rate, channels: [x] }) : null));
  const wanted = measured.map((m) => (m ? LINE_LUFS - m.integrated : 0));
  // A line of one or two words measures quieter than it sounds, so it may not stray far from the others.
  const sorted = wanted.filter((_, i) => measured[i]).sort((a, b) => a - b), middle = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return wanted.map((w, i) => { const m = measured[i]; return m ? 10 ** (Math.min(Math.max(middle - 4, Math.min(middle + 4, w)), PEAK_DB - m.truePeak) / 20) : 0; });
}

export interface Placed { t0: number; t1: number }
/** Lays lines end to end with their pauses. */
export function assemble(lines: { x: Float32Array; gain: number; pauseAfter: number }[], rate: number, lead = 0.06): { samples: Float32Array; places: Placed[] } {
  const places: Placed[] = [];
  let at = Math.round(lead * rate);
  for (const l of lines) { places.push({ t0: at / rate, t1: (at + l.x.length) / rate }); at += l.x.length + Math.round(Math.max(0, l.pauseAfter) * rate); }
  const samples = new Float32Array(at + Math.round(0.12 * rate));
  lines.forEach((l, i) => { const o = Math.round(places[i].t0 * rate); for (let k = 0; k < l.x.length; k++) samples[o + k] = l.x[k] * l.gain; });
  return { samples, places };
}
