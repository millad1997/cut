import { create } from 'zustand';
import { api, type Live } from '../api.ts';
import { onReconnect, onServerEvent } from './events.ts';

interface LivesState { byProject: Record<string, Live[]>; load(projectId: string): Promise<void>; drop(projectId: string, liveId: string): void }
/** Live versions of the open projects, newest first. */
export const useLives = create<LivesState>((set) => ({
  byProject: {},
  async load(projectId) { const list = await api.lives(projectId); set((s) => ({ byProject: { ...s.byProject, [projectId]: list } })); },
  drop: (projectId, liveId) => set((s) => ({ byProject: { ...s.byProject, [projectId]: (s.byProject[projectId] ?? []).filter((l) => l.id !== liveId) } })),
}));
const again = (id: string) => void useLives.getState().load(id).catch(() => {});
onServerEvent((e) => { if (e.type === 'job' && e.job.kind === 'live' && e.job.state === 'done' && e.job.projectId && useLives.getState().byProject[e.job.projectId]) again(e.job.projectId); });
onReconnect(() => { for (const id of Object.keys(useLives.getState().byProject)) again(id); });
