/**
 * CUT has no login: being on this computer is the permission. So the one thing the server must be sure of is that a
 * request comes from CUT's own page or a local program, and not from some other website open in the same browser.
 */
import type { IncomingHttpHeaders } from 'node:http';
import { UserError } from './errors.ts';

const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function assertLocalRequest(o: { method: string; path: string; headers: IncomingHttpHeaders; allowedOrigins: ReadonlySet<string> }): void {
  const host = (o.headers.host ?? '').toLowerCase();
  // A hostile site can point its own domain at 127.0.0.1 (DNS rebinding). The Host header then still names that domain.
  if (!LOCAL_NAMES.has(host.replace(/:\d+$/, ''))) throw new UserError('CUT only answers requests addressed to this computer.', { status: 403, hint: 'Open CUT at http://127.0.0.1 with its port number.' });

  const origin = o.headers.origin;
  if (origin !== undefined && origin !== `http://${host}` && !o.allowedOrigins.has(origin)) throw new UserError('This request came from another website, so CUT refused it.', { status: 403 });

  // Images and media are requested without an Origin header, but browsers still say where the request started.
  const site = o.headers['sec-fetch-site'];
  const foreign = site === 'cross-site' || site === 'same-site';
  const openingThePage = o.method === 'GET' && o.headers['sec-fetch-mode'] === 'navigate' && o.headers['sec-fetch-dest'] === 'document' && !o.path.startsWith('/api/');
  if (foreign && !openingThePage && !(origin && o.allowedOrigins.has(origin))) throw new UserError('This request came from another website, so CUT refused it.', { status: 403 });
}

export const COMMON_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'SAMEORIGIN',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
};
const APP_POLICY = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data:", "worker-src 'self' blob:", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'"];
export const STUDIO_CSP = [...APP_POLICY, "frame-src 'self'", "frame-ancestors 'self'"].join('; ');
/** CUT Live shows the demo a user chose inside a frame, so that page may frame other sites. */
export const LIVE_CSP = [...APP_POLICY, "frame-src 'self' http: https:", "frame-ancestors 'self'"].join('; ');
