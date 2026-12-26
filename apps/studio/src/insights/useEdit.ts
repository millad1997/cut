/** The edit people actually watched, its drops, and pictures of it. */
import { framesToSec, type Cut, type Project } from '@cut/core';
import { findDrops, type DropReport } from '@cut/insights/drops.ts';
import { predictedIssues, type PredictedIssue } from '@cut/insights/explain.ts';
import type { PostRecord, RetentionCurve } from '@cut/insights/types.ts';
import { creativeVersion } from '@cut/insights/version.ts';
import { useDeferredValue, useMemo } from 'react';
import { url } from '../api.ts';
import { useProject } from '../state/project.ts';
import { postedStill } from './api.ts';
import { usePosted } from './state.ts';

export interface Edit { project: Project; cut: Cut; /** False when the cut has been changed since it was posted. */ current: boolean; postId: string | null; hash: string }
export type EditState = { edit: Edit } | { why: string } | null;

/** Projects are replaced, never modified, so a hash stays right for the object it was made from. */
const hashes = new WeakMap<Project, Map<string, string>>();
export function hashOf(p: Project, seqId: string): string {
  let m = hashes.get(p);
  if (!m) hashes.set(p, (m = new Map()));
  let h = m.get(seqId);
  if (h === undefined) m.set(seqId, (h = p.sequences[seqId] ? creativeVersion(p, seqId).hash : ''));
  return h;
}

/** Uses the open project when it still holds exactly what was posted, and the copy kept on disk otherwise. */
export function useEdit(record: PostRecord | null | undefined): EditState {
  const live = useDeferredValue(useProject((s) => s.payload?.project ?? null)), post = record?.post;
  const here = useMemo((): Edit | null => {
    if (!post?.creative || !post.cutId || live?.id !== post.projectId) return null;
    const cut = live!.cuts.find((c) => c.id === post.cutId);
    return cut && hashOf(live!, cut.sequenceId) === post.creative.hash ? { project: live!, cut, current: true, postId: post.id, hash: post.creative.hash } : null;
  }, [live, post]);
  const kept = usePosted(here ? null : record);
  return useMemo(() => {
    if (here) return { edit: here };
    if (!kept || !post?.creative) return null;
    return 'why' in kept ? kept : { edit: { ...kept, postId: post.id, hash: post.creative.hash } };
  }, [here, kept, post]);
}
export const stillOf = (e: Edit, frame: number, width: number): string => (e.postId && !e.current ? postedStill(e.postId, frame, width, e.hash) : url.still(e.project.id, e.cut.sequenceId, frame, width, e.hash.slice(0, 12)));
export const secondsOf = (e: Edit): number => { const s = e.project.sequences[e.cut.sequenceId]; return framesToSec(s.duration, s.fps); };

export function useReport(edit: Edit | null, curve: RetentionCurve | null | undefined): DropReport | null {
  return useMemo(() => (edit && curve ? findDrops(curve, edit.project, edit.cut.sequenceId, { cut: edit.cut }) : null), [edit, curve]);
}
export function useIssues(project: Project | null, sequenceId: string, cut: Cut | null | undefined): PredictedIssue[] {
  const p = useDeferredValue(project);
  return useMemo(() => { if (!p?.sequences[sequenceId]) return []; try { return predictedIssues(p, sequenceId, cut); } catch { return []; } }, [p, sequenceId, cut]);
}
