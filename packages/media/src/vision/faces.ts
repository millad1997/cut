/**
 * Faces, found by a small model in a headless browser. The browser runs under a process of its own, because a crash in its
 * driver would otherwise take CUT down with it. It is a helper, not a requirement: whatever goes wrong, the result says so
 * and framing goes by movement.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { abortError } from '../errors.ts';
import { waitFor } from '../ffmpeg.ts';
import type { Box } from './scan.ts';
import type { Pieces } from './watch.ts';

export interface Face { box: Box; score: number }
export interface FaceTrack { faces: { t: number; faces: Face[] }[]; /** Set when nothing could be looked for. */ skipped?: string }
export interface FaceOptions {
  signal?: AbortSignal; onProgress?(done: number): void;
  /** Pictures looked at per second. */
  perSecond?: number;
  /** Moments to look at instead, for long recordings in which little changes. */
  times?: number[];
  /** Asked once all `times` are done: moments that need a look after what was found. Asked again until nothing is left. */
  more?(track: FaceTrack): number[];
  /** Keeps what was found, batch by batch. Only used together with `times`. */
  pieces?: Pieces;
}
/** What the helper process sends. */
export interface FaceReply { done?: number; part?: FaceTrack['faces']; track?: FaceTrack; /** It has looked at everything it was given. */ next?: true }

export async function findFaces(file: string, durationSec: number, o: FaceOptions = {}): Promise<FaceTrack> {
  const known = new Map<number, Face[]>(), key = (t: number) => Math.round(t * 1000);
  let kept = 0;
  for (let p = o.pieces?.get<FaceTrack['faces']>('faces:0'); p; p = o.pieces?.get(`faces:${++kept}`)) for (const x of p) known.set(key(x.t), x.faces);
  /** Moments that were given to the helper. One it could not read is not asked for a second time in the same go. */
  let asked = new Set<number>();
  const sofar = (): FaceTrack => ({ faces: [...known].map(([t, faces]) => ({ t: t / 1000, faces })).sort((a, b) => a.t - b.t) });
  const open = (times: number[]) => times.filter((t) => t < durationSec && !known.has(key(t)) && !asked.has(key(t)));
  /** What to look at next, null when everything has been seen. */
  const next = (): number[] | null => { const first = open(o.times ?? []); if (first.length) return first; const more = known.size && o.more ? open(o.more(sofar())) : []; return more.length ? more : null; };
  // The driver fails now and then on a busy computer; a second go nearly always works, and goes on where the first one was.
  for (let go = 0; go < 2; go++) {
    if (o.signal?.aborted) throw abortError();
    let track: FaceTrack | null = null;
    asked = new Set();
    const child = spawn(process.execPath, [fileURLToPath(new URL('./faces-child.ts', import.meta.url)), JSON.stringify({ file, durationSec, perSecond: o.perSecond, rounds: !!o.times })], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', (m: FaceReply) => {
      if (m.track) track = m.track;
      if (m.done !== undefined) o.onProgress?.(m.done);
      if (m.part && o.times) { for (const x of m.part) known.set(key(x.t), x.faces); o.pieces?.put(`faces:${kept++}`, m.part); }
      if (m.next) { const times = next(); times?.forEach((t) => asked.add(key(t))); child.send({ times, known: sofar().faces }, () => undefined); }
    });
    await waitFor(child, o.signal).catch(() => undefined);
    if (o.signal?.aborted) throw abortError();
    if (track) return track;
  }
  return { faces: [], skipped: 'Looking for faces did not work here, so framing follows movement only.' };
}
