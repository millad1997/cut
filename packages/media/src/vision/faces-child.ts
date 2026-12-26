/** Entry point of the face finder's own process: `node faces-child.ts <json>`. Answers over IPC. */
import { runFaces } from './faces-run.ts';

const { file, durationSec, perSecond } = JSON.parse(process.argv[2]) as { file: string; durationSec: number; perSecond?: number };
const stop = new AbortController();
process.on('SIGTERM', () => stop.abort());
process.on('disconnect', () => stop.abort());
runFaces(file, durationSec, { perSecond, signal: stop.signal, onProgress: (done) => process.send?.({ done }) })
  .then((track) => process.send?.({ track }, () => process.exit(0)), () => process.exit(1));
