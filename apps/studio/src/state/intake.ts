/** Getting material into a project: a website address, dropped files, or paths on this computer. */
import type { Job } from '@cut/core';
import { create } from 'zustand';
import { api, ApiFailure } from '../api.ts';
import type { Picked } from '../lib/files.ts';
import { baseName, hostOf, plural } from '../lib/format.ts';
import { navigate, to } from '../router.ts';
import { useJobs } from './jobs.ts';
import { toast, toastError } from './ui.ts';

interface Upload { id: number; projectId: string; label: string; sent: number; total: number; cancel(): void }
export const useUploads = create<{ uploads: Upload[] }>(() => ({ uploads: [] }));
let nextUpload = 1;

async function uploadTo(projectId: string, files: File[]): Promise<Job | null> {
  const id = nextUpload++, stop = new AbortController();
  const total = files.reduce((n, f) => n + f.size, 0);
  const row: Upload = { id, projectId, label: files.length === 1 ? files[0].name : plural(files.length, 'file'), sent: 0, total, cancel: () => stop.abort() };
  useUploads.setState((s) => ({ uploads: [...s.uploads, row] }));
  try {
    const job = await api.upload(projectId, files, { signal: stop.signal, onProgress: (sent, all) => useUploads.setState((s) => ({ uploads: s.uploads.map((u) => (u.id === id ? { ...u, sent, total: all } : u)) })) });
    useJobs.getState().put(job);
    return job;
  } catch (e) { toastError(e, 'The footage was not added.'); return null; }
  finally { useUploads.setState((s) => ({ uploads: s.uploads.filter((u) => u.id !== id) })); }
}

export interface Material { url?: string; picked?: Picked; paths?: string[] }

/** Starts every kind of material that was given. Each one works, or fails with its own message, independently. */
export async function addMaterial(projectId: string, m: Material): Promise<void> {
  const work: Promise<unknown>[] = [];
  const job = (run: Promise<Job>, doing: string) => run.then((j) => useJobs.getState().put(j)).catch((e) => toastError(e, doing));
  if (m.url) work.push(job(api.addSite(projectId, m.url), 'The website was not added.'));
  if (m.paths?.length) work.push(job(api.addPaths(projectId, m.paths), 'The footage was not added.'));
  if (m.picked) {
    const { media, skipped, cuts } = m.picked;
    if (cuts) void openCuts(cuts, false);
    if (skipped.length) toast(`Left out ${skipped.length === 1 ? skipped[0] : plural(skipped.length, 'file')}: not video, sound or pictures.`, 'warn');
    if (media.length) work.push(uploadTo(projectId, media));
  }
  await Promise.all(work);
}

const nameFor = (m: Material): string => {
  if (m.url) return hostOf(m.url);
  const first = m.picked?.folder ?? m.picked?.media[0]?.name ?? (m.paths?.[0] ? baseName(m.paths[0]) : '');
  return first.replace(/\.[a-z0-9]{2,4}$/i, '') || 'Untitled';
};

/** Opens exported `.cut` files, each as a project of its own. */
export async function openCuts(files: File[], go = true): Promise<boolean> {
  let last: string | null = null;
  for (const f of files) {
    const id = nextUpload++, stop = new AbortController();
    useUploads.setState((s) => ({ uploads: [...s.uploads, { id, projectId: '', label: f.name, sent: 0, total: f.size, cancel: () => stop.abort() }] }));
    try {
      const { project, missing } = await api.openCut(f, { signal: stop.signal, onProgress: (sent, total) => useUploads.setState((s) => ({ uploads: s.uploads.map((u) => (u.id === id ? { ...u, sent, total } : u)) })) });
      last = project.id;
      const lost = missing.map((a) => project.assets[a]?.name).filter(Boolean);
      const detail = lost.length ? `${lost.length === 1 ? `The recording “${lost[0]}” is` : `${lost.length} recordings are`} not in the file. Link ${lost.length === 1 ? 'it' : 'them'} in the project to see and export those shots.` : undefined;
      toast(`Opened ${project.name}.`, lost.length ? 'warn' : 'ok', { ...(detail && { detail, ms: 10_000 }), ...(!(go && files.length === 1) && { action: { label: 'Show', run: () => navigate(to.project(project.id)) } }) });
    } catch (e) { if (!stop.signal.aborted) toastError(e, `${f.name} was not opened.`); }
    finally { useUploads.setState((s) => ({ uploads: s.uploads.filter((u) => u.id !== id) })); }
  }
  if (last && go && files.length === 1) navigate(to.project(last));
  return last !== null;
}

/** One action from the home screen: makes the project, opens it, and starts on the material. */
export async function startProject(m: Material): Promise<boolean> {
  if (m.picked?.cuts && !m.picked.media.length && !m.url) return openCuts(m.picked.cuts);
  if (m.picked && !m.picked.media.length && !m.url) {
    toast('There is no video, sound or picture in that.', 'warn', { detail: 'CUT reads MP4, MOV, MKV, WebM, WAV, MP3, M4A, PNG, JPEG and most other common formats.' });
    return false;
  }
  try {
    const { project } = await api.createProject(nameFor(m));
    navigate(to.project(project.id));
    void addMaterial(project.id, m);
    return true;
  } catch (e) {
    toastError(e, e instanceof ApiFailure && e.offline ? undefined : 'The project was not started.');
    return false;
  }
}
