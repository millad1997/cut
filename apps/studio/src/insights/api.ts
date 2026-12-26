/** The local server's routes for posts, readings and the playbook. */
import type { Brief, Job, Platform, Quality } from '@cut/core';
import type { AlternateKind } from '@cut/insights/explain.ts';
import type { ImportOptions } from '@cut/insights/import.ts';
import type { Note, Outcome } from '@cut/insights/playbook.ts';
import type { RetentionOptions } from '@cut/insights/retention.ts';
import type { Bucket, Post, Problem, RetentionCurve } from '@cut/insights/types.ts';
import type { AlternateMade, InsightsState, Levels, PostedEdit, PostedFrom } from '@cut/insights/wire.ts';
import { ApiFailure, OFFLINE_MESSAGE } from '../api.ts';

async function call<T>(method: string, path: string, body?: object): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); } catch { throw new ApiFailure(0, OFFLINE_MESSAGE, 'Start it again with ./cut in the CUT folder. This page reconnects by itself.'); }
  const data = (await res.json().catch(() => undefined)) as (Record<string, unknown> & { error?: string; hint?: string }) | undefined;
  if (!res.ok) throw new ApiFailure(res.status, data?.error ?? `The server refused this (${res.status}).`, data?.hint, data);
  return data as T;
}
const enc = encodeURIComponent, post = (id: string, rest = '') => `/api/insights/posts/${enc(id)}${rest}`, note = (id: string, rest = '') => `/api/insights/notes/${enc(id)}${rest}`;

export interface CommitResult { postsAdded: number; postsUpdated: number; readingsAdded: number; readingsUpdated: number; unchanged: number; postIds: string[]; alreadyImported: boolean }
export type PostChange = Partial<Pick<Post, 'platform' | 'url' | 'externalId' | 'title' | 'brand' | 'audience' | 'durationSec' | 'sponsorship' | 'trial' | 'uploadedAt' | 'uploadedPrecision'>>;
export type CurveRequest = Pick<RetentionOptions, 'text' | 'name' | 'durationSec' | 'takenAt' | 'views' | 'xUnit' | 'yUnit'>;

export const insightsApi = {
  state: () => call<InsightsState>('GET', '/api/insights'),
  setGoal: (goal: Brief['goal']) => call<unknown>('POST', '/api/insights/goal', { goal }),
  import: (o: ImportOptions) => call<CommitResult>('POST', '/api/insights/import', o),
  addPost: (p: PostChange & { platform: Platform }) => call<Post>('POST', '/api/insights/posts', p),
  editPost: (id: string, change: PostChange) => call<Post>('PATCH', post(id), change),
  deletePost: (id: string) => call<unknown>('DELETE', post(id)),
  deleteReading: (id: string) => call<unknown>('DELETE', `/api/insights/readings/${enc(id)}`),
  attach: (id: string, o: { projectId: string; cutId: string; posted: PostedFrom }) => call<Post>('POST', post(id, '/attach'), o),
  detach: (id: string) => call<Post>('POST', post(id, '/detach'), {}),
  posted: (id: string) => call<PostedEdit>('GET', post(id, '/posted')),
  addCurve: (id: string, c: CurveRequest) => call<{ curve: RetentionCurve; problems: Problem[] }>('POST', post(id, '/curve'), c),
  deleteCurve: (id: string) => call<unknown>('DELETE', `/api/insights/curves/${enc(id)}`),
  levels: (projectId: string, sequenceId: string, postId?: string) => call<Levels>('GET', `/api/projects/${enc(projectId)}/insights/levels?seq=${enc(sequenceId)}${postId ? `&post=${enc(postId)}` : ''}`),
  alternate: (projectId: string, o: { cutId: string; kind: AlternateKind; postId?: string; curveId?: string; dropId?: string; variantId?: string; noteId?: string }) => call<AlternateMade>('POST', `/api/projects/${enc(projectId)}/insights/alternate`, o),
  makeVersions: (projectId: string, cutIds: string[], quality: Quality) => call<Job>('POST', `/api/projects/${enc(projectId)}/insights/versions`, { cutIds, quality }),
  settle: (outcomeId: string, o: { original: string; alternate: string; bucket: Bucket }) => call<{ outcome: Outcome; note: Note | null }>('POST', `/api/insights/outcomes/${enc(outcomeId)}/settle`, o),
  addNote: (n: { text: string; scope: Note['scope']; projectId: string | null; brand: string | null; kind?: Note['kind'] }) => call<Note>('POST', '/api/insights/notes', n),
  editNote: (id: string, change: { text?: string; scope?: Note['scope'] }) => call<Note>('PATCH', note(id), change),
  deleteNote: (id: string) => call<unknown>('DELETE', note(id)),
  allow: (id: string, at: { projectId: string | null; brand: string | null }) => call<unknown>('POST', note(id, '/consent'), at),
  disallow: (id: string) => call<unknown>('DELETE', note(id, '/consent')),
  restore: (backup: object) => call<{ posts: number; readings: number; graphs: number }>('POST', '/api/insights/restore', backup),
  reset: () => call<unknown>('POST', '/api/insights/reset', { confirm: 'erase' }),
};
export const EXPORT_URL = '/api/insights/export';
/** A frame of the edit that was posted, even after the cut has changed. */
export const postedStill = (postId: string, frame: number, width: number, version = ''): string => post(postId, `/still?f=${Math.round(frame)}&w=${width}${version && `&v=${version.slice(0, 12)}`}`);
