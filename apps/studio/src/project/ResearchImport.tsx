/** Material the user brings: links, notes, a spreadsheet, and pictures of the numbers that only an app shows. */
import type { Job, Project, ResearchSnapshot } from '@cut/core';
import { Check, ImagePlus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, url, type ResearchAction } from '../api.ts';
import { hostOf, plural } from '../lib/format.ts';
import { useJobs, useProjectJobs, waitForJob } from '../state/jobs.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Dialog, Field, IconButton, Note } from '../ui/index.tsx';

/** Pictures of insights, one job each, so that every reading can be laid next to the picture it came from. */
export async function addScreenshots(projectId: string, pictures: string[], platform: string | undefined): Promise<void> {
  for (const picture of pictures) {
    const job = await api.startResearch(projectId, { action: 'import', screenshots: [picture], ...(platform && { platform }) });
    useJobs.getState().put(job);
    const end = await waitForJob(job.id);
    if (end.state === 'failed') toast(end.error?.message ?? 'A screenshot could not be read.', 'warn', { detail: end.error?.hint });
  }
}
const readPicture = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(r.error); r.readAsDataURL(f); });

/** Addresses anywhere in the text, and how many lines held none. */
export function readLinks(text: string): { links: string[]; wrong: number } {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean), found = lines.map((l) => l.match(/https?:\/\/[^\s.]+\.[^\s]+/g) ?? []);
  return { links: [...new Set(found.flat())], wrong: found.filter((f) => !f.length).length };
}

type Platform = '' | 'tiktok' | 'reels' | 'shorts';
export function ImportDialog({ project, onClose, onImport, onPictures }: { project: Project; onClose(): void; onImport(r: ResearchAction): void; onPictures(pictures: string[], platform?: string): void }) {
  const [urls, setUrls] = useState(''), [notes, setNotes] = useState(''), [csv, setCsv] = useState<{ name: string; text: string } | null>(null), [pictures, setPictures] = useState<string[]>([]), [platform, setPlatform] = useState<Platform>('');
  const { links, wrong } = readLinks(urls), secret = project.brief.confidential;
  const add = (files: FileList | null) => void Promise.all([...(files ?? [])].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type)).map(readPicture)).then((l) => setPictures((p) => [...p, ...l].slice(0, 12))).catch((e) => toastError(e, 'Those pictures could not be read.'));
  const words = links.length > 0 || !!notes.trim() || !!csv, count = links.length + (notes.trim() ? 1 : 0) + (csv ? 1 : 0) + pictures.length;
  const send = () => {
    if (words) onImport({ action: 'import', urls: links.length ? links : undefined, notes: notes.trim() || undefined, csv: csv?.text, platform: platform || undefined });
    if (pictures.length) onPictures(pictures, platform || undefined);
    onClose();
  };
  const paste = (e: React.ClipboardEvent) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } };
  return (
    <Dialog title="Add your own research" width={640} onClose={onClose} foot={<><Button onClick={onClose}>Cancel</Button><Button tone="light" disabled={!count} onClick={send}>{count > 1 ? `Add ${count} things` : 'Add'}</Button></>}>
      <div className="export" onPaste={paste}>
        <Field label="Which app is this about?">{(id) => <select id={id} className="select" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}><option value="">Not one in particular</option><option value="tiktok">TikTok</option><option value="reels">Instagram Reels</option><option value="shorts">YouTube Shorts</option></select>}</Field>
        <Field label="Screenshots of insights" hint="From Creator Search Insights, Reels insights or YouTube Studio. CUT reads the text on this computer and shows it to you to check. Until you confirm it, no figure is used.">{(id) => (
          <div className="shots-in">
            {pictures.map((p, i) => <span key={p.slice(-40) + i}><img src={p} alt={`Screenshot ${i + 1}`} /><IconButton size="sm" label={`Remove screenshot ${i + 1}`} onClick={() => setPictures((l) => l.toSpliced(i, 1))}><X size={12} /></IconButton></span>)}
            {pictures.length < 12 && <label className="shots-add" htmlFor={id}><ImagePlus size={18} aria-hidden />Choose or paste<input id={id} type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} /></label>}
          </div>
        )}</Field>
        <Field label="What you have noticed">{(id) => <textarea id={id} className="textarea" rows={3} value={notes} placeholder="Three creators in my niche opened on the finished result this week." onChange={(e) => setNotes(e.target.value)} />}</Field>
        <Field label="Links to posts or reports" hint={secret ? 'This project is confidential, so links are kept as notes and not opened.' : links.length ? `CUT opens ${links.length === 1 ? 'this page' : 'these pages'} at ${[...new Set(links.map(hostOf))].join(', ')}, as a visit from this computer. Nothing about your project is sent.` : 'One per line. CUT opens these pages, treats them as reading material only, and records the dates.'}>{(id) => <textarea id={id} className="textarea" rows={2} value={urls} placeholder="https://" onChange={(e) => setUrls(e.target.value)} />}</Field>
        {wrong > 0 && <p className="quiet">{plural(wrong, 'line')} {wrong === 1 ? 'holds' : 'hold'} no web address and will be left out.</p>}
        <Field label="A CSV from a creator tool">{(id) => <input id={id} type="file" accept=".csv,text/csv" className="file-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((text) => setCsv({ name: f.name, text })); else setCsv(null); }} />}</Field>
      </div>
    </Dialog>
  );
}

export const unconfirmed = (s: ResearchSnapshot): ResearchSnapshot['observations'] => s.observations.filter((o) => o.sourceId === 'import-screenshot' && o.limitations.some((l) => /not confirmed yet/.test(l)));
/** Which picture a reading came from: the only one that was being read at that time. */
export function pictureOf(o: ResearchSnapshot['observations'][number], jobs: Job[], projectId: string): string | null {
  const j = jobs.find((x) => { const shots = x.input.screenshots as string[] | undefined; return x.kind === 'research' && shots?.length === 1 && x.startedAt && x.startedAt <= o.retrievedAt && (!x.finishedAt || o.retrievedAt <= x.finishedAt); });
  const path = (j?.input.screenshots as string[] | undefined)?.[0], at = path?.indexOf(`/${projectId}/`) ?? -1;
  return path && at >= 0 ? path.slice(at + projectId.length + 2) : null;
}

/** What CUT read in the screenshots, next to them, waiting for a person to say it is right. */
export function ConfirmScreenshots({ project, snapshot, onChanged }: { project: Project; snapshot: ResearchSnapshot; onChanged(s: ResearchSnapshot): void }) {
  const list = unconfirmed(snapshot), jobs = useProjectJobs(project.id);
  if (!list.length) return null;
  return (
    <section className="readings" aria-labelledby="readings-title">
      <h3 id="readings-title">Check what CUT read in your {list.length === 1 ? 'screenshot' : 'screenshots'}</h3>
      <p>Nothing here is used until you confirm it. Correct the figures first; one per line works best, such as “Average watch time 7.4s”.</p>
      <ul>{list.map((o) => <Reading key={o.id} project={project} o={o} picture={pictureOf(o, jobs, project.id)} frozen={snapshot.frozen} onChanged={onChanged} />)}</ul>
    </section>
  );
}
function Reading({ project, o, picture, frozen, onChanged }: { project: Project; o: ResearchSnapshot['observations'][number]; picture: string | null; frozen: boolean; onChanged(s: ResearchSnapshot): void }) {
  const [text, setText] = useState(o.attributes.premise ?? ''), [busy, setBusy] = useState(false), sure = useMemo(() => o.limitations.find((l) => /% sure/.test(l)), [o]);
  const run = async (work: () => Promise<ResearchSnapshot>, done: string, failed: string) => { setBusy(true); try { onChanged(await work()); toast(done, 'ok'); } catch (e) { toastError(e, failed); setBusy(false); } };
  return (
    <li>
      {picture ? <a href={url.file(project.id, picture)} target="_blank" rel="noreferrer" title="Open the screenshot"><img src={url.file(project.id, picture)} alt={o.title} /></a> : <span className="quiet">{o.title}</span>}
      <div>
        <textarea className="textarea" aria-label={`Text in ${o.title}`} rows={6} value={text} onChange={(e) => setText(e.target.value)} />
        {sure && <p className="quiet">{sure}</p>}
        {frozen && <Note>This research is frozen. Unfreeze it to confirm this.</Note>}
        <div><Button size="sm" tone="light" busy={busy} disabled={frozen || !text.trim()} onClick={() => void run(() => api.confirmScreenshot(project.id, o.id, text), 'Confirmed. CUT may use these figures now.', 'It was not confirmed.')}>{!busy && <Check size={13} />}This is right</Button><Button size="sm" tone="plain" disabled={busy || frozen} onClick={() => void run(() => api.discardScreenshot(project.id, o.id), 'Left out.', 'It was not removed.')}><Trash2 size={13} />Leave it out</Button></div>
      </div>
    </li>
  );
}
