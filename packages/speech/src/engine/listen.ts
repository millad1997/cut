import { modelDir, MODELS } from '../models/registry.ts';
import { speechThreads, Worker } from './worker.ts';

let worker: Worker | undefined;
let key = '';
/** One process holds every listening model. Requests queue, so two imports cannot exhaust memory together. */
export function listener(): Worker {
  const env = { CUT_THREADS: String(speechThreads()), CUT_MODEL_DIRS: JSON.stringify(Object.fromEntries(MODELS.map((m) => [m.id, modelDir(m.id)]))) };
  if (!worker || key !== env.CUT_MODEL_DIRS) {
    worker?.stop();
    worker = new Worker(new URL('./listen-child.ts', import.meta.url), { name: 'The speech engine', idleMs: 90_000, env });
    key = env.CUT_MODEL_DIRS;
  }
  return worker;
}
