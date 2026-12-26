/** An error whose message can be shown to the user as it is. */
export class MediaError extends Error {
  readonly hint: string | undefined;
  /** Raw tool output, for logs. */
  readonly detail: string | undefined;
  constructor(message: string, o: { hint?: string; detail?: string; cause?: unknown } = {}) {
    super(message, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = 'MediaError';
    this.hint = o.hint;
    this.detail = o.detail;
  }
}

export function abortError(): Error {
  const e = new Error('Cancelled.');
  e.name = 'AbortError';
  return e;
}
export const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';
