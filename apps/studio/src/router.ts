import { useSyncExternalStore } from 'react';

/** Hash routes, so the build works from any static server without rewrite rules. */
export type InsightsView = { view: 'posts' } | { view: 'playbook' } | { view: 'post'; post: string };
/** What happened after posting: for one project, or for everything. */
export type InsightsRoute = ({ page: 'insights' } & InsightsView) | ({ page: 'insights'; id: string } & InsightsView);
export type Route = { page: 'home' } | { page: 'project'; id: string } | { page: 'edit'; id: string; sequenceId: string } | { page: 'long'; id: string } | InsightsRoute | { page: 'missing' };

const insightsView = (rest: string[]): InsightsView | null => (!rest.length ? { view: 'posts' } : rest.length === 1 && rest[0] === 'playbook' ? { view: 'playbook' } : rest.length === 2 && rest[0] === 'post' ? { view: 'post', post: rest[1] } : null);

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#?\/?/, '').split('?')[0].split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!parts.length) return { page: 'home' };
  if (parts[0] === 'p' && parts[1] && parts.length === 2) return { page: 'project', id: parts[1] };
  if (parts[0] === 'p' && parts[1] && parts[2] === 'edit' && parts[3] && parts.length === 4) return { page: 'edit', id: parts[1], sequenceId: parts[3] };
  if (parts[0] === 'p' && parts[1] && parts[2] === 'long' && parts.length === 3) return { page: 'long', id: parts[1] };
  const scoped = parts[0] === 'p' && parts[1] && parts[2] === 'insights', view = scoped ? insightsView(parts.slice(3)) : parts[0] === 'insights' ? insightsView(parts.slice(1)) : null;
  if (view) return scoped ? { page: 'insights', id: parts[1], ...view } : { page: 'insights', ...view };
  return { page: 'missing' };
}
export const to = {
  home: () => '#/',
  project: (id: string) => `#/p/${encodeURIComponent(id)}`,
  edit: (id: string, sequenceId: string) => `#/p/${encodeURIComponent(id)}/edit/${encodeURIComponent(sequenceId)}`,
  long: (id: string) => `#/p/${encodeURIComponent(id)}/long`,
  insights: (id?: string, view: 'posts' | 'playbook' | { post: string } = 'posts') => `#/${id ? `p/${encodeURIComponent(id)}/` : ''}insights${view === 'posts' ? '' : view === 'playbook' ? '/playbook' : `/post/${encodeURIComponent(view.post)}`}`,
};
export function navigate(href: string, replace = false): void {
  if (replace) location.replace(href); else location.hash = href.slice(1);
}
const subscribe = (fn: () => void) => { addEventListener('hashchange', fn); return () => removeEventListener('hashchange', fn); };
export const useHash = (): string => useSyncExternalStore(subscribe, () => location.hash);
