/** The exact picture in which part of a still view comes alive, for putting a visible hit on a beat. */
import { ffmpeg } from '../ffmpeg.ts';
import type { Box } from './scan.ts';

const W = 48, RATE = 30;
/** Seconds at which `box` first changes by more than it did just before, between `from` and `to`; null when nothing clear happens. */
export async function firstMove(file: string, box: Box, from: number, to: number, o: { signal?: AbortSignal } = {}): Promise<number | null> {
  const a = Math.max(0, from), n = Math.ceil((to - a) * RATE), raw = await ffmpeg(['-ss', String(a), '-i', file, '-an', '-vf', `settb=AVTB,setpts=PTS-STARTPTS-2000,fps=${RATE}:round=up:start_time=0,crop=iw*${box[2]}:ih*${box[3]}:iw*${box[0]}:ih*${box[1]},scale=${W}:${W}:flags=area,format=gray`, '-frames:v', String(n), '-f', 'rawvideo', 'pipe:1'], { signal: o.signal, capture: 'stdout' });
  const i = whenItMoves(raw, W * W);
  return i === null ? null : a + i / RATE;
}
/** Index of the first picture that differs clearly from the ones before it. Pictures are `size` grey bytes each. */
export function whenItMoves(raw: Uint8Array, size: number): number | null {
  const n = Math.floor(raw.length / size), step: number[] = [0];
  // What counts is how much of the picture changes: something small on its way in is not yet the moment something large is hit.
  for (let i = 1; i < n; i++) { let c = 0; for (let k = 0; k < size; k++) if (Math.abs(raw[i * size + k] - raw[(i - 1) * size + k]) > 9) c++; step.push(c); }
  const top = Math.max(...step);
  if (n < 4 || top < size * 0.02) return null;
  let i = step.findIndex((c) => c > top * 0.6);
  while (i > 1 && step[i - 1] > top * 0.5) i--;
  return i;
}
