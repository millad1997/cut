/** Small pieces several of these dialogs and pages use. */
import type { ExportRecord, Project, ProjectSummary, VersionInfo } from '@cut/core';
import { isPlatform } from '@cut/core';
import type { Problem } from '@cut/insights/types.ts';
import type { PostedFrom } from '@cut/insights/wire.ts';
import { AlertTriangle, CircleAlert, FileUp, Info } from 'lucide-react';
import { decodeBytes } from '@cut/insights/parse.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock, dayTime, plural } from '../lib/format.ts';
import { cutSeconds, PLATFORM_NAME } from '../project/model.ts';
import { onServerEvent } from '../state/events.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx, Field, Segmented } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { localInput } from './words.ts';

/** The open project when it is the one asked for, otherwise a copy that follows changes made elsewhere. */
export function useProjectById(id: string | null | undefined): Project | null {
  const live = useProject((s) => (id && s.payload?.project.id === id ? s.payload.project : null)), [other, set] = useState<Project | null>(null), have = !!live;
  useEffect(() => {
    if (!id || have) return;
    let gone = false;
    const load = () => api.project(id).then((p) => { if (!gone) set(p.project); }, (e) => { if (!gone) toastError(e, 'The project did not open.'); });
    void load();
    const stop = onServerEvent((e) => { if (e.type === 'project' && e.projectId === id) void load(); });
    return () => { gone = true; stop(); };
  }, [id, have]);
  return live ?? (other?.id === id ? other : null);
}

const ORDER = { error: 0, warn: 1, info: 2 }, ICON = { error: CircleAlert, warn: AlertTriangle, info: Info };
/** What is wrong with a file, worst first. The same sentence about many lines is said once. */
export function Problems({ list }: { list: Problem[] }) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const by = new Map<string, { p: Problem; lines: number[] }>();
    for (const p of list) { const k = `${p.level}|${p.message}`, r = by.get(k); if (r) { if (p.row) r.lines.push(p.row); } else by.set(k, { p, lines: p.row ? [p.row] : [] }); }
    return [...by.values()].sort((a, b) => ORDER[a.p.level] - ORDER[b.p.level]);
  }, [list]);
  if (!rows.length) return null;
  return (
    <ul className="ap-problems" aria-label="Notes about this file">
      {rows.slice(0, all ? undefined : 6).map(({ p, lines }) => { const Icon = ICON[p.level]; return <li key={p.level + p.message} className={p.level}><Icon size={14} aria-hidden /><span>{lines.length > 0 && <b className="mono">{lines.length === 1 ? `Line ${lines[0]}` : `${lines.length} lines`} </b>}{p.message}</span></li>; })}
      {rows.length > 6 && <li><span /><button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${plural(rows.length - 6, 'more note')}`}</button></li>}
    </ul>
  );
}

/** Reads a spreadsheet or text file on this page. Nothing is uploaded until the numbers are accepted. */
export function FileDrop({ name, what, accept, onText }: { name: string | null; what: string; accept: string; onText(text: string, file: File): void }) {
  const input = useRef<HTMLInputElement>(null), [hot, setHot] = useState(false), [problem, setProblem] = useState('');
  const read = async (f: File | undefined) => {
    if (!f) return;
    setProblem('');
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error('This is an Excel workbook, or another packed file. Save it as CSV and choose that.');
      if (!bytes.length) throw new Error('This file is empty.');
      onText(decodeBytes(bytes), f);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className={cx('ap-filedrop', hot && 'hot')} onDragOver={(e) => { e.preventDefault(); setHot(true); }} onDragLeave={() => setHot(false)} onDrop={(e) => { e.preventDefault(); setHot(false); void read(e.dataTransfer.files[0]); }}>
      <FileUp size={18} aria-hidden />
      <div>{name ? <p><b>{name}</b></p> : <p>Drop {what} here</p>}{problem && <p className="ap-bad" role="alert">{problem}</p>}</div>
      <Button size="sm" onClick={() => input.current?.click()}>{name ? 'Choose another' : 'Choose a file'}</Button>
      <input ref={input} type="file" hidden accept={accept} onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

export interface Moment { value: string; precision: 'time' | 'day' }
export const isoOf = (m: Moment | null): string | null => { if (!m?.value) return null; const d = new Date(m.precision === 'day' ? `${m.value.slice(0, 10)}T12:00` : m.value); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
/** A date, with a time when it is known. */
export function WhenField({ label, hint, value, onChange }: { label: string; hint?: string; value: Moment | null; onChange(m: Moment | null): void }) {
  const day = value?.precision === 'day', now = localInput(new Date());
  return (
    <Field label={label} hint={hint}>{(id) => (
      <div className="ap-when">
        <input id={id} className="input" type={day ? 'date' : 'datetime-local'} max={day ? now.slice(0, 10) : now} value={value ? (day ? value.value.slice(0, 10) : value.value) : ''} onChange={(e) => onChange(e.target.value ? { value: e.target.value, precision: day ? 'day' : 'time' } : null)} />
        <Button size="sm" tone="plain" onClick={() => onChange({ value: day ? localInput(new Date()) : now, precision: 'time' })}>Now</Button>
        <Button size="sm" tone="plain" onClick={() => onChange({ value: value?.value ? (day ? `${value.value.slice(0, 10)}T12:00` : value.value.slice(0, 10)) : now.slice(0, day ? 16 : 10), precision: day ? 'time' : 'day' })}>{day ? 'I know the time' : 'Only the day'}</Button>
      </div>
    )}</Field>
  );
}

export interface PickedCut { projectId: string; cutId: string; posted: PostedFrom }
export const isVideo = (e: ExportRecord) => ['mp4', 'webm', 'mov'].includes(e.settings.container) && !e.settings.range && e.settings.captions !== 'only';
/** Chooses the cut that was posted, and exactly which edit of it: a file that was made, the cut as it stands, or a saved version. */
export function CutPicker({ projectId, cutId, onPick }: { projectId?: string | null; cutId?: string | null; onPick(p: PickedCut | null): void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null), [pid, setPid] = useState(projectId ?? ''), [chosen, setChosen] = useState(cutId ?? ''), [from, setFrom] = useState(''), [variant, setVariant] = useState('');
  const [files, setFiles] = useState<ExportRecord[]>([]), [versions, setVersions] = useState<VersionInfo[]>([]), project = useProjectById(pid || null), cut = project?.cuts.find((c) => c.id === chosen), seq = cut && project!.sequences[cut.sequenceId];
  useEffect(() => { if (!projectId) api.projects().then((l) => setProjects(l.filter((p) => p.cuts > 0))).catch((e) => toastError(e, 'Your projects could not be listed.')); }, [projectId]);
  useEffect(() => { if (!pid) return; let gone = false; Promise.all([api.exports(pid), api.versions(pid)]).then(([e, v]) => { if (!gone) { setFiles(e); setVersions(v.filter((x) => !x.auto)); } }).catch(() => {}); return () => { gone = true; }; }, [pid]);
  const mine = useMemo(() => files.filter((e) => e.cutId === chosen && isVideo(e)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [files, chosen]);
  const value = from || (mine[0] ? `export ${mine[0].id}` : 'now'), now = project && cut && seq ? contentHash(project, cut.sequenceId) : '', openings = seq?.openings?.variants ?? [], active = variant || seq?.openings?.active || '';
  useEffect(() => {
    if (!cut || !pid) { onPick(null); return; }
    const [kind, id] = value.split(' ');
    onPick({ projectId: pid, cutId: cut.id, posted: kind === 'export' ? { from: 'export', id } : kind === 'version' ? { from: 'version', id, ...(active && { variantId: active }) } : { from: 'now', ...(active && { variantId: active }) } });
  }, [pid, cut?.id, value, active]);

  return (
    <div className="ap-cutpick">
      {!projectId && <Field label="Project">{(id) => <select id={id} className="select" value={pid} onChange={(e) => { setPid(e.target.value); setChosen(''); setFrom(''); }}><option value="">{projects === null ? 'Loading your projects' : projects.length ? 'Choose a project' : 'No project has a cut yet'}</option>{projects?.map((p) => <option key={p.id} value={p.id}>{p.name}, {plural(p.cuts, 'cut')}</option>)}</select>}</Field>}
      {project && (project.cuts.length ? <ul className="ap-cutlist" role="radiogroup" aria-label="Cut">{[...project.cuts].reverse().map((c) => { const s = project.sequences[c.sequenceId]; return s && (
        <li key={c.id}><button type="button" role="radio" aria-checked={c.id === chosen} onClick={() => { setChosen(c.id); setFrom(''); setVariant(''); }}>
          <Picture src={url.still(project.id, s.id, 0, 108, contentHash(project, s.id))} alt="" loading="lazy" fallback={<i />} /><span><b className="clamp-2">{c.name}</b><small>{isPlatform(c.destination) ? PLATFORM_NAME[c.destination] : 'Film'}, {clock(cutSeconds(s))}</small></span>
        </button></li>); })}</ul> : <p className="quiet">This project has no cuts yet.</p>)}
      {cut && seq && <div className="ap-cutpick-version">
        <Field label="Which edit went out" hint={value === 'now' ? 'CUT keeps a saved version of it, so its frames can still be shown after you edit further.' : value.startsWith('export') ? 'CUT uses the editable copy saved with that video.' : undefined}>{(id) => (
          <select id={id} className="select" value={value} onChange={(e) => setFrom(e.target.value)}>
            {mine.map((e) => <option key={e.id} value={`export ${e.id}`}>Video made {dayTime(e.createdAt)}{e.contentHash === now ? ', same as the cut now' : ''}</option>)}
            <option value="now">The cut as it is now</option>
            {versions.map((v) => <option key={v.id} value={`version ${v.id}`}>Saved version “{v.label}”, {dayTime(v.createdAt)}</option>)}
          </select>)}</Field>
        {openings.length > 1 && !value.startsWith('export') && <Field label="Opening">{() => <Segmented size="sm" label="Opening" value={active} options={openings.map((v, i) => ({ value: v.id, label: `${'ABCDEF'[i]} ${v.label}`, title: v.hypothesis }))} onChange={setVariant} />}</Field>}
      </div>}
    </div>
  );
}
