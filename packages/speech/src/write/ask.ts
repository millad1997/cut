import type { Writer } from '@cut/core';
import { isAbort, SpeechError, throwIfAborted } from '../errors.ts';
import { mismatches } from './schema.ts';

export type Ask = Parameters<Writer['json']>[0];
export interface Request { system: string; prompt: string; schema: object; maxTokens: number; temperature: number; seed: number; signal?: AbortSignal }
/** The reply stopped before it was complete; asking again with more room can help. */
export class CutShortError extends SpeechError {}

/** Asks, parses and checks. One wrong or unfinished answer is sent back with the reason; a second is an error. */
export async function askForJson<T>(o: Ask, reply: (r: Request) => Promise<string>): Promise<T> {
  let request: Request = { system: o.system, prompt: o.prompt, schema: o.schema, maxTokens: o.maxTokens ?? 1024, temperature: o.temperature ?? 0.7, seed: o.seed ?? 1, signal: o.signal };
  for (let tries = 0; ; tries++) {
    throwIfAborted(o.signal);
    let problem: string;
    try {
      const value: unknown = JSON.parse(await reply(request));
      const wrong = mismatches(o.schema, value);
      if (!wrong.length) return value as T;
      problem = wrong.slice(0, 4).join('; ');
    } catch (e) {
      if (isAbort(e) || !(e instanceof SyntaxError || e instanceof CutShortError)) throw e;
      problem = e instanceof CutShortError ? 'it was cut off before the end' : 'it was not valid JSON';
    }
    if (tries) throw new SpeechError(`The writer did not return usable text: ${problem}.`, { hint: 'Try again, or choose another writer in Settings. CUT’s own wording is used meanwhile.' });
    request = { ...request, seed: request.seed + 1, maxTokens: request.maxTokens * 2, prompt: `${o.prompt}\n\nYour previous answer could not be used: ${problem}. Return only JSON that matches the schema.` };
  }
}
