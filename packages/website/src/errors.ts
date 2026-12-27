import { isLocalHost } from '@cut/core';

/** Why a site could not be used. `message` is a sentence the user can act on; `code` is for the interface. */
export type SiteErrorCode =
  | 'bad-url' | 'unreachable' | 'timeout' | 'tls' | 'http-error' | 'not-a-page'
  | 'login-required' | 'access-denied' | 'bot-check' | 'robots' | 'redirected' | 'browser' | 'crashed' | 'cancelled'
  /** A page got something past CUT although CUT only reads. */
  | 'unsafe';

export class SiteError extends Error {
  readonly code: SiteErrorCode;
  readonly hint?: string;
  constructor(code: SiteErrorCode, message: string, hint?: string) {
    super(message);
    this.name = 'SiteError';
    this.code = code;
    this.hint = hint;
  }
}

/** A filming problem: the page did not do what the script expected. */
export class ShotError extends Error {
  readonly kind: 'missing-anchor' | 'claim-changed' | 'failed';
  readonly stepId?: string;
  constructor(kind: 'missing-anchor' | 'claim-changed' | 'failed', message: string, stepId?: string) {
    super(message);
    this.name = 'ShotError';
    this.kind = kind;
    this.stepId = stepId;
  }
}

/** The process behind a page ended by itself. Nearly always there was no memory left for it. */
export class PageCrash extends ShotError {
  constructor(message: string, stepId?: string) { super('failed', message, stepId); this.name = 'PageCrash'; }
}
/** Playwright words the same thing in its own way when a page dies between two questions. */
export const isCrash = (e: unknown): boolean => e instanceof PageCrash || (e instanceof Error && /\b(page|target) crashed\b/i.test(e.message));

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new SiteError('cancelled', 'Stopped before the site was finished.');
}

/** Turns Chromium's network errors into one clear sentence. Returns null when the error is not about reaching the page. */
export function explainNavigationError(err: unknown, url: string): SiteError | null {
  const text = err instanceof Error ? err.message : String(err);
  const host = safeHost(url);
  const net = /net::(ERR_[A-Z0-9_]+)/.exec(text)?.[1] ?? '';
  if (/^ERR_(CERT|SSL|BAD_SSL)/.test(net)) {
    return new SiteError('tls', `The security certificate of ${host} could not be verified (${net}), so CUT did not open it.`, 'Open the address in your own browser to check it. A local address such as http://localhost:3000 also works.');
  }
  if (net === 'ERR_NAME_NOT_RESOLVED') return new SiteError('unreachable', `There is no site at ${host}. Check the spelling of the address.`, 'If you are offline, use a site that runs on this computer.');
  if (net === 'ERR_CONNECTION_REFUSED') return new SiteError('unreachable', `Nothing is answering at ${host}.`, isLocalHost(hostnameOf(url)) ? 'Start your local site, then try again.' : 'The site may be down. Try again later.');
  if (net === 'ERR_INTERNET_DISCONNECTED' || net === 'ERR_NETWORK_CHANGED') return new SiteError('unreachable', `This computer is offline, so ${host} could not be opened.`, 'A site that runs on this computer still works offline.');
  if (net === 'ERR_TOO_MANY_REDIRECTS') return new SiteError('unreachable', `${host} keeps redirecting in a circle, so the page never opens.`);
  if (net === 'ERR_TIMED_OUT' || net === 'ERR_CONNECTION_TIMED_OUT' || /Timeout \d+ms exceeded/.test(text)) return new SiteError('timeout', `${host} did not finish loading in time.`, 'Check that it opens in your browser, then try again.');
  if (net === 'ERR_ABORTED') return new SiteError('not-a-page', `${host} answered with a download or an empty reply instead of a web page.`);
  if (/^ERR_(TUNNEL|PROXY)/.test(net)) return new SiteError('unreachable', `The network this computer uses refused the connection to ${host} (${net}).`);
  if (net) return new SiteError('unreachable', `${host} could not be opened (${net}).`, 'Check that it opens in your browser, then try again.');
  return null;
}

function safeHost(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}
function hostnameOf(url: string): string {
  try { return new URL(url).hostname; } catch { return ''; }
}
