import { modelDir, MODELS } from '../models/registry.ts';
import { speechThreads, Worker } from './worker.ts';

const workers = new Map<boolean, { worker: Worker; key: string }>();
/**
 * One process holds every listening model. Requests queue, so two imports cannot exhaust memory together. `beside` is a second
 * process for work that can run at the same time; callers ask for it only when the computer has the memory and the cores.
 */
export function listener(beside = false): Worker {
  const env = { CUT_THREADS: String(speechThreads()), CUT_MODEL_DIRS: JSON.stringify(Object.fromEntries(MODELS.map((m) => [m.id, modelDir(m.id)]))) }, old = workers.get(beside);
  if (old?.key === env.CUT_MODEL_DIRS) return old.worker;
  old?.worker.stop();
  const worker = new Worker(new URL('./listen-child.ts', import.meta.url), { name: 'The speech engine', idleMs: beside ? 10_000 : 90_000, env });
  workers.set(beside, { worker, key: env.CUT_MODEL_DIRS });
  return worker;
}
