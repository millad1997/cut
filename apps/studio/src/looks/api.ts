/** The local server's routes for learned looks. */
import type { Job, ProjectPayload, Quality } from '@cut/core';
import type { LearnedLook } from '@cut/reference/look.ts';
import { ApiFailure, OFFLINE_MESSAGE } from '../api.ts';

async function call<T>(method: string, path: string, body?: object | FormData): Promise<T> {
  let res: Response;
  const form = body instanceof FormData;
  try { res = await fetch(path, { method, headers: body && !form ? { 'content-type': 'application/json' } : undefined, body: form ? body : body && JSON.stringify(body) }); } catch { throw new ApiFailure(0, OFFLINE_MESSAGE, 'Start it again with ./cut in the CUT folder. This page reconnects by itself.'); }
  const data = (await res.json().catch(() => undefined)) as (Record<string, unknown> & { error?: string; hint?: string }) | undefined;
  if (!res.ok) throw new ApiFailure(res.status, data?.error ?? `The server refused this (${res.status}).`, data?.hint, data);
  return data as T;
}
const enc = encodeURIComponent, at = (id: string, rest: string) => `/api/projects/${enc(id)}${rest}`;

export const looksApi = {
  library: () => call<LearnedLook[]>('GET', '/api/looks'),
  /** Puts the project's look in the library, or updates the copy there. */
  keep: (projectId: string, lookId: string) => call<LearnedLook>('PUT', `/api/looks/${enc(lookId)}`, { projectId }),
  forget: (lookId: string) => call<unknown>('DELETE', `/api/looks/${enc(lookId)}`),
  add: (projectId: string, from: string) => call<ProjectPayload>('POST', at(projectId, '/looks'), { from }),
  /** Files are copied for measuring and deleted right after; paths are read where they are. */
  learn: (projectId: string, from: { files: File[] } | { paths: string[] }, label: string) => {
    if ('paths' in from) return call<Job>('POST', at(projectId, '/references'), { paths: from.paths, ...(label && { label }) });
    const form = new FormData();
    if (label) form.append('label', label);
    for (const f of from.files) form.append('files', f, f.name);
    return call<Job>('POST', at(projectId, '/references'), form);
  },
  apply: (projectId: string, lookId: string, request: { cutId: string; replace?: string; quality?: Quality }) => call<Job>('POST', at(projectId, `/looks/${enc(lookId)}/apply`), request),
  drop: (projectId: string, cutId: string) => call<ProjectPayload>('DELETE', at(projectId, `/styled/${enc(cutId)}`)),
};
