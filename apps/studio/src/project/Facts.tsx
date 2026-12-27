/** What is known about one finished cut or film: how it was directed, its post text, its checks and its files. */
import type { Cut, ExportRecord, Project } from '@cut/core';
import { AlertTriangle, Check, CircleAlert, CircleMinus, Copy, Download, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, url } from '../api.ts';
import { bytes, clock, fileManager, plural } from '../lib/format.ts';
import { useProject } from '../state/project.ts';
import { toast } from '../state/ui.ts';
import { Button, type MenuItem } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import type { Result } from './model.ts';

export type Aspect = 'direction' | 'post' | 'checks' | 'files';
export const ASPECTS: { value: Aspect; label: string }[] = [{ value: 'direction', label: 'Direction' }, { value: 'post', label: 'Post' }, { value: 'checks', label: 'Checks' }, { value: 'files', label: 'Files' }];

export async function copyText(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(`Copied the ${what}.`, 'ok', { ms: 1800 }); } catch { toast('The browser did not allow copying. Select the text instead.', 'warn'); }
}
export function CopyRow({ text, what }: { text: string; what: string }) {
  return <Button size="sm" className="copy" aria-label={`Copy the ${what}`} onClick={() => void copyText(text, what)}><Copy size={12} />Copy</Button>;
}

const SIDECAR: Record<ExportRecord['sidecars'][number]['kind'], string> = {
  srt: 'Subtitles (SRT)', vtt: 'Subtitles (VTT)', cover: 'Cover', 'first-frame': 'First frame', 'clean-mix': 'Sound without added music', stems: 'Separate sound tracks', post: 'Post text', sources: 'Source log', plan: 'Test plan', 'cue-sheet': 'Music cue sheet', project: 'Editable project (.cut)', research: 'Research',
};
const fileName = (path: string) => path.split('/').pop()!;
const extension = (path: string) => fileName(path).split('.').pop()!.toUpperCase();
const isStill = (s: ExportRecord['sidecars'][number]) => s.kind === 'cover' && /\/stills\//.test(s.file);
/** The mix without music is saved as sound and as a finished video, for adding a track inside the app. */
const sidecarName = (s: ExportRecord['sidecars'][number]): string => (s.kind === 'clean-mix' && !/\.(wav|m4a|flac|aac)$/i.test(s.file) ? 'Video without added music' : SIDECAR[s.kind]);
/** Several covers of one video would otherwise read the same. */
const numbered = (list: ExportRecord['sidecars'], s: ExportRecord['sidecars'][number]): string => { const same = list.filter((x) => sidecarName(x) === sidecarName(s)); return same.length > 1 ? `${sidecarName(s)} ${same.indexOf(s) + 1}` : sidecarName(s); };

export function downloads(project: Project, file: ExportRecord | undefined, reveal: () => void): MenuItem[] {
  if (!file) return [{ label: 'Nothing to download until the video is made', disabled: true }];
  const beside = file.sidecars.filter((s) => !isStill(s)), stills = file.sidecars.length - beside.length;
  return [
    { label: 'Video', note: bytes(file.bytes), icon: <Download size={14} />, href: url.file(project.id, file.file), download: fileName(file.file) },
    ...beside.map((s, i) => ({ label: numbered(beside, s), note: extension(s.file), href: url.file(project.id, s.file), download: fileName(s.file), rule: i === 0 })),
    { label: `Show in ${fileManager}`, icon: <FolderOpen size={14} />, run: reveal, rule: true, ...(stills > 0 && { note: `with ${plural(stills, 'still')}` }) },
  ];
}

const DIRECTION: { key: 'opening' | 'shots' | 'sound' | 'text' | 'ending'; label: string }[] = [{ key: 'opening', label: 'Opening' }, { key: 'shots', label: 'Shots' }, { key: 'sound', label: 'Sound' }, { key: 'text', label: 'Text' }, { key: 'ending', label: 'Ending' }];
/** Brings another cut on this page into view and names it to a screen reader by moving the focus there. */
export function goToCut(cutId: string): void {
  const el = document.getElementById(`cut-${cutId}`);
  el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  el?.focus({ preventScroll: true });
}
export function Direction({ project, r: { cut }, paid, onPlay }: { project: Project; r: Result; paid: number | null; onPlay(sec: number): void }) {
  const from = cut.derivedFrom, source = from && project.cuts.find((c) => c.id === from.cutId);
  return (
    <dl className="facts">
      {from && <div><dt>Alternate of</dt><dd>{source ? <button type="button" className="link" onClick={() => goToCut(source.id)}>{source.name}</button> : 'A cut that is no longer in the project.'}</dd></div>}
      {from && <div><dt>The one change</dt><dd>{from.change.replace(/\.$/, '')}.</dd></div>}
      {from?.prediction && <div><dt>What to look for</dt><dd>{from.prediction}</dd></div>}
      {DIRECTION.map((d) => cut.direction[d.key] && <div key={d.key}><dt>{d.label}</dt><dd>{cut.direction[d.key]}</dd></div>)}
      {cut.promise && <div><dt>Promise</dt><dd>“{cut.promise.text}” <button type="button" className="link" onClick={() => onPlay(Math.max(0, paid! - 1))}>Paid off at <span className="mono">{clock(paid!)}</span></button></dd></div>}
    </dl>
  );
}

const QA = { pass: Check, warn: AlertTriangle, fail: CircleAlert, 'not-run': CircleMinus } as const;
const QA_WORD = { pass: 'Passed', warn: 'Look at this', fail: 'Failed', 'not-run': 'Not checked' } as const;
/** What is worth a look in the edit as it is saved now. An edit can settle a note or bring a new one, so it is asked for again after each. */
function useEditNotes(project: Project, cut: Cut): string[] {
  const rev = useProject((s) => (s.saving === 'saved' ? s.payload?.rev : undefined)), [notes, setNotes] = useState(cut.warnings);
  useEffect(() => {
    if (rev === undefined) return;
    let live = true;
    api.editNotes(project.id, cut.id).then((r) => { if (live) setNotes(r.notes); }, () => undefined); // offline: what was known last stays
    return () => { live = false; };
  }, [project.id, cut.id, rev]);
  return notes;
}
export function Checks({ project, cut, file, fps, onSeek }: { project: Project; cut: Cut; file?: ExportRecord; fps: number; onSeek(sec: number): void }) {
  const order = { fail: 0, warn: 1, 'not-run': 2, pass: 3 }, notes = useEditNotes(project, cut);
  return (
    <div className="check-lists">
      {notes.length > 0 && <><h4>In the edit now</h4><ul className="checks">{notes.map((w) => <li key={w} className="warn"><AlertTriangle size={14} aria-label={QA_WORD.warn} /><span>{w}</span></li>)}</ul></>}
      {notes.length > 0 && <h4>In the finished file</h4>}
      <ul className="checks">
        {[...(file?.qa ?? [])].sort((a, b) => order[a.status] - order[b.status]).map((q) => {
          const Icon = QA[q.status];
          return <li key={q.id} className={q.status}><Icon size={14} aria-label={QA_WORD[q.status]} /><span><b>{q.label}</b> {q.detail}{q.frame !== undefined && <> <button type="button" className="link mono" onClick={() => onSeek(q.frame! / fps)}>{clock(q.frame / fps)}</button></>}</span></li>;
        })}
        {!file && <li className="not-run"><CircleMinus size={14} aria-hidden /><span>The finished file is checked once the video is made.</span></li>}
        {file && !file.qa.length && <li className="not-run"><CircleMinus size={14} aria-hidden /><span>No checks were recorded for this file.</span></li>}
      </ul>
    </div>
  );
}

export function Files({ project, r, onReveal }: { project: Project; r: Result; onReveal(): void }) {
  const { file, files } = r;
  if (!file) return <p className="quiet">No files yet.</p>;
  const shown = file.sidecars.filter((s) => !isStill(s)), pictures = shown.filter((s) => s.kind === 'cover' || s.kind === 'first-frame'), rest = shown.filter((s) => !pictures.includes(s));
  return (
    <div className="files">
      <p className="mono files-spec">{file.width}×{file.height}, {Number(file.fps.toFixed(2))} fps, {bytes(file.bytes)}{file.loudness && <>, {file.loudness.lufs.toFixed(1)} LUFS</>}</p>
      {pictures.length > 0 && <ul className="covers">{pictures.map((s) => <li key={s.file}><a href={url.file(project.id, s.file)} download={fileName(s.file)} title={`Download ${numbered(pictures, s).toLowerCase()}`}><Picture src={url.file(project.id, s.file)} alt={`${numbered(pictures, s)}, download`} loading="lazy" fallback={<span>{SIDECAR[s.kind]}</span>} /></a></li>)}</ul>}
      <ul className="file-list">
        <li><a className="link" href={url.file(project.id, file.file)} download={fileName(file.file)}>Video</a><span className="mono">{extension(file.file)}</span></li>
        {rest.map((s) => <li key={s.file}><a className="link" href={url.file(project.id, s.file)} download={fileName(s.file)}>{sidecarName(s)}</a><span className="mono">{extension(s.file)}</span></li>)}
      </ul>
      {rest.some((s) => s.kind === 'project') && <p className="quiet">The .cut file holds this cut, the words it uses and its website shots. Recordings are named in it, not included. Your notes, and what you asked to leave out, are not in it.</p>}
      <Button size="sm" onClick={onReveal}><FolderOpen size={13} />Show in {fileManager}</Button>
      {files.length > 1 && <p className="quiet">{plural(files.length - 1, 'earlier or alternate file')} in the same folder.</p>}
    </div>
  );
}
