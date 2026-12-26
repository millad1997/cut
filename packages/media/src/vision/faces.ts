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

export interface Face { box: Box; score: number }
export interface FaceTrack { faces: { t: number; faces: Face[] }[]; /** Set when nothing could be looked for. */ skipped?: string }
export interface FaceOptions { signal?: AbortSignal; onProgress?(done: number): void; /** Pictures looked at per second. */ perSecond?: number }

export async function findFaces(file: string, durationSec: number, o: FaceOptions = {}): Promise<FaceTrack> {
  // The driver fails now and then on a busy computer; a second go nearly always works.
  for (let go = 0; go < 2; go++) {
    if (o.signal?.aborted) throw abortError();
    let track: FaceTrack | null = null;
    const child = spawn(process.execPath, [fileURLToPath(new URL('./faces-child.ts', import.meta.url)), JSON.stringify({ file, durationSec, perSecond: o.perSecond })], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', (m: { done?: number; track?: FaceTrack }) => { if (m.track) track = m.track; else if (m.done !== undefined) o.onProgress?.(m.done); });
    await waitFor(child, o.signal).catch(() => undefined);
    if (o.signal?.aborted) throw abortError();
    if (track) return track;
  }
  return { faces: [], skipped: 'Looking for faces did not work here, so framing follows movement only.' };
}
