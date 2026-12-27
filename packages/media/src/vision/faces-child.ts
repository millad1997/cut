/** Entry point of the face finder's own process: `node faces-child.ts <json>`. Answers over IPC. */
import { runFaces } from './faces-run.ts';
import type { FaceReply, FaceTrack } from './faces.ts';

const { file, durationSec, perSecond, rounds } = JSON.parse(process.argv[2]) as { file: string; durationSec: number; perSecond?: number; rounds?: boolean };
const stop = new AbortController(), tell = (m: FaceReply, then?: () => void) => process.send?.(m, undefined, undefined, then);
process.on('SIGTERM', () => stop.abort());
process.on('disconnect', () => stop.abort());
/** Asks what to look at next, and gets everything that is known so far along with it. */
async function* ask(): AsyncGenerator<{ times: number[] | null; known: FaceTrack['faces'] }> {
  for (;;) yield await new Promise((ok) => { process.once('message', (m) => ok(m as never)); tell({ next: true }); });
}
runFaces(file, durationSec, { perSecond, signal: stop.signal, onProgress: (done) => tell({ done }), ...(rounds && { rounds: ask(), onPart: (part) => tell({ part }) }) })
  .then((track) => tell({ track }, () => process.exit(0)), () => process.exit(1));
