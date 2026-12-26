import type { Job, Project, ResearchSnapshot, Trend } from '@cut/core';
import { ChevronDown, ExternalLink, Lock, LockOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiFailure, type ResearchAction } from '../api.ts';
import { day, dayTime, plural } from '../lib/format.ts';
import { useJobs, waitForJob } from '../state/jobs.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, Dialog, Field, Note } from '../ui/index.tsx';
import { setBrief } from './BriefFields.tsx';

/** Cached, manual and evergreen material must never read as current, so each mode says what it is. */
const MODE: Record<ResearchSnapshot['mode'], { label: string; note: string; tone: 'ok' | 'warn' | '' }> = {
  live: { label: 'Fresh', note: 'Looked up online for this project.', tone: 'ok' },
  mixed: { label: 'Partly fresh', note: 'Some sources answered; the rest are older copies or notes.', tone: 'warn' },
  cached: { label: 'Older copy', note: 'No source could be reached, so this is a saved copy. It does not describe today.', tone: 'warn' },
  manual: { label: 'Your notes', note: 'Based only on what you added.', tone: '' },
  evergreen: { label: 'No trend data', note: 'Based on lasting storytelling principles, not on anything current.', tone: '' },
};
const SOURCE = { ok: 'Read', cached: 'Saved copy', empty: 'Nothing found', blocked: 'Not reachable', error: 'Failed', 'needs-key': 'Needs a key', manual: 'Added by you', skipped: 'Skipped' } as const;
const DIRECTION = { rising: 'Rising', fading: 'Fading', steady: 'Steady', unknown: 'Growth unknown' } as const;
export const researchOn = (p: Project): boolean => p.settings.research === 'on' && !p.brief.confidential;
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
  const toggle = () => { localStorage.setItem('cut.why', open ? '0' : '1'); setOpen(!open); };

  return (
    <section className="why" aria-labelledby="why-title">
      <header className="section-head">
        <h2 id="why-title"><button type="button" aria-expanded={open} onClick={toggle}><ChevronDown size={16} style={{ transform: open ? undefined : 'rotate(-90deg)' }} />Why this cut?</button></h2>
        {secret || (!on && !snap) ? <span className="tag">Off</span> : snap && mode && <><span className={cx('tag', mode.tone)}>{mode.label}</span><span className="quiet">{dayTime(snap.retrievedAt)}{snap.frozen && ', frozen'}</span></>}
        <span className="spacer" />
        {!secret && open && (
          <>
            {snap && <Button size="sm" tone="plain" title={snap.frozen ? 'Allow new research to replace this' : 'Keep exactly this research, so the same edit can be made again'} onClick={() => void act({ action: snap.frozen ? 'unfreeze' : 'freeze' }, 'That did not work.')}>{snap.frozen ? <LockOpen size={13} /> : <Lock size={13} />}{snap.frozen ? 'Unfreeze' : 'Freeze'}</Button>}
            <Button size="sm" tone="plain" onClick={() => setImporting(true)}>Add your own</Button>
          </>
        )}
        {!secret && <Button size="sm" busy={!!running} disabled={snap?.frozen} title={snap?.frozen ? 'Unfreeze first' : 'Sends only everyday words from the topic to public sources'} onClick={() => void act({ action: 'now' }, 'Research could not start.')}>{!running && <RefreshCw size={13} />}Research now</Button>}
      </header>
      {open && (
        <div className="why-body">
          {error && <Note tone="warn" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Note>}
          {secret && <div className="empty"><p>This project is confidential, so CUT looks nothing up. Cuts follow lasting storytelling principles.</p><Button size="sm" onClick={() => setBrief('Allow research', { confidential: false })}>Allow research</Button></div>}
          {!secret && snap === null && <div className="empty"><p>{on ? 'No research yet.' : 'Research is off until you turn it on. Cuts then follow lasting storytelling principles.'} <b>Research now</b> looks up what is moving in this topic and keeps it fresh for this project and new ones. {SENDS}</p></div>}
          {!secret && snap && <Snapshot s={snap} note={mode!.note} />}
          {!secret && <p className="why-foot">{on && <button type="button" className="link" onClick={() => void act({ action: 'off' }, 'Research was not turned off.')}>Stop researching for this project</button>}<button type="button" className="link" onClick={() => setBrief('Mark as confidential', { confidential: true })}>Mark this project as confidential</button></p>}
        </div>
      )}
      {importing && <ImportDialog onClose={() => setImporting(false)} onImport={(r) => { setImporting(false); void act(r, 'Your notes were not added.'); }} />}
    </section>
  );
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
          <h3>What was sent</h3>
          <p className="why-sent">{s.query.terms.length ? s.query.terms.map((t) => <code key={t}>{t}</code>) : 'Nothing left this computer.'}</p>
        </div>
      </div>
      {s.limitations.length > 0 && <details className="weak"><summary>{plural(s.limitations.length, 'limitation')}</summary><ul>{s.limitations.map((l) => <li key={l}><span>{l}</span></li>)}</ul></details>}
    </>
  );
}

function SourceRow({ x }: { x: ResearchSnapshot['sources'][number] }) {
  return <li className={x.status}><span>{web(x.url) ? <Out href={x.url}>{x.name}</Out> : x.name}</span><em>{x.status === 'manual' && !x.retrievedAt ? '' : SOURCE[x.status]}</em><p>{[x.note.replace(/\.$/, ''), x.covers && `Covers ${x.covers}`, x.retrievedAt && `Read ${day(x.retrievedAt)}`].filter(Boolean).join('. ')}.</p></li>;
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
      <ul>{seen.map((o) => <li key={o.id}>{web(o.url) ? <Out href={o.url}>{o.title}</Out> : o.title}<small>{[o.creator, o.publishedAt ? `published ${day(o.publishedAt)}` : 'publication date unknown', o.basis === 'inspected' ? 'looked at directly' : 'described by someone else', o.sponsorship === 'paid' && 'paid'].filter(Boolean).join(', ')}</small></li>)}</ul>
    </details>
  );
}

function ImportDialog({ onClose, onImport }: { onClose(): void; onImport(r: ResearchAction): void }) {
  const [urls, setUrls] = useState(''), [notes, setNotes] = useState(''), [csv, setCsv] = useState(''), [screenshots, setScreenshots] = useState<string[]>([]), [platform, setPlatform] = useState('');
  const links = urls.split(/\s+/).filter((u) => /^https?:\/\//.test(u));
  const readPictures = (files: FileList | null) => void Promise.all([...(files ?? [])].slice(0, 12).map((f) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(r.error); r.readAsDataURL(f); }))).then(setScreenshots).catch((e) => toastError(e, 'Those pictures could not be read.'));
  return (
    <Dialog title="Add your own research" onClose={onClose} foot={<><Button onClick={onClose}>Cancel</Button><Button tone="light" disabled={!links.length && !notes.trim() && !csv && !screenshots.length} onClick={() => onImport({ action: 'import', urls: links.length ? links : undefined, notes: notes.trim() || undefined, csv: csv || undefined, screenshots: screenshots.length ? screenshots : undefined, platform: platform || undefined })}>Add</Button></>}>
      <div className="export">
        <Field label="Links to posts or reports" hint="One per line. CUT opens these pages, treats them as reading material only, and records the dates.">{(id) => <textarea id={id} className="textarea" rows={3} value={urls} placeholder="https://" onChange={(e) => setUrls(e.target.value)} />}</Field>
        <Field label="What you have noticed">{(id) => <textarea id={id} className="textarea" rows={3} value={notes} placeholder="Three creators in my niche opened on the finished result this week." onChange={(e) => setNotes(e.target.value)} />}</Field>
        <Field label="A CSV from a creator tool">{(id) => <input id={id} type="file" accept=".csv,text/csv" className="file-input" onChange={(e) => void e.target.files?.[0]?.text().then(setCsv)} />}</Field>
        <Field label="Screenshots of insights" hint="CUT reads the text on this computer and asks you to check it.">{(id) => <input id={id} type="file" multiple accept="image/png,image/jpeg,image/webp" className="file-input" onChange={(e) => readPictures(e.target.files)} />}</Field>
        <Field label="Which app is this about?">{(id) => <select id={id} className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">Not one in particular</option><option value="tiktok">TikTok</option><option value="reels">Instagram Reels</option><option value="shorts">YouTube Shorts</option></select>}</Field>
      </div>
    </Dialog>
  );
}
