import type { ExportRecord } from '@cut/core';
import { create } from 'zustand';
import { api } from '../api.ts';
import { onReconnect, onServerEvent } from './events.ts';

interface ExportsState { byProject: Record<string, ExportRecord[]>; load(projectId: string): Promise<void> }

const newestFirst = (list: ExportRecord[]) => list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Finished files, newest first. */
export const useExports = create<ExportsState>((set) => ({
  byProject: {},
  async load(projectId) {
    const list = await api.exports(projectId);
    set((s) => ({ byProject: { ...s.byProject, [projectId]: newestFirst([...list]) } }));
  },
}));

onServerEvent((e) => {
  if (e.type !== 'export') return;
  useExports.setState((s) => {
    const others = (s.byProject[e.projectId] ?? []).filter((x) => x.id !== e.export.id);
    return { byProject: { ...s.byProject, [e.projectId]: newestFirst([e.export, ...others]) } };
  });
});
onReconnect(() => { for (const id of Object.keys(useExports.getState().byProject)) void useExports.getState().load(id).catch(() => {}); });
