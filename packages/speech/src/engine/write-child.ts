/** Inference process for the local writer (llama.cpp through node-llama-cpp). Uses Metal on Apple Silicon and the CPU elsewhere. */
import { getLlama, LlamaChatSession, type LlamaContext, type LlamaContextSequence, type LlamaModel, type Llama } from 'node-llama-cpp';
import type { WriteArgs, WriteReply } from './protocol.ts';
import { serve } from './worker-host.ts';

let llama: Llama | undefined;
let open: { file: string; model: LlamaModel; context?: LlamaContext; sequence?: LlamaContextSequence } | undefined;

async function write(a: WriteArgs): Promise<WriteReply> {
  // Only the binaries that came with the package: CUT never compiles or downloads anything behind the user's back.
  llama ??= await getLlama({ gpu: process.env.CUT_WRITER_GPU === 'off' ? false : 'auto', build: 'never', logLevel: 'error' as never });
  if (open?.file !== a.model) { await open?.model.dispose(); open = { file: a.model, model: await llama.loadModel({ modelPath: a.model }) }; }
  const { model } = open, threads = Number(process.env.CUT_THREADS) || 1;
  const need = model.tokenize(a.system + a.prompt).length + a.maxTokens + 128, limit = Math.min(model.trainContextSize, 32_768);
  if (need > limit) throw new Error(`This request is too long for the local writer (${need} tokens, limit ${limit}).`);
  if (!open.context || open.context.contextSize < need) {
    await open.context?.dispose();
    open.context = await model.createContext({ contextSize: Math.min(limit, Math.ceil(Math.max(need, 4096) / 4096) * 4096), threads });
    open.sequence = open.context.getSequence();
  }
  // The sequence is kept between requests, so an unchanged system prompt is not read again.
  const session = new LlamaChatSession({ contextSequence: open.sequence!, systemPrompt: a.system, autoDisposeSequence: false });
  try {
    const grammar = await llama.createGrammarForJsonSchema(a.schema as never);
    const r = await session.promptWithMeta(a.prompt, { grammar, maxTokens: a.maxTokens, temperature: a.temperature, seed: a.seed, topP: 0.95 });
    return { text: r.responseText, cutShort: r.stopReason === 'maxTokens' };
  } finally { session.dispose({ disposeSequence: false }); }
}
serve({ write });
