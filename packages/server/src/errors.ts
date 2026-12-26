import { LockedError } from '@cut/core';
import { z } from 'zod';

/** An error whose message is written for the person using CUT. Anything else that escapes is treated as a bug and logged. */
export class UserError extends Error {
  readonly status: number;
  readonly hint?: string;
  readonly retryable: boolean;
  /** Extra JSON fields for the response, such as the current rev on a conflict. */
  readonly extra?: Record<string, unknown>;
  constructor(message: string, o: { status?: number; hint?: string; retryable?: boolean; extra?: Record<string, unknown>; cause?: unknown } = {}) {
    super(message, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = 'UserError';
    this.status = o.status ?? 400;
    this.hint = o.hint;
    this.retryable = o.retryable ?? true;
    this.extra = o.extra;
  }
}
export const notFound = (what: string): UserError => new UserError(`${what} was not found.`, { status: 404 });

export const isAbort = (e: unknown): boolean => e instanceof Error && (e.name === 'AbortError' || (e as { code?: string }).code === 'ABORT_ERR');
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e)) || 'No reason was given.';
/** Colleague packages throw their own error classes; the ones meant for people carry a `hint` field. */
export const hintOf = (e: unknown): string | undefined => {
  const h = (e as { hint?: unknown } | null)?.hint;
  return typeof h === 'string' && h ? h : undefined;
};

const FILE_ERRORS: Record<string, [string, string?]> = {
  ENOSPC: ['The disk is full.', 'Free some space, then try again.'],
  EACCES: ['CUT is not allowed to read or write that file.', 'Check its permissions. On macOS, allow access in System Settings, Privacy & Security, Files and Folders.'],
  EPERM: ['CUT is not allowed to read or write that file.', 'Check its permissions. On macOS, allow access in System Settings, Privacy & Security, Files and Folders.'],
  EROFS: ['That disk is read-only.', 'Choose another folder for CUT by setting CUT_HOME.'],
  EMFILE: ['Too many files are open at once.', 'Wait for other jobs to finish, then try again.'],
};

export interface Described { status: number; message: string; hint?: string; retryable: boolean; extra?: Record<string, unknown>; /** Not anticipated: worth a stack trace in the log. */ unexpected: boolean }

/** One place that turns anything thrown into a sentence. */
export function describeError(e: unknown): Described {
  if (e instanceof UserError) return { status: e.status, message: e.message, hint: e.hint, retryable: e.retryable, extra: e.extra, unexpected: false };
  if (e instanceof LockedError) return { status: 423, message: e.message, retryable: false, unexpected: false };
  if (e instanceof z.ZodError) {
    const i = e.issues[0];
    return { status: 400, message: `${i.path.length ? `“${i.path.join('.')}”: ` : ''}${i.message}`, retryable: false, unexpected: false };
  }
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && FILE_ERRORS[code]) return { status: 500, message: FILE_ERRORS[code][0], hint: FILE_ERRORS[code][1], retryable: true, unexpected: false };
  const status = (e as { statusCode?: unknown } | null)?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) return { status, message: messageOf(e), retryable: false, unexpected: false };
  const programming = e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError;
  if (programming) return { status: 500, message: 'CUT hit a fault of its own.', hint: 'What happened is written in cut.log, in the folder where CUT keeps your projects.', retryable: true, unexpected: true };
  return { status: 500, message: messageOf(e), hint: hintOf(e), retryable: true, unexpected: !hintOf(e) };
}
