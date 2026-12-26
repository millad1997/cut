/** The local server's routes for long recordings. */
import type { Job, Platform, ProjectPayload, Quality } from '@cut/core';
import type { SelectRequest } from '@cut/footage/long/model.ts';
import { ApiFailure, OFFLINE_MESSAGE } from '../api.ts';

async function call<T>(method: string, path: string, body?: object): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); } catch { throw new ApiFailure(0, OFFLINE_MESSAGE, 'Start it again with ./cut in the CUT folder. This page reconnects by itself.'); }
  const data = (await res.json().catch(() => undefined)) as (Record<string, unknown> & { error?: string; hint?: string }) | undefined;
  if (!res.ok) throw new ApiFailure(res.status, data?.error ?? `The server refused this (${res.status}).`, data?.hint, data);
  return data as T;
}
const enc = encodeURIComponent, at = (id: string, rest = '') => `/api/projects/${enc(id)}/longform${rest}`;

export const longApi = {
  selects: (id: string, r: SelectRequest) => call<ProjectPayload & { tookMs: number }>('POST', at(id, '/selects'), r),
  shorts: (id: string, r: { selectIds: string[]; platforms: Platform[]; quality: Quality }) => call<Job>('POST', at(id, '/shorts'), r),
  again: (id: string, cutId: string, r: { quality: Quality; look?: string }) => call<Job>('POST', at(id, `/shorts/${enc(cutId)}/again`), r),
  master: (id: string, r: { assetId: string } | { groupId: string }) => call<ProjectPayload & { sequenceId: string }>('POST', at(id, '/master'), r),
  cleanup: (id: string, seqId: string, level: 'none' | 'light' | 'tight') => call<ProjectPayload & { cleanup: { removed: number; seconds: number; kept: { id: string; why: string }[] } }>('POST', at(id, `/master/${enc(seqId)}/cleanup`), { level }),
  angles: (id: string, assetIds?: string[]) => call<Job>('POST', at(id, '/angles'), { ...(assetIds && { assetIds }) }),
  tale: (id: string, r: { size: { width: number; height: number }; quality: Quality; targetSec: [number, number]; assetIds?: string[]; topic?: string }) => call<Job>('POST', at(id), r),
  languages: () => call<{ languages: { id: string; label: string }[]; writer: { label: string; local: boolean } | null }>('GET', '/api/longform/languages'),
  translate: (id: string, seqId: string, lang: string) => call<Job>('POST', at(id, `/subtitles/${enc(seqId)}/translate`), { lang }),
  importSubtitles: (id: string, seqId: string, lang: string, text: string) => call<ProjectPayload & { notes: string[]; lines: number; check: number }>('POST', at(id, `/subtitles/${enc(seqId)}/import`), { lang, text }),
  subtitlesUrl: (id: string, seqId: string, o: { lang?: string; format: 'srt' | 'vtt' | 'chapters' }) => at(id, `/subtitles/${enc(seqId)}?format=${o.format}${o.lang ? `&lang=${enc(o.lang)}` : ''}`),
};
