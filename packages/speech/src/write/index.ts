import { totalmem } from 'node:os';
import { modelStatus } from '../models/install.ts';
import { modelSpec, recommendedWriter } from '../models/registry.ts';
import { anthropicWriter } from './anthropic.ts';
import { localWriter, localWriterModel, type SpeechWriter } from './local.ts';
import { isLoopback, ollamaModels, ollamaUrl, ollamaWriter } from './ollama.ts';

export type WriterProvider = 'local' | 'ollama' | 'anthropic' | 'none';

/** A writer, or null when the chosen one is not available; `writerOptions` says why. Default: CUT_WRITER, else the local model. */
export async function createWriter(o: { provider?: WriterProvider } = {}): Promise<SpeechWriter | null> {
  const provider = o.provider ?? (process.env.CUT_WRITER as WriterProvider | undefined) ?? 'local';
  switch (provider) {
    case 'local': return localWriter();
    case 'ollama': return ollamaWriter();
    case 'anthropic': return anthropicWriter();
    case 'none': return null;
    default: throw new Error(`Unknown writer “${String(provider)}”. Use local, ollama, anthropic or none.`);
  }
}

export interface WriterOption { id: WriterProvider; label: string; local: boolean; available: boolean; detail: string }
/** Every writer with its state, for a settings page. Never sends anything beyond this computer's own Ollama address. */
export async function writerOptions(): Promise<WriterOption[]> {
  const mine = localWriterModel(), best = modelSpec(recommendedWriter(totalmem() / 2 ** 30)), models = await ollamaModels();
  return [
    { id: 'local', label: 'On this computer', local: true, available: !!mine, detail: mine ? `${mine.label}.${modelStatus(best.id).state === 'ready' || process.env.CUT_WRITER_MODEL ? '' : ` ${best.label} would write better on this machine (${(best.bytes / 1e9).toFixed(1)} GB).`}` : `Not installed. ${best.label} is a ${(best.bytes / 1e9).toFixed(1)} GB download.` },
    { id: 'ollama', label: 'Ollama', local: isLoopback(ollamaUrl()), available: models.length > 0, detail: models.length ? `Uses ${models[0]}.${isLoopback(ollamaUrl()) ? '' : ` Sends facts and lines of your project, with quotations from recordings and pages, to the computer at ${ollamaUrl()}.`}` : `No Ollama models were found at ${ollamaUrl()}.` },
    { id: 'anthropic', label: 'Claude', local: false, available: !!process.env.ANTHROPIC_API_KEY, detail: `Sends facts and lines of your project, with quotations from recordings and pages, to Anthropic, which bills your account and keeps requests for 30 days.${process.env.ANTHROPIC_API_KEY ? '' : ' Needs ANTHROPIC_API_KEY.'}` },
  ];
}
