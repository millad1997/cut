import { throwIfAborted, abortError, isAbort, SpeechError } from '../errors.ts';
import { askForJson, CutShortError } from './ask.ts';
import type { SpeechWriter } from './local.ts';

export function ollamaUrl(env: NodeJS.ProcessEnv = process.env): string {
  const host = env.OLLAMA_HOST || '127.0.0.1:11434', url = new URL(/^https?:/.test(host) ? host : `http://${host}`);
  if (!url.port && url.protocol === 'http:') url.port = '11434';
  if (url.hostname === '0.0.0.0') url.hostname = '127.0.0.1';   // that is where it listens, not where it is reached
  return url.origin;
}
export const isLoopback = (url: string): boolean => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(url).hostname);

/** Names of the installed models that can write, largest first. Empty when Ollama is not running. */
export async function ollamaModels(url = ollamaUrl()): Promise<string[]> {
  try {
    const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const { models = [] } = await r.json() as { models?: { name: string; size?: number }[] };
    return models.filter((m) => !/embed|bge-|minilm|rerank/i.test(m.name)).sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).map((m) => m.name);
  } catch { return []; }
}

export async function ollamaWriter(url = ollamaUrl()): Promise<SpeechWriter | null> {
  const models = await ollamaModels(url), wanted = process.env.CUT_OLLAMA_MODEL;
  const model = wanted ? models.find((m) => m === wanted || m.split(':')[0] === wanted) : models[0];
  if (!model) return null;
  return {
    id: `ollama:${model}`, label: `${model} (Ollama)`, local: isLoopback(url), close() {},
    json: (o) => askForJson(o, async ({ system, prompt, schema, maxTokens, temperature, seed, signal }) => {
      throwIfAborted(signal);
      try {
        const res = await fetch(`${url}/api/chat`, {
          method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, format: schema, stream: true, think: false, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], options: { temperature, seed, num_predict: maxTokens } }),
        });
        if (!res.ok || !res.body) throw new SpeechError(`Ollama could not answer: ${(await res.text()).slice(0, 200) || res.status}`, { hint: 'Check that the model still runs with “ollama run”.' });
        let text = '', rest = '', done: string | undefined;
        for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
          const lines = (rest + chunk).split('\n');
          rest = lines.pop()!;
          for (const line of lines) {
            if (!line.trim()) continue;
            const j = JSON.parse(line) as { message?: { content?: string }; error?: string; done_reason?: string };
            if (j.error) throw new SpeechError(`Ollama stopped: ${j.error}`);
            text += j.message?.content ?? '';
            done = j.done_reason ?? done;
          }
        }
        if (done === 'length') throw new CutShortError('Ollama ran out of room.');
        return text;
      } catch (e) {
        if (signal?.aborted || isAbort(e)) throw abortError();
        if (e instanceof SpeechError || e instanceof SyntaxError) throw e;
        throw new SpeechError('Ollama stopped answering.', { hint: 'Check that Ollama is still running, then try again.', cause: e });
      }
    }),
  };
}
