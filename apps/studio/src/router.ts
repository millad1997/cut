import { useSyncExternalStore } from 'react';

/** Hash routes, so the build works from any static server without rewrite rules. */
export type Route = { page: 'home' } | { page: 'project'; id: string } | { page: 'edit'; id: string; sequenceId: string } | { page: 'missing' };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#?\/?/, '').split('?')[0].split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!parts.length) return { page: 'home' };
  if (parts[0] === 'p' && parts[1] && parts.length === 2) return { page: 'project', id: parts[1] };
  if (parts[0] === 'p' && parts[1] && parts[2] === 'edit' && parts[3] && parts.length === 4) return { page: 'edit', id: parts[1], sequenceId: parts[3] };
  return { page: 'missing' };
}
export const to = {
  home: () => '#/',
  project: (id: string) => `#/p/${encodeURIComponent(id)}`,
  edit: (id: string, sequenceId: string) => `#/p/${encodeURIComponent(id)}/edit/${encodeURIComponent(sequenceId)}`,
};
export function navigate(href: string, replace = false): void {
  if (replace) location.replace(href); else location.hash = href.slice(1);
}
const subscribe = (fn: () => void) => { addEventListener('hashchange', fn); return () => removeEventListener('hashchange', fn); };
export const useHash = (): string => useSyncExternalStore(subscribe, () => location.hash);
