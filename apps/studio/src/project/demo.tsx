/** Leave to change a site. CUT only reads, until a person says that a site on this computer or their network is a demo it may change. */
import type { Job, Project } from '@cut/core';
import { api } from '../api.ts';
import { checkAddress } from '../lib/address.ts';
import { hostOf } from '../lib/format.ts';
import { useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Checkbox } from '../ui/index.tsx';

const originOf = (url: string): string => { try { return new URL(url).origin; } catch { return ''; } };
export const demoSites = (p: Project): string[] => (Array.isArray(p.settings.demoSites) ? p.settings.demoSites.filter((x): x is string => typeof x === 'string') : []);
export const isDemoSite = (p: Project, url: string): boolean => demoSites(p).includes(originOf(url));
/** A public site is real for somebody else, so it is never offered. */
export const canBeDemo = (url: string): boolean => { const a = checkAddress(url); return a.ok && a.local; };
export function markDemo(d: Project, url: string, on: boolean): void {
  const origin = originOf(url), rest = demoSites(d).filter((x) => x !== origin);
  if (origin && canBeDemo(url)) d.settings.demoSites = on ? [...rest, origin] : rest;
}

/** Starts reading or filming once the mark has reached the server, or the work would begin without it. */
async function again(projectId: string, kind: Job['kind'], url: string): Promise<void> {
  try { await useProject.getState().refresh(); useJobs.getState().put(await (kind === 'recapture' ? api.recapture(projectId) : api.addSite(projectId, url))); }
  catch (e) { toastError(e, kind === 'recapture' ? 'The site was not filmed again.' : 'The site was not read again.'); }
}
export function setDemo(project: Project, url: string, on: boolean, tell = true): void {
  const host = hostOf(url);
  if (!useProject.getState().edit(on ? `Let CUT change ${host}` : `Only read ${host}`, (d) => markDemo(d, url, on)) || !tell) return;
  toast(on ? `CUT may change ${host} from now on.` : `CUT only reads ${host} from now on.`, on ? 'ok' : 'info', on
    ? { detail: 'What its buttons save is saved for real, each time CUT reads or films it. Buttons that delete, pay, send, publish or sign out are still left alone.', action: { label: 'Read it again', run: () => void again(project.id, 'site', url) } } : {});
}

interface Stopped { sentence: string; origin: string; canAllow: boolean }
/** The note about something that did not work because CUT only reads. Null for every other warning, and where a mark would not help. */
export const stoppedIn = (job: Job): Stopped | null => { const s = job.result?.stopped as Partial<Stopped> | undefined; return s && typeof s.sentence === 'string' && typeof s.origin === 'string' && s.canAllow === true && canBeDemo(s.origin) ? (s as Stopped) : null; };

/** Stands beside that note: the mark, and the way to try again with it. */
export function DemoSwitch({ job, origin }: { job: Job; origin: string }) {
  const project = useProject((s) => s.payload?.project), busy = useJobs((s) => Object.values(s.jobs).some((j) => j.projectId === job.projectId && (j.kind === 'site' || j.kind === 'recapture') && ['queued', 'running', 'paused'].includes(j.state)));
  if (!project || project.id !== job.projectId) return null;
  const on = isDemoSite(project, origin), url = project.sites.find((s) => originOf(s.url) === origin)?.url ?? origin;
  return (
    <div className="demo-switch">
      <Checkbox label={`${hostOf(origin)} is a demo CUT may change`} checked={on} onChange={(v) => setDemo(project, url, v, false)} />
      {on && <Button size="sm" disabled={busy} onClick={() => void again(project.id, job.kind, url)}>{job.kind === 'recapture' ? 'Film it again' : 'Read it again'}</Button>}
      <p className="quiet">{on ? 'What its buttons save is saved for real. Buttons that delete, pay, send, publish or sign out are still left alone.' : 'Leave this off for anything with real data in it.'}</p>
    </div>
  );
}
