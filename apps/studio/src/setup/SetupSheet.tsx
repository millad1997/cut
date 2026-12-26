import type { Capability, Health } from '@cut/core';
import { Check, CircleAlert, CircleDashed, Copy, Download, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type ModelInfo } from '../api.ts';
import { bytes, plural } from '../lib/format.ts';
import { copyText } from '../project/Results.tsx';
import { useConnection } from '../state/events.ts';
import { isActive, useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, cx, Dialog, Note, ProgressBar } from '../ui/index.tsx';
import './setup.css';

const ICON = { ready: Check, missing: CircleAlert, optional: CircleDashed, blocked: TriangleAlert } as const;
const ORDER = { missing: 0, blocked: 1, ready: 2, optional: 3 } as const;
const PLATFORM: Record<string, string> = { darwin: 'macOS', linux: 'Linux' };
const ARCH: Record<string, string> = { arm64: 'Apple Silicon or ARM', x64: 'Intel or AMD' };

/** What works on this computer, what does not, and the one thing to do about it. */
export function SetupSheet({ onClose }: { onClose(): void }) {
  const [health, setHealth] = useState<Health | null>(null), [models, setModels] = useState<ModelInfo[] | null>(null), [error, setError] = useState('');
  const connection = useConnection((s) => s.state);
  const jobs = useJobs((s) => s.jobs);
  const downloads = useMemo(() => Object.values(jobs).filter((j) => j.kind === 'model' && isActive(j)), [jobs]);
  const load = useCallback(async () => {
    const [h, m] = await Promise.allSettled([api.health(), api.models()]);
    if (h.status === 'fulfilled') { setHealth(h.value); setError(''); } else setError(h.reason instanceof Error ? h.reason.message : String(h.reason));
    if (m.status === 'fulfilled') setModels(m.value);
  }, []);
  useEffect(() => { void load(); }, [load, connection, downloads.length]);
  const get = async (id: string) => { try { useJobs.getState().put(await api.downloadModel(id)); } catch (e) { toastError(e, 'The download did not start.'); } };
  const jobFor = (id: string) => downloads.find((j) => j.input.modelId === id);
  const newProjects = async (on: boolean) => { try { const c = await api.researchNewProjects(on); setHealth((h) => h && { ...h, capabilities: h.capabilities.map((x) => (x.id === c.id ? c : x)) }); } catch (e) { toastError(e, 'That was not changed.'); } };
  // These jobs belong to no project, so nowhere else would say that one failed.
  const failedFor = (id: string) => { const last = Object.values(jobs).filter((j) => j.kind === 'model' && j.input.modelId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; return last?.state === 'failed' ? last.error : undefined; };

  // Health repeats each model as a capability; the list below has more detail and the download buttons.
  const caps = [...(health?.capabilities ?? [])].filter((c) => !models || !c.id.startsWith('model:')).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const missing = [...caps.filter((c) => c.status === 'missing' || c.status === 'blocked'), ...(models ?? []).filter((m) => m.state !== 'ready' && m.state !== 'downloading' && !m.optional)];
  const sends = caps.filter((c) => !c.local && c.status === 'ready');
  return (
    <Dialog sheet width={520} title="Setup" onClose={onClose}>
      {error && <Note tone="error" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}<small>Start it with ./cut in the CUT folder.</small></Note>}
      {!health && !error && <div className="skeleton" style={{ height: 280 }} />}
      {health && (
        <>
          <p className="setup-lead">{missing.length ? `${plural(missing.length, 'thing')} ${missing.length === 1 ? 'needs' : 'need'} attention. Everything else is ready.` : 'Everything needed to make videos is ready.'} {sends.length ? `${sends.map((c) => c.label).join(' and ')} ${sends.length === 1 ? 'sends' : 'send'} data off this computer; the rest stays here.` : 'Your footage, sites and projects stay on this computer.'}</p>
          <ul className="caps">{caps.map((c) => <Cap key={c.id} c={c} job={jobFor(c.fix?.value ?? c.id)?.progress} onGet={(id) => void get(id)}>{c.id === 'research' && <Checkbox label="Check trends for projects I make from now on" checked={c.status === 'ready'} onChange={(on) => void newProjects(on)} />}</Cap>)}</ul>
          {!!models?.length && (
            <>
              <h3>Models</h3>
              <ul className="caps">
                {models.map((m) => { const j = jobFor(m.id), failed = m.state === 'ready' ? undefined : failedFor(m.id), doing = j?.stages.findLast((s) => s.state === 'running'); return (
                  <li key={m.id} className={m.state === 'ready' ? 'ready' : j ? 'getting' : m.optional ? 'optional' : 'missing'}>
                    {m.state === 'ready' ? <Check size={15} aria-label="Installed" /> : j ? <Download size={15} aria-label="Downloading" /> : m.optional ? <CircleDashed size={15} aria-label="Optional, not installed" /> : <CircleAlert size={15} aria-label="Needed, not installed" />}
                    <div><b>{m.label}</b><p>{[m.purpose, !j && m.detail].filter(Boolean).join(' ')}</p>{j && <><p className="quiet">{doing?.detail ?? doing?.label ?? 'Waiting its turn'}</p><ProgressBar value={j.progress} label={`Downloading ${m.label}`} /></>}{failed && !j && <p className="setup-failed" role="alert">{failed.message}{failed.hint && ` ${failed.hint}`}</p>}</div>
                    {m.state === 'ready' ? <span className="mono quiet">{m.bytes ? bytes(m.bytes) : ''}</span> : j ? <Button size="sm" tone="plain" aria-label={`Stop downloading ${m.label}`} onClick={() => void useJobs.getState().cancel(j.id)}>Stop</Button> : <Button size="sm" aria-label={`Download ${m.label}${m.bytes ? `, ${bytes(m.bytes)}` : ''}`} onClick={() => void get(m.id)}><Download size={13} />{m.bytes ? bytes(m.bytes) : 'Download'}</Button>}
                  </li>
                ); })}
              </ul>
            </>
          )}
          <dl className="setup-about">
            <div><dt>Projects folder</dt><dd className="mono">{health.dataDir}</dd></div>
            <div><dt>Computer</dt><dd>{PLATFORM[health.platform] ?? health.platform}, {ARCH[health.arch] ?? health.arch}</dd></div>
            <div><dt>CUT</dt><dd className="mono">{health.version}</dd></div>
          </dl>
        </>
      )}
    </Dialog>
  );
}

function Cap({ c, job, onGet, children }: { c: Capability; job?: number | null; onGet(id: string): void; children?: ReactNode }) {
  const Icon = ICON[c.status];
  return (
    <li className={cx(c.status)}>
      <Icon size={15} aria-label={{ ready: 'Ready', missing: 'Missing', optional: 'Optional', blocked: 'Blocked' }[c.status]} />
      <div>
        <b>{c.label}</b>{!c.local && <span className="tag warn">Uses the internet</span>}
        <p>{c.detail}</p>
        {c.status !== 'ready' && c.fix?.action === 'command' && <p className="command"><code>{c.fix.value}</code><Button size="sm" onClick={() => void copyText(c.fix!.value, 'command')}><Copy size={12} />Copy</Button></p>}
        {c.status !== 'ready' && c.fix?.action === 'key' && <p className="quiet">Set <code>{c.fix.value}</code> before starting CUT to turn this on.</p>}
        {job !== undefined && <ProgressBar value={job} label={`Downloading ${c.label}`} />}
        {children}
      </div>
      {c.status !== 'ready' && c.fix?.action === 'download' && <Button size="sm" busy={job !== undefined} onClick={() => onGet(c.fix!.value)}>{c.fix.label}{c.fix.bytes ? ` (${bytes(c.fix.bytes)})` : ''}</Button>}
    </li>
  );
}
