/** Subtitles in other languages: made on this computer, or brought in as a file. What a machine wrote says so until somebody has read it. */
import { clipEnd, framesToSec, type CaptionClip, type Job, type Project, setCaptionText } from '@cut/core';
import { editLongform, longform } from '@cut/footage/long/model.ts';
import { Download, FileUp, Languages, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clock, languageName, plural } from '../lib/format.ts';
import { isActive, useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError, useUi } from '../state/ui.ts';
import { Button, Checkbox, cx, Dialog, IconButton, Note, ProgressBar } from '../ui/index.tsx';
import { longApi } from './api.ts';
import { change } from './state.ts';

type Known = Awaited<ReturnType<typeof longApi.languages>>;
export function Subtitles({ project, seqId, jobs }: { project: Project; seqId: string; jobs: Job[] }) {
  const seq = project.sequences[seqId], tracks = seq.tracks.filter((t) => t.kind === 'caption' && t.clips.length), info = longform(project).translations, [known, setKnown] = useState<Known | null>(null), [lang, setLang] = useState('es'), [reading, setReading] = useState<string | null>(null), file = useRef<HTMLInputElement>(null), busy = jobs.find((j) => j.input.task === 'translate' && j.input.sequenceId === seqId && isActive(j));
  useEffect(() => { void longApi.languages().then(setKnown).catch(() => setKnown({ languages: [{ id: 'es', label: 'Spanish' }], writer: null })); }, []);
  if (!tracks.length) return null;
  const first = tracks.find((t) => !info[t.id]) ?? tracks[0], choices = known?.languages.filter((l) => l.id !== (first.lang ?? 'en').split('-')[0]) ?? [];
  const translate = async () => { try { useJobs.getState().put(await longApi.translate(project.id, seqId, lang)); } catch (e) { toastError(e, 'The translation was not started.'); } };
  const bring = async (f: File) => { try { const r = await longApi.importSubtitles(project.id, seqId, lang, await f.text()); await useProject.getState().refresh(); toast(`${plural(r.lines, 'line')} added in ${languageName(lang)}.`, 'ok', { detail: [...r.notes, r.check ? `${plural(r.check, 'line')} to look at.` : ''].filter(Boolean).join(' ') || undefined }); } catch (e) { toastError(e, 'The file was not used.'); } };
  return (
    <section className="lf-block" aria-label="Subtitles">
      <header><h3>Subtitles</h3></header>
      <ul className="lf-subs">{tracks.map((t) => { const x = info[t.id], n = Object.keys(x?.check ?? {}).length; return (
        <li key={t.id}>
          <span><strong>{languageName(t.lang ?? 'en')}</strong>{!x ? <small>As spoken</small> : <small className={cx(x.machine && !x.reviewed && 'warn')}>{x.machine ? (x.reviewed ? `Machine translation, read by you` : `Machine translation, not read yet`) : 'From your file'}{n > 0 && !x.reviewed ? `. ${plural(n, 'line')} to look at first` : ''}</small>}</span>
          <Checkbox label="In the picture" checked={t.burnIn} onChange={(on) => change(on ? `Show ${languageName(t.lang ?? 'en')} subtitles` : 'Hide subtitles', (d) => { for (const y of d.sequences[seqId].tracks) if (y.kind === 'caption') y.burnIn = y.id === t.id ? on : on ? false : y.burnIn; })} />
          {x && <Button size="sm" onClick={() => setReading(t.id)}>{x.reviewed ? 'Read again' : 'Read through'}</Button>}
          <a className="btn plain icon sm" href={longApi.subtitlesUrl(project.id, seqId, { lang: t.lang ?? 'en', format: 'srt' })} download title="Download as SRT" aria-label={`Download the ${languageName(t.lang ?? 'en')} subtitles as SRT`}><Download size={13} /></a>
          {x && <IconButton size="sm" label={`Remove the ${languageName(t.lang ?? 'en')} subtitles`} onClick={() => change('Remove a translation', (d) => { const s = d.sequences[seqId]; s.tracks = s.tracks.filter((y) => y.id !== t.id); delete editLongform(d).translations[t.id]; const own = s.tracks.filter((y) => y.kind === 'caption'); if (own.length && !own.some((y) => y.burnIn)) own[0].burnIn = true; })}><Trash2 size={13} /></IconButton>}
        </li>); })}</ul>
      <div className="lf-lang">
        <select className="select" aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)}>{choices.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select>
        <Button busy={!!busy} disabled={!known?.writer} onClick={() => void translate()}><Languages size={14} />Translate</Button>
        <Button tone="plain" onClick={() => file.current?.click()}><FileUp size={14} />Use a translated SRT</Button>
        <input ref={file} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bring(f); }} />
      </div>
      {busy && <ProgressBar value={busy.progress} label={busy.title} />}
      {known && !known.writer && <p className="quiet">No writer is installed, so CUT cannot translate by itself. <button type="button" className="link" onClick={() => useUi.getState().setSetupOpen(true)}>Install one</button>, or download the SRT above, translate it elsewhere, and bring the file back here.</p>}
      {known?.writer && <p className="quiet">{known.writer.local ? 'Translated on this computer.' : `Sends the subtitles to ${known.writer.label}.`} Times stay as they are. Numbers, names and reading speed are checked line by line, and somebody who speaks the language should read it before it is posted.</p>}
      {reading && project.sequences[seqId].tracks.some((t) => t.id === reading) && <Review project={project} seqId={seqId} trackId={reading} firstId={first.id} onClose={() => setReading(null)} />}
    </section>
  );
}

function Review({ project, seqId, trackId, firstId, onClose }: { project: Project; seqId: string; trackId: string; firstId: string; onClose(): void }) {
  const seq = project.sequences[seqId], track = seq.tracks.find((t) => t.id === trackId)!, base = seq.tracks.find((t) => t.id === firstId), info = longform(project).translations[trackId], [only, setOnly] = useState(Object.keys(info?.check ?? {}).length > 0), name = languageName(track.lang ?? ''), cues = track.clips.filter((c): c is CaptionClip => c.kind === 'caption'), shown = only ? cues.filter((c) => info?.check[c.id]) : cues;
  const from = (c: CaptionClip) => base?.clips.find((x) => x.start < clipEnd(c) && clipEnd(x) > c.start) as CaptionClip | undefined;
  const save = (c: CaptionClip, text: string) => { if (text.trim() && text.trim() !== c.text) change('Correct a translation', (d) => { setCaptionText(d.sequences[seqId], c.id, text); const x = d.sequences[seqId].tracks.find((t) => t.id === trackId)?.clips.find((y) => y.id === c.id); if (x?.kind === 'caption') x.words = []; delete editLongform(d).translations[trackId]?.check[c.id]; }); };
  return (
    <Dialog title={`${name} subtitles`} width={860} onClose={onClose} foot={<><Checkbox label="Only lines to look at" checked={only} onChange={setOnly} /><span style={{ flex: 1 }} /><Button tone="light" onClick={() => { change('Mark a translation as read', (d) => { const x = editLongform(d).translations[trackId]; if (x) x.reviewed = true; }); onClose(); }}>I have read it</Button></>}>
      {info?.machine && !info.reviewed && <Note tone="warn">A machine wrote this ({info.engine}). It can be wrong in ways that no check finds, so let somebody who speaks {name} read it.</Note>}
      <ul className="lf-review">{shown.slice(0, 400).map((c) => <li key={c.id} className={cx(!!info?.check[c.id] && 'look')}><span className="mono">{clock(framesToSec(c.start, seq.fps))}</span><p>{from(c)?.text}</p><div><textarea className="textarea" defaultValue={c.text} key={c.text} rows={2} lang={track.lang} dir="auto" aria-label={`Line at ${clock(framesToSec(c.start, seq.fps))}`} onBlur={(e) => save(c, e.target.value)} />{info?.check[c.id]?.map((w) => <small key={w}>{w}</small>)}</div></li>)}</ul>
      {!shown.length && <p className="quiet">{only ? 'No line needs a second look for its numbers, names or speed.' : 'There are no lines.'}</p>}
      {shown.length > 400 && <p className="quiet">The first 400 lines are shown. The rest can be read in the editor.</p>}
    </Dialog>
  );
}
