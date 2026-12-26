/**
 * Which moments of a long recording are worth a close look. In an hour of two people at a table nearly every picture is the same,
 * so faces are looked for where something can have changed: at the start of each shot, when somebody else begins to talk, while the
 * picture is lively, and now and then in between. Where two such looks disagree, the way from one to the other is looked at closely.
 */
import { energyIn, percentile, type Face, type FaceTrack, type Look, type VisionScan } from '@cut/media';
import type { Span } from './listen.ts';

/** Recordings up to this long are looked at evenly from start to end; the time saved would not be noticed. */
export const EVEN = 300;
/** Longest stretch without a look, and the rate while things move. The second is the rate everything was looked at before. */
const CALM = 6;
export const usualRate = (durationSec: number): number => (durationSec > 1200 ? 0.5 : durationSec > 120 ? 1 : 2);

const near = (times: number[], t: number, within: number): boolean => { let a = 0, z = times.length; while (a < z) { const m = (a + z) >> 1; if (times[m] < t - within) a = m + 1; else z = m; } return a < times.length && times[a] <= t + within; };
const sorted = (times: Iterable<number>): number[] => [...new Set([...times].map((t) => Math.round(t * 100) / 100))].sort((a, b) => a - b);

/** Seconds at which to look for faces, or null when the recording is short enough to be looked at evenly. */
export function faceTimes(scan: VisionScan, scenes: { t: number }[], turns: Span[], durationSec: number): number[] | null {
  if (durationSec <= EVEN) return null;
  const step = 1 / usualRate(durationSec), end = durationSec - 0.1, out = new Set<number>([0]), shots = [0, ...scenes.map((s) => s.t), durationSec];
  for (let i = 0; i + 1 < shots.length; i++) {
    const a = shots[i] + 0.12, z = Math.max(a, shots[i + 1] - 0.12), n = Math.ceil((z - a) / CALM);
    for (let k = 0; k <= n; k++) out.add(Math.min(end, a + ((z - a) * k) / Math.max(1, n)));
  }
  // Lively: clearly more movement than usual for this recording, or the camera itself moves.
  const e = energyIn(scan), per = scan.perSecond, usual = percentile(e, 0.5), busy = Math.max(12, usual * 2.5);
  for (let t = 0; t < end; t += step) {
    const from = Math.floor(t * per), to = Math.min(e.length, Math.ceil((t + step) * per)), own = e.slice(from, to), cam = scan.camera.slice(from, to).reduce((n, [x, y]) => n + Math.hypot(x, y), 0);
    if (own.reduce((x, y) => x + y, 0) / Math.max(1, own.length) > busy || cam > 0.02) out.add(t);
  }
  const times = sorted(out);
  return sorted([...times, ...turns.map(([a]) => a + 0.2).filter((t) => t < end && !near(times, t, step))]);
}

const moved = (a: Face[], b: Face[]): boolean => {
  const sure = (f: Face[]) => f.filter((x) => x.score > 0.6), x = sure(a), y = sure(b);
  // Everybody who was there is still there, in the same place and as large as before.
  return x.length !== y.length || x.some((p) => !y.some((q) => Math.hypot(p.box[0] + p.box[2] / 2 - q.box[0] - q.box[2] / 2, p.box[1] + p.box[3] / 2 - q.box[1] - q.box[3] / 2) < 0.025 && Math.abs(Math.log(p.box[3] / q.box[3])) < 0.25));
};
/** Moments between two looks that do not agree, at the usual rate. */
export function between(track: FaceTrack, durationSec: number, cuts: { t: number }[]): number[] {
  const step = 1 / usualRate(durationSec), out: number[] = [];
  for (let i = 1; i < track.faces.length; i++) {
    const a = track.faces[i - 1], b = track.faces[i];
    if (b.t - a.t < step * 1.5 || cuts.some((c) => c.t > a.t && c.t <= b.t) || !moved(a.faces, b.faces)) continue;
    const n = Math.ceil((b.t - a.t) / step);
    for (let k = 1; k < n; k++) out.push(a.t + ((b.t - a.t) * k) / n);
  }
  return sorted(out);
}

/** Up to `most` moments to read text at: one of every view first, then the clearest pictures. */
export function textTimes(stills: { t: number }[], scenes: { t: number }[], durationSec: number, most = 10): number[] {
  const starts = scenes.map((s) => Math.min(durationSec - 0.1, s.t + 0.5));
  // A recording with more shots than can be read is read all the way through, not only at its beginning.
  const spread = starts.length > most - 2 ? Array.from({ length: most - 2 }, (_, i) => starts[Math.floor((i * starts.length) / (most - 2))]) : starts;
  return [...new Set([...stills.slice(0, 1).map((s) => s.t), ...spread, ...stills.slice(1).map((s) => s.t)])].slice(0, most);
}
/** Whether two moments show the same view: apart from somebody moving in it, every part has the colours it had. */
export function sameView(a: Look, b: Look): boolean {
  let other = 0; const n = a.rgb.length / 3;
  for (let i = 0; i < a.rgb.length; i += 3) if (Math.abs(a.rgb[i] - b.rgb[i]) + Math.abs(a.rgb[i + 1] - b.rgb[i + 1]) + Math.abs(a.rgb[i + 2] - b.rgb[i + 2]) > 24) other++;
  return other < n * 0.12;
}
