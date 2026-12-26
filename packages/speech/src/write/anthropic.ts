/** Claude, for people who choose it. Prompts leave this computer, so `local` is false and nothing here runs unasked. */
import { abortError, isAbort, SpeechError, throwIfAborted } from '../errors.ts';
import { askForJson, CutShortError } from './ask.ts';
import type { SpeechWriter } from './local.ts';
import { forClaude } from './schema.ts';

export interface AnthropicOptions { apiKey?: string; model?: string; /** Tests point this at a local server. */ baseUrl?: string; retryMs?: number }
interface Reply { content?: { type: string; text?: string }[]; stop_reason?: string; error?: { type?: string; message?: string } }

export function anthropicWriter(o: AnthropicOptions = {}): SpeechWriter | null {
  const apiKey = o.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const model = o.model ?? process.env.CUT_ANTHROPIC_MODEL ?? 'claude-opus-5-6', base = o.baseUrl ?? 'https://api.anthropic.com';
  return {
    id: `anthropic:${model}`, label: `Claude (${model})`, local: false, close() {},
    json: (ask) => askForJson(ask, async ({ system, prompt, schema, maxTokens, signal }) => {
      // Current Claude models refuse sampling settings and forced tool calls, so temperature and seed are not sent and the
      // form of the answer is set with structured outputs. Results therefore differ from run to run.
      const body = JSON.stringify({
        model, system, messages: [{ role: 'user', content: prompt }],
        // Thinking counts towards this limit, so it is far above the length of the answer.
        max_tokens: Math.max(16_000, maxTokens * 2),
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: forClaude(schema) } },
        fallbacks: 'default',
      });
      const reply = await send(`${base}/v1/messages`, { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' }, body, o.retryMs ?? 2000, signal);
      if (reply.stop_reason === 'refusal') throw new SpeechError('Claude declined this request.', { hint: 'Use the writer on this computer, or CUT’s own wording.' });
      if (reply.stop_reason === 'max_tokens' || reply.stop_reason === 'schema_enforcement_failed') throw new CutShortError('Claude did not finish the answer.');
      const text = reply.content?.findLast((b) => b.type === 'text')?.text;
      if (!text) throw new CutShortError('Claude returned no text.');
      return text;
    }),
  };
}

const REASONS: Record<number, [string, string]> = {
  401: ['The Anthropic API key was not accepted.', 'Check ANTHROPIC_API_KEY, then start CUT again.'],
  402: ['The Anthropic account has a billing problem.', 'Check it in the Claude Console, or use the writer on this computer.'],
  403: ['This Anthropic API key may not use this model.', 'Choose another model with CUT_ANTHROPIC_MODEL, or use the writer on this computer.'],
  404: ['Anthropic does not offer this model to your account.', 'Choose another model with CUT_ANTHROPIC_MODEL.'],
  429: ['Anthropic is limiting requests from this account.', 'Wait a minute, then try again.'],
};
async function send(url: string, headers: Record<string, string>, body: string, retryMs: number, signal?: AbortSignal): Promise<Reply> {
  for (let tries = 0; ; tries++) {
    throwIfAborted(signal);
    let res: Response | undefined, wait = retryMs * 2 ** tries;
    try {
      res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.any([AbortSignal.timeout(300_000), ...(signal ? [signal] : [])]) });
      if (res.ok) return await res.json() as Reply;
    } catch (e) {
      if (signal?.aborted || (isAbort(e) && !res)) throw abortError();
      if (tries >= 2) throw new SpeechError('Anthropic could not be reached.', { hint: 'Check the internet connection, or use the writer on this computer.', cause: e });
    }
    if (res) {
      const detail = ((await res.json().catch(() => null)) as Reply | null)?.error?.message, again = res.status === 429 || res.status >= 500;
      if (!again || tries >= 2) {
        const [message, hint] = REASONS[res.status] ?? [`Anthropic could not answer (${res.status}${detail ? `: ${detail}` : ''}).`, 'Try again later, or use the writer on this computer.'];
        throw new SpeechError(message, { hint });
      }
      const after = Number(res.headers.get('retry-after'));
      if (after > 0) wait = Math.min(60_000, after * 1000);
    }
    await new Promise<void>((ok) => { const t = setTimeout(done, wait); function done() { clearTimeout(t); signal?.removeEventListener('abort', done); ok(); } signal?.addEventListener('abort', done, { once: true }); });
  }
}
