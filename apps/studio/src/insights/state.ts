/** Posts, readings and lessons, shared by the pages and the editor's retention lane. */
import type { Brief, Platform, Project } from '@cut/core';
import type { ImportOptions } from '@cut/insights/import.ts';
import type { Drop } from '@cut/insights/drops.ts';
import type { PostRecord } from '@cut/insights/types.ts';
import type { AlternateMade, InsightsState, PostedEdit } from '@cut/insights/wire.ts';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { api } from '../api.ts';
import { onReconnect } from '../state/events.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { insightsApi } from './api.ts';

/** Which dialog is open. Only one at a time, wherever it was opened from. */
export type Sheet =
  | { kind: 'numbers'; postId?: string; projectId?: string; mode?: 'file' | 'paste' | 'type' }
  | { kind: 'curve'; postId?: string; cutId?: string; projectId?: string; text?: string; name?: string }
  | { kind: 'post'; postId?: string; projectId?: string; cutId?: string }
  | { kind: 'attach'; postId: string }
  | { kind: 'trial'; projectId: string }
  | { kind: 'versions'; projectId: string; cutId: string; /** Set right after it was made: the proof that nothing else changed. */ made?: AlternateMade['verified'] };

interface Store {
  data: InsightsState | null; error: string | null;
  sheet: Sheet | null; open(sheet: Sheet | null): void;
  /** What was typed or pasted into the import, kept if the dialog is closed by accident. */
  draft: Partial<ImportOptions> | null; setDraft(d: Partial<ImportOptions> | null): void;
  load(): Promise<void>;
}
export const useInsights = create<Store>((set) => ({
  data: null, error: null, sheet: null, open: (sheet) => set({ sheet }), draft: null, setDraft: (draft) => set({ draft }),
  async load() { try { set({ data: await insightsApi.state(), error: null }); } catch (e) { set({ error: e instanceof Error ? e.message : String(e) }); } },
}));
onReconnect(() => { if (useInsights.getState().data || useInsights.getState().error) void useInsights.getState().load(); });

/** Loads once, and again whenever the window comes back to the front, since another tab may have added something. */
export function useInsightsData(): { data: InsightsState | null; error: string | null } {
  const data = useInsights((s) => s.data), error = useInsights((s) => s.error);
  useEffect(() => {
    const load = () => { void useInsights.getState().load(); };
    load();
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return { data, error };
}
/** Runs a change, then shows the result everywhere. Returns null and explains when it failed. */
export async function act<T>(run: () => Promise<T>, failed: string): Promise<T | null> {
  try { const r = await run(); await useInsights.getState().load(); return r; } catch (e) { toastError(e, failed); return null; }
}

export const brandOf = (p: Project | null | undefined): string | null => p?.brand.name || null;
/** The goal of the open project, or the one kept for everything else. */
export function useGoal(projectId?: string | null): { goal: Brief['goal']; set(g: Brief['goal']): void } {
  const project = useProject((s) => (projectId && s.payload?.project.id === projectId ? s.payload.project : null)), kept = useInsights((s) => s.data?.goal ?? 'reach');
  return {
    goal: project?.brief.goal ?? kept,
    set(goal) {
      if (project) { void api.updateProject(project.id, { brief: { goal } }).then(() => useProject.getState().refresh()).catch((e) => toastError(e, 'The goal was not changed.')); return; }
      useInsights.setState((s) => ({ data: s.data && { ...s.data, goal } }));
      insightsApi.setGoal(goal).catch((e) => toastError(e, 'The goal was not changed.'));
    },
  };
}

// ── the edit a post used ──

const loaded = new Map<string, Promise<PostedEdit>>();
interface PostedState { edits: Record<string, PostedEdit | { why: string } | undefined> }
export const usePostedStore = create<PostedState>(() => ({ edits: {} }));
/** Fetched once per version of the post; `key` changes when it is attached to something else or the project moves on. */
export function usePosted(record: PostRecord | null | undefined, rev = 0): PostedEdit | { why: string } | null {
  const post = record?.post, key = post?.creative ? `${post.id}|${post.creative.hash}|${rev}` : '';
  useEffect(() => {
    if (!key || !post || loaded.has(key)) return;
    const p = insightsApi.posted(post.id);
    loaded.set(key, p);
    p.then((edit) => usePostedStore.setState((s) => ({ edits: { ...s.edits, [key]: edit } })), (e: Error) => { loaded.delete(key); usePostedStore.setState((s) => ({ edits: { ...s.edits, [key]: { why: e.message } } })); });
  }, [key]);
  return usePostedStore((s) => (key ? s.edits[key] ?? null : null));
}

export interface Seen { drop: Drop; record: PostRecord; curveId: string }
/** A copied project keeps the ids of its cuts, so the project matters too wherever it is known. */
export const recordsOfCut = (data: InsightsState | null, cutId: string | null | undefined, projectId?: string | null): PostRecord[] => (cutId ? (data?.records ?? []).filter((r) => r.post.cutId === cutId && (!projectId || r.post.projectId === projectId)) : []);
export function useRecord(postId: string | undefined): PostRecord | null { const data = useInsights((s) => s.data); return useMemo(() => data?.records.find((r) => r.post.id === postId) ?? null, [data, postId]); }
export const guessPlatform = (d: string | undefined): Platform | undefined => (d === 'tiktok' || d === 'reels' || d === 'shorts' ? d : undefined);
