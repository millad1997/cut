import { existsSync } from 'node:fs';
import { totalmem } from 'node:os';
import { basename, join } from 'node:path';
import type { Writer } from '@cut/core';
import type { WriteReply } from '../engine/protocol.ts';
import { speechThreads, Worker } from '../engine/worker.ts';
import { modelStatus } from '../models/install.ts';
import { modelDir, modelSpec, recommendedWriter } from '../models/registry.ts';
import { askForJson, CutShortError } from './ask.ts';
import { forGrammar } from './schema.ts';

export type SpeechWriter = Writer & { close(): void };

const worker = new Worker(new URL('../engine/write-child.ts', import.meta.url), { name: 'The local writer', idleMs: 120_000, env: { CUT_THREADS: String(speechThreads()) } });

/** The best installed model that fits in memory. CUT_WRITER_MODEL may point to any other GGUF file. */
export function localWriterModel(memoryGb = totalmem() / 2 ** 30): { id: string; label: string; file: string } | null {
  const own = process.env.CUT_WRITER_MODEL;
  if (own) return existsSync(own) ? { id: basename(own), label: basename(own, '.gguf'), file: own } : null;
  const order = [...new Set([recommendedWriter(memoryGb), 'writer-qwen3-4b'])];
  const id = order.find((x) => modelStatus(x).state === 'ready');
  return id ? { id, label: modelSpec(id).note!.split(' Instruct')[0], file: join(modelDir(id), 'model.gguf') } : null;
}

export function localWriter(): SpeechWriter | null {
  const m = localWriterModel();
  if (!m) return null;
  return {
    id: `local:${m.id}`, label: `${m.label}, on this computer`, local: true,
    json: (o) => askForJson(o, async ({ signal, ...r }) => {
      const out = await worker.call<WriteReply>('write', { ...r, model: m.file, schema: forGrammar(r.schema) }, signal);
      if (out.cutShort) throw new CutShortError('The local writer ran out of room.');
      return out.text;
    }),
    close: () => worker.stop(),
  };
}
