import type { Job, JobStage } from '@cut/core';
import { AlertTriangle, CircleAlert, Pause, Play, RotateCcw, X } from 'lucide-react';
import { create } from 'zustand';
import { isActive, useJobs } from '../state/jobs.ts';
import { Button, cx, IconButton, ProgressBar } from '../ui/index.tsx';
import { DemoSwitch, stoppedIn } from './demo.tsx';

const HIDE_KEY = 'cut.jobs.dismissed';
const useSeen = create<{ ids: string[] }>(() => ({ ids: JSON.parse(sessionStorage.getItem(HIDE_KEY) ?? '[]') as string[] }));
/** For a job somebody has read the outcome of: here, or in the window that started it. */
export function markJobSeen(id: string): void { const ids = [...useSeen.getState().ids.filter((x) => x !== id), id].slice(-100); sessionStorage.setItem(HIDE_KEY, JSON.stringify(ids)); useSeen.setState({ ids }); }

const warningsOf = (j: Job): string[] => (Array.isArray(j.result?.warnings) ? (j.result.warnings as unknown[]).filter((w): w is string => typeof w === 'string') : []);
/** Finished work speaks through its results; only unfinished, failed or qualified jobs stay listed. */
const worthShowing = (j: Job, seen: string[]) => !seen.includes(j.id) && (isActive(j) || j.state === 'interrupted' || ((j.state === 'failed' || warningsOf(j).length > 0) && Date.now() - Date.parse(j.finishedAt ?? j.createdAt) < 86_400_000));

export function JobList({ jobs }: { jobs: Job[] }) {
  const seen = useSeen((s) => s.ids), shown = jobs.filter((j) => worthShowing(j, seen)).sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || a.createdAt.localeCompare(b.createdAt));
  if (!shown.length) return null;
  return <section className="jobs" aria-label="Work in progress">{shown.map((j) => <JobRow key={j.id} job={j} onDismiss={() => markJobSeen(j.id)} />)}</section>;
}

const eta = (sec: number): string => (sec < 60 ? 'under a minute left' : sec < 5400 ? `about ${Math.round(sec / 60)} min left` : `about ${(sec / 3600).toFixed(1)} hours left`);
const STATE: Record<Job['state'], string> = { queued: 'Waiting its turn', running: '', paused: 'Paused', done: 'Done', failed: 'Stopped', cancelled: 'Cancelled', interrupted: 'Interrupted' };

function JobRow({ job, onDismiss }: { job: Job; onDismiss(): void }) {
  const { cancel, pause, resume } = useJobs.getState();
  const active = isActive(job), warnings = warningsOf(job), stopped = stoppedIn(job);
  // A step can have smaller steps running inside it; the later one says more.
  const doing = job.stages.findLast((s) => s.state === 'running');
  const facts = [STATE[job.state], job.state === 'running' && job.progress !== null && `${Math.round(job.progress * 100)}%`, job.state === 'running' && job.etaSec !== undefined && eta(job.etaSec)].filter(Boolean).join(', ');
  const tone = job.kind === 'site' || job.kind === 'recapture' ? 'var(--web)' : job.kind === 'media' || job.kind === 'proxy' ? 'var(--film)' : 'var(--text-1)';
  return (
    <article className={cx('job', job.state)} style={{ '--bar': tone } as React.CSSProperties}>
      <header>
        <h3>{job.title}</h3>
        <span className="mono job-facts" role="status">{facts}</span>
        {job.state === 'running' && job.resumable && <IconButton size="sm" label="Pause" onClick={() => void pause(job.id)}><Pause size={14} /></IconButton>}
        {(job.state === 'paused' || job.state === 'interrupted') && <Button size="sm" onClick={() => void resume(job.id)}><Play size={13} />Resume</Button>}
        {job.state === 'failed' && job.error?.retryable && <Button size="sm" onClick={() => void resume(job.id)}><RotateCcw size={13} />Try again</Button>}
        {active ? <Button size="sm" tone="plain" onClick={() => void cancel(job.id)}>Cancel</Button> : <IconButton size="sm" label="Dismiss" onClick={onDismiss}><X size={14} /></IconButton>}
      </header>
      {active && (job.stages.length ? <Stages stages={job.stages} doing={doing} /> : <ProgressBar value={job.state === 'running' ? job.progress : 0} label={job.title} />)}
      {(job.state === 'failed' || job.state === 'interrupted') && job.error && <p className="job-problem"><CircleAlert size={14} aria-hidden /><span>{job.error.message}{job.error.hint && <> {job.error.hint}</>}</span></p>}
      {!active && warnings.map((w) => <div key={w} className="job-problem warn"><AlertTriangle size={14} aria-hidden /><div><p>{w}</p>{stopped?.sentence === w && <DemoSwitch job={job} origin={stopped.origin} />}</div></div>)}
    </article>
  );
}

/** Few steps are named under the strip. A large batch has too many for that, so it names the one being worked on and lists the rest on demand. */
function Stages({ stages, doing }: { stages: JobStage[]; doing?: JobStage }) {
  const named = stages.length <= 7;
  const ended = stages.filter((s) => s.state !== 'waiting' && s.state !== 'running').length;
  const percent = doing?.progress !== undefined ? ` ${Math.round(doing.progress * 100)}%` : '';
  return (
    <>
      <ol className={cx('stages', !named && 'compact')}>{stages.map((s) => <Stage key={s.id} stage={s} named={named} />)}</ol>
      {named ? doing?.detail && <p className="job-detail">{doing.detail}</p> : (
        <div className="job-detail">
          {doing && <p><b>{doing.label}</b><span className="mono">{percent}</span>{doing.detail && <span className="quiet"> {doing.detail}</span>}</p>}
          <details className="all-steps"><summary>{ended} of {stages.length} steps finished</summary><ul>{stages.map((s) => <li key={s.id} className={s.state}><span>{s.label}</span><em>{STEP[s.state]}{s.state !== 'running' && s.detail ? `, ${s.detail}` : ''}</em></li>)}</ul></details>
        </div>
      )}
    </>
  );
}
const STEP: Record<JobStage['state'], string> = { waiting: 'waiting', running: 'now', done: 'done', skipped: 'skipped', failed: 'failed' };

function Stage({ stage: s, named }: { stage: JobStage; named: boolean }) {
  const value = s.state === 'done' ? 1 : s.state === 'running' ? (s.progress ?? null) : 0;
  return (
    <li className={s.state} title={named ? (s.state === 'skipped' ? s.detail : undefined) : s.label}>
      <ProgressBar value={value} label={s.label} />
      {named && <span className="stage-label">{s.label}{s.state === 'running' && s.progress !== undefined && <span className="mono"> {Math.round(s.progress * 100)}%</span>}{s.state === 'skipped' && <em>{s.detail ?? 'Skipped'}</em>}<span className="sr-only">, {STEP[s.state]}</span></span>}
    </li>
  );
}
