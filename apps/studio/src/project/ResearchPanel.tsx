import type { Job, Project, ResearchSnapshot, Trend } from '@cut/core';
import { ChevronDown, ExternalLink, Lock, LockOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiFailure, type ResearchAction } from '../api.ts';
import { day, dayTime, plural } from '../lib/format.ts';
import { useJobs, waitForJob } from '../state/jobs.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, Note } from '../ui/index.tsx';
import { setBrief } from './brief.ts';
import { addScreenshots, ConfirmScreenshots, ImportDialog, unconfirmed } from './ResearchImport.tsx';
import { WhatIsSent } from './WhatIsSent.tsx';

/** Cached, manual and evergreen material must never read as current, so each mode says what it is. */
const MODE: Record<ResearchSnapshot['mode'], { label: string; note: string; tone: 'ok' | 'warn' | '' }> = {
  live: { label: 'Fresh', note: 'Looked up online for this project.', tone: 'ok' },
  mixed: { label: 'Partly fresh', note: 'Some sources answered; the rest are older copies or notes.', tone: 'warn' },
  cached: { label: 'Older reports', note: 'Nothing current could be read.', tone: 'warn' },
  manual: { label: 'Your notes', note: 'Based only on what you added.', tone: '' },
  evergreen: { label: 'No trend data', note: 'Based on lasting storytelling principles, not on anything current.', tone: '' },
};
/** Nothing found and nobody answering are different news: one is about the topic, the other about the connection. */
export function modeNote(s: Pick<ResearchSnapshot, 'mode' | 'sources'>): string {
  if (s.mode !== 'cached') return MODE[s.mode].note;
  const tried = s.sources.filter((x) => ['ok', 'empty', 'blocked', 'error'].includes(x.status) || (x.status === 'cached' && x.retrievedAt)), answered = tried.filter((x) => x.status === 'ok' || x.status === 'empty');
  const what = !tried.length || !answered.length ? 'No source could be read' : answered.length === tried.length ? 'The sources answered, but had nothing recent on this topic' : 'Some sources could not be read, and the others had nothing recent on this topic';
  return `${what}. Only older reports are shown, and they do not describe today.`;
}
const SOURCE = { ok: 'Read', cached: 'Saved copy', empty: 'Nothing found', blocked: 'Not reachable', error: 'Failed', 'needs-key': 'Needs a key', manual: 'Added by you', skipped: 'Skipped' } as const;
const DIRECTION = { rising: 'Rising', fading: 'Fading', steady: 'Steady', unknown: 'Growth unknown' } as const;
export const researchOn = (p: Project): boolean => p.settings.research === 'on' && !p.brief.confidential;
/** Measured: packages/research/NOTES.md. */
export const DOWNLOADS = 'The first check downloads about 250 MB of public news data, which all projects share. Later checks need far less.';
export const SENDS = 'Only everyday words from the topic, and the country if you set one, are sent to public sources. Names, addresses, footage and transcripts never are.';
const web = (u: string | null | undefined): u is string => !!u && /^https?:\/\//.test(u);
const Out = ({ href, children }: { href: string; children: string }) => <a className="link" href={href} target="_blank" rel="noreferrer noopener">{children}<ExternalLink size={11} aria-label="opens in a new tab" /></a>;

export function ResearchPanel({ project, jobs }: { project: Project; jobs: Job[] }) {
  const [open, setOpen] = useState(() => localStorage.getItem('cut.why') === '1');
  const [snap, setSnap] = useState<ResearchSnapshot | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const running = jobs.find((j) => j.kind === 'research');
  const stamp = project.research?.retrievedAt;
  const load = useCallback(async () => {
    try { setSnap(await api.research(project.id)); setError(''); }
    catch (e) { if (e instanceof ApiFailure && e.status === 404) { setSnap(null); setError(''); } else setError(e instanceof Error ? e.message : String(e)); }
  }, [project.id]);
  useEffect(() => { void load(); }, [load, stamp, project.research?.frozen]);

  const act = async (request: ResearchAction, failed: string) => {
    try { const job = await api.startResearch(project.id, request); useJobs.getState().put(job); const end = await waitForJob(job.id); await load(); if (end.state === 'failed') toast(end.error?.message ?? failed, 'error', { detail: end.error?.hint }); }
    catch (e) { toastError(e, failed); }
  };
  const secret = project.brief.confidential, on = researchOn(project);
  const mode = snap ? MODE[snap.mode] : null;
  const waiting = snap && !secret ? unconfirmed(snap).length : 0;
  const pictures = async (list: string[], platform?: string) => { setOpen(true); try { await addScreenshots(project.id, list, platform); } catch (e) { toastError(e, 'Your screenshots were not added.'); } await load(); };
  const toggle = () => { localStorage.setItem('cut.why', open ? '0' : '1'); setOpen(!open); };

  return (
    <section className="why" aria-labelledby="why-title">
      <header className="section-head">
        <h2 id="why-title"><button type="button" aria-expanded={open} onClick={toggle}><ChevronDown size={16} style={{ transform: open ? undefined : 'rotate(-90deg)' }} />Why this cut?</button></h2>
        <Mode secret={secret} on={on} snap={snap} />
        {waiting > 0 && !open && <button type="button" className="link" onClick={toggle}>{plural(waiting, 'screenshot')} to check</button>}
        <span className="spacer" />
        {!secret && open && (
          <>
            {snap && <Button size="sm" tone="plain" title={snap.frozen ? 'Allow new research to replace this' : 'Keep exactly this research, so the same edit can be made again'} onClick={() => void act({ action: snap.frozen ? 'unfreeze' : 'freeze' }, 'That did not work.')}>{snap.frozen ? <LockOpen size={13} /> : <Lock size={13} />}{snap.frozen ? 'Unfreeze' : 'Freeze'}</Button>}
            <Button size="sm" tone="plain" disabled={snap?.frozen} title={snap?.frozen ? 'Unfreeze first' : undefined} onClick={() => setImporting(true)}>Add your own</Button>
          </>
        )}
        {!secret && <Button size="sm" busy={!!running} disabled={snap?.frozen} title={snap?.frozen ? 'Unfreeze first' : 'Sends only everyday words from the topic to public sources'} onClick={() => { if (!on && !open) toggle(); else void act({ action: 'now' }, 'Research could not start.'); }}>{!running && <RefreshCw size={13} />}Research now</Button>}
      </header>
      {open && (
        <div className="why-body">
          {error && <Note tone="warn" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Note>}
          {secret && <div className="empty"><p>This project is confidential, so CUT looks nothing up. Cuts follow lasting storytelling principles.</p><Button size="sm" onClick={() => setBrief('Allow research', { confidential: false })}>Allow research</Button></div>}
          {!secret && snap === null && <div className="empty"><p>{on ? 'No research yet.' : 'Research is off until you turn it on. Cuts then follow lasting storytelling principles.'} <b>Research now</b> looks up what is moving in this topic, and again when you make cuts later. {SENDS} {DOWNLOADS}</p></div>}
          {!secret && snap && <ConfirmScreenshots project={project} snapshot={snap} onChanged={setSnap} />}
          {!secret && !snap?.frozen && <WhatIsSent project={project} />}
          {!secret && snap && <Snapshot s={snap} note={modeNote(snap)} />}
          {!secret && <p className="why-foot">{on && <button type="button" className="link" onClick={() => void act({ action: 'off' }, 'Research was not turned off.')}>Stop researching for this project</button>}<button type="button" className="link" onClick={() => setBrief('Mark as confidential', { confidential: true })}>Mark this project as confidential</button></p>}
        </div>
      )}
      {importing && <ImportDialog project={project} onClose={() => setImporting(false)} onImport={(r) => { setOpen(true); void act(r, 'Your notes were not added.'); }} onPictures={(l, p) => void pictures(l, p)} />}
    </section>
  );
}

/** Always there, so nobody has to guess whether an edit rests on something current. */
function Mode({ secret, on, snap }: { secret: boolean; on: boolean; snap: ResearchSnapshot | null | undefined }) {
  if (snap === undefined && !secret) return null;
  if (secret) return <><span className="tag">Off</span><span className="quiet">Confidential project, nothing is looked up</span></>;
  if (!snap) return <><span className="tag">{on ? 'Nothing yet' : 'Off'}</span><span className="quiet">Cuts follow lasting principles</span></>;
  const mode = MODE[snap.mode];
  return <><span className={cx('tag', mode.tone)}>{mode.label}</span><span className="quiet">{dayTime(snap.retrievedAt)}{snap.frozen ? ', frozen' : on ? '' : ', not refreshed by itself'}</span></>;
}

function Snapshot({ s, note }: { s: ResearchSnapshot; note: string }) {
  const trend = (id?: string) => s.trends.find((t) => t.id === id);
  const byDecision = { applied: 0, rejected: 1, considered: 2 };
  const trends = [...s.trends].sort((a, b) => byDecision[a.decision] - byDecision[b.decision]);
  // Some sources exist only inside an app. They are instructions for the user, not something CUT read.
  const byHand = s.sources.filter((x) => x.status === 'manual' && !x.retrievedAt), read = s.sources.filter((x) => !byHand.includes(x));
  return (
    <>
      <p className="why-note">{note}</p>
      <div className="why-grid">
        <div>
          <h3>What changed in the edit</h3>
          {s.why.length ? <ul className="reasons">{s.why.map((w, i) => { const t = trend(w.trendId), e = s.evergreen.find((x) => x.id === w.evergreenId); return <li key={i}><b>{w.choice}</b><p>{w.because}</p>{(t || e) && <small>{t ? `From “${t.name}”` : <>From a lasting principle{web(e!.url) && <>, <Out href={e!.url}>source</Out></>}</>}</small>}</li>; })}</ul> : <p className="quiet">Nothing was changed because of this research.</p>}
        </div>
        <div>
          <h3>What CUT looked at</h3>
          {trends.map((t) => <TrendRow key={t.id} t={t} s={s} />)}
          {!s.trends.length && <p className="quiet">No trend had enough evidence to describe.</p>}
        </div>
        <div>
          <h3>Sources</h3>
          <ul className="sources">{read.map((x) => <SourceRow key={x.id} x={x} />)}</ul>
          {byHand.length > 0 && <details className="weak"><summary>{plural(byHand.length, 'source')} you can add yourself</summary><ul className="sources">{byHand.map((x) => <SourceRow key={x.id} x={x} />)}</ul></details>}
          <h3>What was sent for this</h3>
          <p className="why-sent">{s.query.terms.length ? s.query.terms.map((t) => <code key={t}>{t}</code>) : 'Nothing left this computer.'}</p>
        </div>
      </div>
      {s.limitations.length > 0 && <details className="weak"><summary>{plural(s.limitations.length, 'limitation')}</summary><ul>{s.limitations.map((l) => <li key={l}><span>{l}</span></li>)}</ul></details>}
    </>
  );
}

function SourceRow({ x }: { x: ResearchSnapshot['sources'][number] }) {
  return <li className={x.status}><span>{web(x.url) ? <Out href={x.url}>{x.name}</Out> : x.name}</span><em>{x.retrievedAt || !['manual', 'cached'].includes(x.status) ? SOURCE[x.status] : x.status === 'cached' ? 'Not opened' : ''}</em><p>{[x.note.replace(/\.$/, ''), x.covers && `Covers ${x.covers}`, x.retrievedAt && `Read ${day(x.retrievedAt)}`].filter(Boolean).join('. ')}.</p></li>;
}

function TrendRow({ t, s }: { t: Trend; s: ResearchSnapshot }) {
  const seen = s.observations.filter((o) => t.observationIds.includes(o.id));
  const names: Record<string, string> = { tiktok: 'TikTok', reels: 'Instagram Reels', shorts: 'YouTube Shorts', web: 'Web', news: 'News', search: 'Search' };
  const sentence = (x: string) => `${x.charAt(0).toUpperCase()}${x.slice(1).replace(/\.$/, '')}.`;
  const facts = [t.platforms.map((x) => names[x] ?? x).join(', '), DIRECTION[t.direction], t.creators === null ? 'Creator count unknown' : plural(t.creators, 'creator'), t.popularity, t.choice && t.fitWhy].filter((x): x is string => !!x).map(sentence).join(' ');
  return (
    <details className={cx('trend', t.decision)}>
      <summary><b>{t.name}</b><em>{t.decision === 'rejected' ? 'Turned down' : t.decision === 'applied' ? 'Used' : 'Considered'}</em><p>{t.choice || t.fitWhy}</p></summary>
      <p>{t.idea}</p><p className="quiet">{facts}</p>
      <ul>{seen.map((o) => <li key={o.id}>{web(o.url) ? <Out href={o.url}>{o.title}</Out> : o.title}<small>{[o.creator, o.publishedAt ? `published ${day(o.publishedAt)}` : 'publication date unknown', o.basis === 'inspected' ? 'looked at directly' : 'described by someone else', o.sponsorship === 'paid' && 'paid'].filter(Boolean).join(', ')}</small>{o.metrics.length > 0 && <small>{o.metrics.map((m) => `${m.name} ${m.value.toLocaleString()}${/^[%£$€]$/.test(m.unit) ? m.unit : m.unit && ` ${m.unit}`}`).join(', ')}</small>}</li>)}</ul>
    </details>
  );
}
