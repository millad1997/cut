import type { Job } from '@cut/core';
import { useMemo } from 'react';
import { create } from 'zustand';
import { api } from '../api.ts';
import { onReconnect, onServerEvent, useConnection } from './events.ts';
import { toastError } from './ui.ts';

interface JobsState {
  jobs: Record<string, Job>;
  /** Loads current jobs once; the event stream keeps them up to date after that. */
  load(projectId?: string): Promise<void>;
  /** For a job the server returned to a request. The stream may have told more about it by then, and that wins. */
  put(job: Job): void;
  cancel(id: string): Promise<void>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
}

const control = async (run: () => Promise<Job>, doing: string) => {
  try { const j = await run(); if (j?.id) useJobs.getState().put(j); } catch (e) { toastError(e, doing); }
};

export const useJobs = create<JobsState>((set) => ({
  jobs: {},
  async load(projectId) {
    const list = await api.jobs(projectId);
    // The list was drawn up before it arrived. A job that ended in the meantime must not come back to life.
    set((s) => ({ jobs: { ...s.jobs, ...Object.fromEntries(list.filter((j) => !(s.jobs[j.id] && !isActive(s.jobs[j.id]) && isActive(j))).map((j) => [j.id, j])) } }));
  },
  put: (job) => set((s) => (s.jobs[job.id] && useConnection.getState().state === 'live' ? s : { jobs: { ...s.jobs, [job.id]: job } })),
  cancel: (id) => control(() => api.cancelJob(id), 'Could not cancel.'),
  pause: (id) => control(() => api.pauseJob(id), 'Could not pause.'),
  resume: (id) => control(() => api.resumeJob(id), 'Could not resume.'),
}));

onServerEvent((e) => { if (e.type === 'job') useJobs.setState((s) => ({ jobs: { ...s.jobs, [e.job.id]: e.job } })); });
onReconnect(() => { void useJobs.getState().load().catch(() => {}); });

export const isActive = (j: Job): boolean => j.state === 'queued' || j.state === 'running' || j.state === 'paused';

/** Newest first. */
export function useProjectJobs(projectId: string | undefined): Job[] {
  const jobs = useJobs((s) => s.jobs);
  return useMemo(() => Object.values(jobs).filter((j) => j.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [jobs, projectId]);
}

/** Resolves when a job reaches an end state. */
export function waitForJob(id: string): Promise<Job> {
  const ended = (j?: Job) => !!j && !isActive(j);
  const now = useJobs.getState().jobs[id];
  if (ended(now)) return Promise.resolve(now);
  return new Promise((resolve) => {
    const stop = useJobs.subscribe((s) => { const j = s.jobs[id]; if (ended(j)) { stop(); resolve(j); } });
  });
}
