/**
 * Leave to change a site. CUT only reads, until a person says that a site on this computer or their network is a demo it may change. The
 * server keeps that apart from the project, so undo, an older version or a copy never brings it back.
 */
import type { Job, Project } from '@cut/core';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { api } from '../api.ts';
import { checkAddress } from '../lib/address.ts';
import { hostOf } from '../lib/format.ts';
import { onReconnect, onServerEvent } from '../state/events.ts';
import { useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Checkbox } from '../ui/index.tsx';

const originOf = (url: string): string => { try { return new URL(url).origin; } catch { return ''; } };
/** A public site is real for somebody else, so it is never offered. */
export const canBeDemo = (url: string): boolean => { const a = checkAddress(url); return a.ok && a.local; };
export const isDemoSite = (marked: string[], url: string): boolean => marked.includes(originOf(url));
/** What a person has to know before they allow it. CUT can only go by what a button says of itself. */
export const RISK = 'CUT avoids buttons it recognises as delete, pay, send, publish or sign out, but it can miss some. Mark only sites whose data you can lose.';

export const useDemos = create<{ byProject: Record<string, string[]> }>(() => ({ byProject: {} }));
const put = (id: string, list: string[]) => useDemos.setState((s) => ({ byProject: { ...s.byProject, [id]: list } }));
const load = (id: string) => void api.demoSites(id).then((r) => put(id, r.demoSites)).catch(() => { /* shown as only read until the server answers again */ });
onServerEvent((e) => { if (e.type === 'demo-sites') put(e.projectId, e.demoSites); });
onReconnect(() => { for (const id of Object.keys(useDemos.getState().byProject)) load(id); });
const NONE: string[] = [];
/** Origins CUT may change for this project. */
export function useDemoSites(projectId: string): string[] {
  useEffect(() => { load(projectId); }, [projectId]);
  return useDemos((s) => s.byProject[projectId]) ?? NONE;
}

async function again(projectId: string, kind: Job['kind'], url: string): Promise<void> {
  try { useJobs.getState().put(await (kind === 'recapture' ? api.recapture(projectId) : api.addSite(projectId, url))); }
  catch (e) { toastError(e, kind === 'recapture' ? 'The site was not filmed again.' : 'The site was not read again.'); }
}
/** Gives or takes back the permission. Nothing is said before the server has answered, and it answers only when no work goes on with a permission that was taken back. */
export async function setDemo(projectId: string, url: string, on: boolean, tell = true): Promise<boolean> {
  const host = hostOf(url);
  try {
    const r = await api.allowDemo(projectId, url, on);
    put(projectId, r.demoSites);
    if (on && tell) toast(`CUT may change ${host} from now on.`, 'ok', { detail: `What its buttons save is saved for real, each time CUT reads or films it. ${RISK}`, ms: 12_000, action: { label: 'Read it again', run: () => void again(projectId, 'site', url) } });
    if (!on && (tell || r.stopped)) toast(`CUT only reads ${host} from now on.`, 'info', r.stopped ? { detail: r.stopped === 1 ? 'The work on it that was under way was stopped.' : `${r.stopped} jobs that were working on it were stopped.` } : {});
    return true;
  } catch (e) { load(projectId); toastError(e); return false; }
}

interface Stopped { sentence: string; origin: string; canAllow: boolean }
/** The note about something that did not work because CUT only reads. Null for every other warning, and where a mark would not help. */
export const stoppedIn = (job: Job): Stopped | null => { const s = job.result?.stopped as Partial<Stopped> | undefined; return s && typeof s.sentence === 'string' && typeof s.origin === 'string' && s.canAllow === true && canBeDemo(s.origin) ? (s as Stopped) : null; };

/** Stands beside that note: the mark, and the way to try again with it. */
export function DemoSwitch({ job, origin }: { job: Job; origin: string }) {
  const project = useProject((s) => s.payload?.project);
  return project && project.id === job.projectId ? <Switch project={project} job={job} origin={origin} /> : null;
}
function Switch({ project, job, origin }: { project: Project; job: Job; origin: string }) {
  const marked = useDemoSites(project.id), [changing, setChanging] = useState(false), busy = useJobs((s) => Object.values(s.jobs).some((j) => j.projectId === project.id && (j.kind === 'site' || j.kind === 'recapture') && ['queued', 'running', 'paused'].includes(j.state)));
  const on = isDemoSite(marked, origin), url = project.sites.find((s) => originOf(s.url) === origin)?.url ?? origin;
  const change = async (v: boolean) => { setChanging(true); await setDemo(project.id, url, v, false); setChanging(false); };
  return (
    <div className="demo-switch">
      <Checkbox label={`${hostOf(origin)} is a demo CUT may change`} checked={on} disabled={changing} onChange={(v) => void change(v)} />
      {on && <Button size="sm" disabled={busy || changing} onClick={() => void again(project.id, job.kind, url)}>{job.kind === 'recapture' ? 'Film it again' : 'Read it again'}</Button>}
      <p className="quiet">{on ? `What its buttons save is saved for real. ${RISK}` : RISK}</p>
    </div>
  );
}
