import type { Cut, ExportRecord, Job, Project } from '@cut/core';
import { framesToSec } from '@cut/core';
import { AlertTriangle, Check, CircleAlert, CircleMinus, Copy, Download, FolderOpen, Pause, Play, Scissors, SlidersHorizontal } from 'lucide-react';
import { createRef, useMemo, useRef, useState, type RefObject } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { bytes, clock, dayTime, fileManager, plural } from '../lib/format.ts';
import { to } from '../router.ts';
import { useJobs } from '../state/jobs.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Menu, ProgressBar, Segmented, type MenuItem } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { CompareOpenings } from './CompareOpenings.tsx';
import { defaultSettings, ExportDialog } from './ExportDialog.tsx';
import { GuidesControl } from './Guides.tsx';
import { cutSeconds, PLATFORM_NAME, progressOf, type Result } from './model.ts';
import { Openings } from './Openings.tsx';
import { Phone, type PhoneHandle } from './Phone.tsx';

type Aspect = 'direction' | 'post' | 'checks' | 'files';

export async function copyText(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(`Copied the ${what}.`, 'ok', { ms: 1800 }); } catch { toast('The browser did not allow copying. Select the text instead.', 'warn'); }
}

export function Results({ project, batches, jobs }: { project: Project; batches: Result[][]; jobs: Job[] }) {
  const list = batches.flat();
  const [aspect, setAspect] = useState<Aspect>('direction');
  const [all, setAll] = useState(false);
  const phones = useRef(new Map<string, RefObject<PhoneHandle | null>>());
  const phoneOf = (id: string) => { let r = phones.current.get(id); if (!r) phones.current.set(id, (r = createRef<PhoneHandle>())); return r; };
  const making = jobs.filter((j) => j.kind === 'make');
  if (!list.length) return making.length ? <section className="results"><header className="section-head"><h2>Your cuts</h2></header><p className="empty">Each cut appears here as soon as it can be played. You can leave this page; CUT keeps working.</p></section> : null;

  const playAll = () => { for (const r of list) { const p = phoneOf(r.cut.id).current; if (all) p?.pause(); else p?.play(); } setAll(!all); };
  return (
    <section className="results" aria-labelledby="results-title">
      <header className="section-head">
        <h2 id="results-title">Your cuts</h2>
        <Segmented size="sm" label="Show under each cut" value={aspect} onChange={setAspect} options={[{ value: 'direction', label: 'Direction' }, { value: 'post', label: 'Post' }, { value: 'checks', label: 'Checks' }, { value: 'files', label: 'Files' }]} />
        <span className="spacer" />
        {list.some((r) => r.file) && <Button size="sm" tone="plain" onClick={playAll}>{all ? <Pause size={13} /> : <Play size={13} />}{all ? 'Pause all' : 'Play all'}</Button>}
        <GuidesControl />
      </header>
      {batches.map((batch, i) => (
        <div key={batch[0].cut.id} className="batch">
          {batches.length > 1 && <p className="batch-when">{i ? 'Made' : 'Newest, made'} {dayTime(batch[0].cut.createdAt)}</p>}
          <ul className="cuts">{batch.map((r) => <CutColumn key={r.cut.id} project={project} r={r} aspect={aspect} jobs={jobs} phone={phoneOf(r.cut.id)} />)}</ul>
        </div>
      ))}
    </section>
  );
}

function CutColumn({ project, r, aspect, jobs, phone }: { project: Project; r: Result; aspect: Aspect; jobs: Job[]; phone: RefObject<PhoneHandle | null> }) {
  const { cut, sequence, file } = r;
  const [comparing, setComparing] = useState(false), [exporting, setExporting] = useState(false);
  const working = progressOf(cut, jobs);
  const seconds = cutSeconds(sequence), paid = cut.promise ? framesToSec(cut.promise.paidAtFrame, sequence.fps) : null;
  const handoff = sequence.openings ? framesToSec(sequence.openings.handoff, sequence.fps) : null;
  const marks = useMemo(() => [...(handoff ? [{ sec: handoff, label: 'Body starts' }] : []), ...(paid !== null ? [{ sec: paid, label: 'Payoff' }] : [])], [handoff, paid]);
  const poster = url.still(project.id, sequence.id, 0, 540, contentHash(project, sequence.id));
  const quick = async () => { try { useJobs.getState().put(await api.render(project.id, { sequenceId: sequence.id, cutId: cut.id, settings: defaultSettings() })); } catch (e) { toastError(e, 'The video was not started.'); } };
  const reveal = async () => { try { await api.reveal(project.id, file!.id); } catch (e) { toastError(e, 'The folder did not open.'); } };

  return (
    <li className="cut">
      <header className="cut-head"><h3>{PLATFORM_NAME[cut.destination]}</h3><span className="mono">{clock(seconds)}</span><p className="clamp-1" title={cut.name}>{cut.name}</p></header>
      <div className="cut-screen">
      <Phone ref={phone} id={cut.id} label={`${PLATFORM_NAME[cut.destination]}, ${cut.name}`} destination={cut.destination} aspect={sequence.width / sequence.height} seconds={seconds} src={file && url.file(project.id, file.file)} poster={poster} marks={marks}>
        {!file && <div className="phone-wait">{working ? <div><p>{working.label}{working.value ? <span className="mono"> {Math.round(working.value * 100)}%</span> : null}</p><ProgressBar value={working.value} label={working.label} /></div> : <Button tone="light" onClick={() => void quick()}>Make the video</Button>}</div>}
      </Phone>
      {r.stale && <div className="stale">{working ? <><p>{working.label}{working.value ? ` ${Math.round(working.value * 100)}%` : ''}</p><ProgressBar value={working.value} label={working.label} /></> : <><p>{r.stale === 'opening' ? 'This video still has another opening.' : 'The cut has changed since this video was made.'}</p><Button size="sm" onClick={() => void quick()}>Make it again</Button></>}</div>}
      </div>
      {sequence.openings && sequence.openings.variants.length > 1 && <Openings project={project} r={r} onCompare={() => setComparing(true)} />}
      <div className="cut-actions">
        <a className="btn" href={to.edit(project.id, sequence.id)}><Scissors size={14} />Open in editor</a>
        <Button onClick={() => setExporting(true)}><SlidersHorizontal size={14} />Export</Button>
        <Menu label={`Download files of ${cut.name}`} className="icon" trigger={<Download size={16} />} items={downloads(project, file, () => void reveal())} />
      </div>
      <div className="cut-facts">
        {aspect === 'direction' && <Direction r={r} paid={paid} onPlay={(t) => { phone.current?.seek(t); phone.current?.play(); }} />}
        {aspect === 'post' && <Post cut={cut} />}
        {aspect === 'checks' && <Checks cut={cut} file={file} fps={sequence.fps.num / sequence.fps.den} onSeek={(t) => phone.current?.seek(t)} />}
        {aspect === 'files' && <Files project={project} r={r} onReveal={() => void reveal()} />}
      </div>
      {comparing && <CompareOpenings project={project} r={r} onClose={() => setComparing(false)} />}
      {exporting && <ExportDialog project={project} r={r} onClose={() => setExporting(false)} />}
    </li>
  );
}

const SIDECAR: Record<ExportRecord['sidecars'][number]['kind'], string> = {
  srt: 'Subtitles (SRT)', vtt: 'Subtitles (VTT)', cover: 'Cover', 'first-frame': 'First frame', 'clean-mix': 'Sound without added music', stems: 'Separate sound tracks', post: 'Post text', sources: 'Source log', plan: 'Test plan', 'cue-sheet': 'Music cue sheet', project: 'Editable project (.cut)', research: 'Research',
};
/** The mix without music is saved as sound and as a finished video, for adding a track inside the app. */
const sidecarName = (s: ExportRecord['sidecars'][number]): string => (s.kind === 'clean-mix' && !/\.(wav|m4a|flac|aac)$/i.test(s.file) ? 'Video without added music' : SIDECAR[s.kind]);
const fileName = (path: string) => path.split('/').pop()!;
const extension = (path: string) => fileName(path).split('.').pop()!.toUpperCase();
function downloads(project: Project, file: ExportRecord | undefined, reveal: () => void): MenuItem[] {
  if (!file) return [{ label: 'Nothing to download until the video is made', disabled: true }];
  return [
    { label: 'Video', note: bytes(file.bytes), icon: <Download size={14} />, href: url.file(project.id, file.file), download: fileName(file.file) },
    ...file.sidecars.map((s, i) => ({ label: sidecarName(s), note: extension(s.file), href: url.file(project.id, s.file), download: fileName(s.file), rule: i === 0 })),
    { label: `Show in ${fileManager}`, icon: <FolderOpen size={14} />, run: reveal, rule: true },
  ];
}

const DIRECTION: { key: 'opening' | 'shots' | 'sound' | 'text' | 'ending'; label: string }[] = [{ key: 'opening', label: 'Opening' }, { key: 'shots', label: 'Shots' }, { key: 'sound', label: 'Sound' }, { key: 'text', label: 'Text' }, { key: 'ending', label: 'Ending' }];
function Direction({ r: { cut }, paid, onPlay }: { r: Result; paid: number | null; onPlay(sec: number): void }) {
  return (
    <dl className="facts">
      {DIRECTION.map((d) => cut.direction[d.key] && <div key={d.key}><dt>{d.label}</dt><dd>{cut.direction[d.key]}</dd></div>)}
      {cut.promise && <div><dt>Promise</dt><dd>“{cut.promise.text}” <button type="button" className="link" onClick={() => onPlay(Math.max(0, paid! - 1))}>Paid off at <span className="mono">{clock(paid!)}</span></button></dd></div>}
      {cut.derivedFrom && <div><dt>Changed</dt><dd>{cut.derivedFrom.change.replace(/\.$/, '')}. {cut.derivedFrom.prediction}</dd></div>}
    </dl>
  );
}

function CopyRow({ text, what }: { text: string; what: string }) {
  return <Button size="sm" className="copy" onClick={() => void copyText(text, what)}><Copy size={12} />Copy</Button>;
}
function Post({ cut }: { cut: Cut }) {
  const { caption, title, searchPhrases, hashtags, disclosure } = cut.post;
  const tags = hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  return (
    <dl className="facts post">
      {title && <div><dt>Title</dt><dd>{title}</dd><CopyRow text={title} what="title" /></div>}
      {caption && <div><dt>Caption</dt><dd className="pre">{caption}</dd><CopyRow text={[caption, disclosure].filter(Boolean).join('\n\n')} what="caption" /></div>}
      {disclosure && <div><dt>Disclosure</dt><dd>{disclosure}</dd></div>}
      <div><dt>Search phrases</dt><dd>{searchPhrases.length ? <ul>{searchPhrases.map((s) => <li key={s.phrase}><button type="button" className="link" title="Copy" onClick={() => void copyText(s.phrase, 'phrase')}>{s.phrase}</button><small>{s.why}</small></li>)}</ul> : 'None. Nothing in the source or research supports a specific phrase.'}</dd></div>
      {tags && <div><dt>Hashtags</dt><dd>{tags}</dd><CopyRow text={tags} what="hashtags" /></div>}
      {cut.testPlan.length > 0 && <div><dt>After posting</dt><dd><ol>{cut.testPlan.map((t) => <li key={t}>{t}</li>)}</ol></dd></div>}
    </dl>
  );
}

const QA = { pass: Check, warn: AlertTriangle, fail: CircleAlert, 'not-run': CircleMinus } as const;
const QA_WORD = { pass: 'Passed', warn: 'Look at this', fail: 'Failed', 'not-run': 'Not checked' } as const;
function Checks({ cut, file, fps, onSeek }: { cut: Cut; file?: ExportRecord; fps: number; onSeek(sec: number): void }) {
  const order = { fail: 0, warn: 1, 'not-run': 2, pass: 3 };
  return (
    <ul className="checks">
      {cut.warnings.map((w) => <li key={w} className="warn"><AlertTriangle size={14} aria-label={QA_WORD.warn} /><span>{w}</span></li>)}
      {[...(file?.qa ?? [])].sort((a, b) => order[a.status] - order[b.status]).map((q) => {
        const Icon = QA[q.status];
        return <li key={q.id} className={q.status}><Icon size={14} aria-label={QA_WORD[q.status]} /><span><b>{q.label}</b> {q.detail}{q.frame !== undefined && <> <button type="button" className="link mono" onClick={() => onSeek(q.frame! / fps)}>{clock(q.frame / fps)}</button></>}</span></li>;
      })}
      {!file && <li className="not-run"><CircleMinus size={14} aria-hidden /><span>The finished file is checked once the video is made.</span></li>}
      {file && !file.qa.length && <li className="not-run"><CircleMinus size={14} aria-hidden /><span>No checks were recorded for this file.</span></li>}
    </ul>
  );
}

function Files({ project, r, onReveal }: { project: Project; r: Result; onReveal(): void }) {
  const { file, files } = r;
  if (!file) return <p className="quiet">No files yet.</p>;
  const pictures = file.sidecars.filter((s) => s.kind === 'cover' || s.kind === 'first-frame'), rest = file.sidecars.filter((s) => !pictures.includes(s));
  return (
    <div className="files">
      <p className="mono files-spec">{file.width}×{file.height}, {Number(file.fps.toFixed(2))} fps, {bytes(file.bytes)}{file.loudness && <>, {file.loudness.lufs.toFixed(1)} LUFS</>}</p>
      {pictures.length > 0 && <ul className="covers">{pictures.map((s) => <li key={s.file}><a href={url.file(project.id, s.file)} download={fileName(s.file)} title={`Download ${SIDECAR[s.kind].toLowerCase()}`}><Picture src={url.file(project.id, s.file)} alt={SIDECAR[s.kind]} loading="lazy" fallback={<span>{SIDECAR[s.kind]}</span>} /></a></li>)}</ul>}
      <ul className="file-list">
        <li><a className="link" href={url.file(project.id, file.file)} download={fileName(file.file)}>Video</a><span className="mono">{extension(file.file)}</span></li>
        {rest.map((s) => <li key={s.file}><a className="link" href={url.file(project.id, s.file)} download={fileName(s.file)}>{sidecarName(s)}</a><span className="mono">{extension(s.file)}</span></li>)}
      </ul>
      <Button size="sm" onClick={onReveal}><FolderOpen size={13} />Show in {fileManager}</Button>
      {files.length > 1 && <p className="quiet">{plural(files.length - 1, 'earlier or alternate file')} in the same folder.</p>}
    </div>
  );
}
