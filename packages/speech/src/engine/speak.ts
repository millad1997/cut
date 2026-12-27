import { modelDir } from '../models/registry.ts';
import { speechThreads, Worker } from './worker.ts';

let worker: Worker | undefined;
let dir = '';
export function speaker(): Worker {
  if (!worker || dir !== modelDir('tts-kokoro-en')) {
    worker?.stop();
    dir = modelDir('tts-kokoro-en');
    worker = new Worker(new URL('./speak-child.ts', import.meta.url), { name: 'The narrator', idleMs: 60_000, env: { CUT_THREADS: String(speechThreads()), CUT_VOICE_DIR: dir } });
  }
  return worker;
}
