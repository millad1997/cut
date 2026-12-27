/**
 * Which moments of a long recording are worth a close look. In an hour of two people at a table nearly every picture is the same,
 * so faces are looked for where something can have changed: at the start of each shot, when somebody else begins to talk, while the
 * picture is lively, and now and then in between. Where two such looks disagree, the way from one to the other is looked at closely.
 */
import type { Face, FaceTrack, Look, VisionScan } from '@cut/media';
import type { Span } from './listen.ts';

/** Recordings up to this long are looked at evenly from start to end; the time saved would not be noticed. */
export const EVEN = 300;
/** Longest stretch without a look, and the rate while things move. The second is the rate everything was looked at before. */
const CALM = 6;
export const usualRate = (durationSec: number): number => (durationSec > 1200 ? 0.5 : durationSec > 120 ? 1 : 2);

/** Movement per step, summed over cells that are usually still, that is more than a hand going a little further than before. */
const UNUSUAL = 24;

const sorted = (times: Iterable<number>): number[] => [...new Set([...times].map((t) => Math.round(t * 100) / 100))].sort((a, b) => a - b);

/** Seconds at which to look for faces, or null when the recording is short enough to be looked at evenly. */
export function faceTimes(scan: VisionScan, scenes: { t: number }[], turns: Span[], durationSec: number): number[] | null {
  if (durationSec <= EVEN) return null;
  const step = 1 / usualRate(durationSec), end = durationSec - 0.1, out = new Set<number>([0]), shots = [0, ...scenes.map((s) => s.t), durationSec];
  // From one end of each shot to the other in steps of at most six seconds, and on the beginning of a turn wherever there is one.
  for (let i = 0; i + 1 < shots.length; i++) {
    const a = shots[i] + 0.12, z = Math.max(a, shots[i + 1] - 0.12);
    for (let t = a; t < z;) { out.add(t); const far = t + CALM, turn = turns.findLast(([k]) => k + 0.2 > t + CALM / 2 && k + 0.2 <= far); t = turn ? turn[0] + 0.2 : far; }
    out.add(Math.min(end, z));
  }
  // Hands and mouths move in the same places all the time. Somebody who gets up, walks or comes in moves where it is usually still.
  const per = scan.perSecond;
  for (let i = 0; i + 1 < shots.length; i++) {
    const a = Math.floor(shots[i] * per), z = Math.min(scan.active.length, Math.ceil(shots[i + 1] * per)), often = new Uint32Array(scan.cols * scan.rows);
    for (let k = a; k < z; k++) for (let j = 0; j < scan.active[k].length; j += 2) often[scan.active[k][j]]++;
    const rare = Math.max(2 * per, (z - a) * 0.04);
    for (let t = shots[i]; t < Math.min(end, shots[i + 1]); t += step) {
      let e = 0, cam = 0;
      for (let k = Math.floor(t * per); k < Math.min(z, Math.ceil((t + step) * per)); k++) { const c = scan.active[k]; for (let j = 0; j < c.length; j += 2) if (often[c[j]] <= rare) e += c[j + 1]; cam += Math.hypot(...scan.camera[k]); }
      if (e > UNUSUAL * step * per || cam > 0.02) out.add(t);
    }
  }
  // A moment that is almost looked at already is not looked at again, unless a cut lies in between.
  return sorted(out).filter((t, i, all) => !i || t - all[i - 1] >= step * 0.4 || shots.some((c) => c > all[i - 1] && c <= t));
}

const middle = ([x, y, w, h]: Face['box']) => [x + w / 2, y + h / 2];
/** Whether everybody who was clearly seen in one look is in the other one as well, in the same place and as large. How sure the finder was there does not matter: it changes with every blink. */
const still = (a: Face[], b: Face[]): boolean => a.every((p) => p.score <= 0.6 || b.some((q) => { const [x, y] = middle(p.box), [u, v] = middle(q.box); return Math.hypot(x - u, y - v) < 0.03 && Math.abs(Math.log(p.box[3] / q.box[3])) < 0.3; }));
const moved = (a: Face[], b: Face[]): boolean => !still(a, b) || !still(b, a);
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
