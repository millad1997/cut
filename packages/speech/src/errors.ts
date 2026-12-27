/** An error whose message and hint can be shown to the user as they are. */
export class SpeechError extends Error {
  readonly hint: string | undefined;
  constructor(message: string, o: { hint?: string; cause?: unknown } = {}) {
    super(message, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = 'SpeechError';
    this.hint = o.hint;
  }
}
export function abortError(): Error {
  const e = new Error('Cancelled.');
  e.name = 'AbortError';
  return e;
}
export const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';
export function throwIfAborted(signal?: AbortSignal): void { if (signal?.aborted) throw abortError(); }
