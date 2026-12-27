/** The whole recording as one film: what was taken out and why, chapters, subtitles, and the excerpts that came from it. */
import { DEFAULT_RENDER, framesToSec, type Job, type Project } from '@cut/core';
import { chapterTimes, editLongform, excerptsOf, mastersOf, putBack, syncFlags, takeOut, type MasterInfo, type Removal, type RemovalKind, type Select } from '@cut/footage/long/model.ts';
import { Copy, Download, Play, Scissors, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, url } from '../api.ts';
import { clock, clockTenths, plural } from '../lib/format.ts';
import { cutSeconds, PLATFORM_NAME, progressOf, results } from '../project/model.ts';
import { savedQuality } from '../project/quality.tsx';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { isActive, useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, IconButton, ProgressBar, Segmented } from '../ui/index.tsx';
import { longApi } from './api.ts';
import { Player } from './Longform.tsx';
import { Overview } from './Overview.tsx';
import { change, inOrder, lengthOf, player, transcriptOf, useLong } from './state.ts';
import { Subtitles } from './Subtitles.tsx';
import { Words } from './Words.tsx';

const LEVELS = [{ value: 'none' as const, label: 'As recorded' }, { value: 'light' as const, label: 'Light', title: 'Hesitations, restarts, and only the long pauses' }, { value: 'tight' as const, label: 'Tight', title: 'Also shortens ordinary pauses' }];
const KINDS: Record<RemovalKind, string> = { asked: 'Asked to leave out', restart: 'Restarts', take: 'Earlier takes', 'false-start': 'False starts', hesitation: 'Hesitations', repeat: 'Said twice', pause: 'Pauses' };
const ORDER = Object.keys(KINDS) as RemovalKind[], NONE: Select[] = [];

export function Full({ project, assetId, jobs }: { project: Project; assetId: string; jobs: Job[] }) {
  const own = mastersOf(project).filter((m) => m.info.assetId === assetId).sort((a, b) => Number(!!b.info.groupId) - Number(!!a.info.groupId)), [chosen, setChosen] = useState<string | null>(null), m = own.find((x) => x.sequence.id === chosen) ?? own[0], [busy, setBusy] = useState(''), t = transcriptOf(project, assetId), asset = project.assets[assetId];
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn(); await useProject.getState().refresh(); } catch (e) { toastError(e); } finally { setBusy(''); } };
  const out = m?.info.removals;
  useEffect(() => { player.skips((out ?? []).filter((r) => r.out).map((r) => [r.from, r.to])); return () => player.skips([]); }, [out]);
  if (!m) return (
    <div className="lf-none"><div className="empty"><h3>Open all of “{asset.name}”</h3><p>CUT puts the whole {clock(lengthOf(asset))} on one timeline, with its sound, subtitles{t ? ' and chapters' : ''}. You can clean it up, take single cuts back, and export it. The recording itself is never changed.</p><Button tone="film" size="lg" busy={!!busy} onClick={() => void run('open', async () => { await longApi.master(project.id, { assetId }); })}>Open the full version</Button></div></div>
  );
  const seq = m.sequence, now = cutSeconds(seq), gone = m.info.removals.filter((r) => r.out), saved = gone.reduce((n, r) => n + r.to - r.from, 0);
  const level = (l: MasterInfo['level']) => run('level', async () => { const { cleanup: c } = await longApi.cleanup(project.id, seq.id, l); toast(l === 'none' ? 'Everything is back in.' : `Took out ${plural(c.removed, 'place')}, ${clock(c.seconds)} in all.`, 'ok', c.kept.length ? { detail: `${plural(c.kept.length, 'place')} stayed, because the master was changed by hand there.` } : {}); });
  return (
    <div className="lf-full">
      <Overview project={project} assetId={assetId} seconds={lengthOf(asset)} transcript={t} chapters={m.info.chapters} removals={m.info.removals} selects={inOrder(project).filter((s) => s.assetId === assetId && s.status !== 'rejected')} onSelect={(id) => { useLong.getState().set({ view: 'selects', current: id }); }} />
      <div className="lf-columns full">
        <section className="lf-list" aria-label="What was taken out">
          {own.length > 1 && <Segmented size="sm" label="Which version" value={seq.id} options={own.map((x) => ({ value: x.sequence.id, label: x.info.groupId ? 'All angles' : 'One camera' }))} onChange={setChosen} />}
          <header className="lf-clean"><h2>Clean-up</h2><Segmented label="How much to clean up" value={m.info.level} options={LEVELS} onChange={(l) => void level(l)} />{busy === 'level' && <ProgressBar value={null} label="Cleaning up" color="var(--film)" />}</header>
          <p className="lf-saved"><b className="mono">{clock(now)}</b>{saved > 0.5 ? <> after taking out <b className="mono">{clock(saved)}</b> in {plural(gone.length, 'place')}. Laughter, breaths and the pause before a last line stay in.</> : <>, as it was recorded. Choose light or tight, and every single cut can be put back.</>}</p>
          {m.info.removals.length > 0 && <Removals seqId={seq.id} info={m.info} />}
        </section>
        <section className="lf-stage" aria-label="The full version">
          <Player project={project} assetId={assetId} />
          <p className="quiet lf-tip">Plays the recording and jumps over what was taken out. {seq.tracks.find((x) => x.id === m.info.pictureTrack)?.clips.some((c) => c.kind === 'video' && c.angle && c.angle !== assetId) ? 'The other angles are under Angles.' : 'The editor plays the finished picture and sound.'}</p>
          <Export project={project} seqId={seq.id} jobs={jobs} />
          <Chapters project={project} seqId={seq.id} info={m.info} />
          <Subtitles project={project} seqId={seq.id} jobs={jobs} />
          <Excerpts project={project} seqId={seq.id} />
        </section>
        {t && <Words transcript={t} selects={NONE} current={null} removals={m.info.removals} />}
      </div>
    </div>
  );
}

function Export({ project, seqId, jobs }: { project: Project; seqId: string; jobs: Job[] }) {
  const cut = project.cuts.find((c) => c.sequenceId === seqId), exports = useExports((s) => s.byProject[project.id]), r = cut && results({ ...project, cuts: [cut] }, exports ?? [])[0], working = cut && progressOf(cut, jobs.filter(isActive));
  const make = async () => { try { useJobs.getState().put(await api.render(project.id, { sequenceId: seqId, ...(cut && { cutId: cut.id }), settings: { ...DEFAULT_RENDER, quality: savedQuality() } })); } catch (e) { toastError(e, 'The film was not started.'); } };
  return (
    <div className="lf-export">
      <Button tone="light" busy={!!working} onClick={() => void make()}>{r?.file ? 'Export again' : 'Export the full version'}</Button>
      <a className="btn" href={to.edit(project.id, seqId)}><Scissors size={14} />Open in editor</a>
      {r?.file && <a className="btn plain" href={url.file(project.id, r.file.file)} download><Download size={14} />{r.stale ? 'Earlier film' : 'Finished film'}</a>}
      {working && <div className="lf-export-bar"><span className="quiet">{working.label}{working.value ? ` ${Math.round(working.value * 100)}%` : ''}</span><ProgressBar value={working.value} label={working.label} /></div>}
    </div>
  );
}

function Removals({ seqId, info }: { seqId: string; info: MasterInfo }) {
  const [kind, setKind] = useState<RemovalKind | 'all'>('all'), by = useMemo(() => ORDER.flatMap((k) => { const l = info.removals.filter((r) => r.kind === k); return l.length ? [{ k, l }] : []; }), [info.removals]), shown = info.removals.filter((r) => kind === 'all' || r.kind === kind), [most, setMost] = useState(60);
  const toggle = (r: Removal) => change(r.out ? 'Put a piece back' : 'Take a piece out again', (d) => { if (r.out) putBack(d, seqId, r.id); else { const missed = takeOut(d, seqId, [r]); if (missed.length) throw new Error('this place was changed by hand'); } });
  const all = (k: RemovalKind, out: boolean) => change(out ? `Take out ${KINDS[k].toLowerCase()}` : `Put back ${KINDS[k].toLowerCase()}`, (d) => { const l = editLongform(d).masters[seqId].removals.filter((r) => r.kind === k && r.out !== out); if (out) takeOut(d, seqId, l); else for (const r of [...l].sort((a, b) => b.from - a.from)) putBack(d, seqId, r.id); });
  return (
    <>
      <div className="platforms lf-kinds" role="group" aria-label="Show"><button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All {info.removals.length}</button>{by.map(({ k, l }) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{KINDS[k]} {l.length}</button>)}</div>
      {kind !== 'all' && <div className="lf-kind-do">{shown.some((r) => r.out) && <Button size="sm" onClick={() => all(kind, false)}><Undo2 size={13} />Put all of these back</Button>}{shown.some((r) => !r.out) && <Button size="sm" onClick={() => all(kind, true)}>Take all of these out</Button>}</div>}
      <ul className="lf-removals">{shown.slice(0, most).map((r) => (
        <li key={r.id} className={cx(!r.out && 'back')}>
          <button type="button" className="mono" title="Listen to it as it was recorded" onClick={() => player.play(Math.max(0, r.from - 1.5), r.to + 1.5)}><Play size={11} />{clockTenths(r.from)}</button>
          <span>{r.text ? <>“{r.text.length > 90 ? `${r.text.slice(0, 88)}…` : r.text}”</> : r.why}{r.text && r.kind !== 'hesitation' && <small>{r.why.length > 70 ? KINDS[r.kind] : r.why}</small>}</span>
          <span className="mono quiet">{(r.to - r.from).toFixed(1)} s</span>
          <Button size="sm" tone="plain" onClick={() => toggle(r)}>{r.out ? 'Put back' : 'Take out'}</Button>
        </li>
      ))}</ul>
      {shown.length > most && <Button size="sm" onClick={() => setMost((n) => n + 200)}>Show {Math.min(200, shown.length - most)} more</Button>}
    </>
  );
}

function Chapters({ project, seqId, info }: { project: Project; seqId: string; info: MasterInfo }) {
  const seq = project.sequences[seqId], times = chapterTimes(seq, info), text = times.map((c) => `${clock(c.sec)} ${c.title}`).join('\n');
  if (!info.chapters.length) return null;
  const save = (id: string, title: string) => { if (title.trim()) change('Rename a chapter', (d) => { const c = editLongform(d).masters[seqId].chapters.find((x) => x.id === id); if (c) c.title = title.trim(); syncFlags(d); }); };
  return (
    <section className="lf-block" aria-label="Chapters">
      <header><h3>Chapters</h3><Button size="sm" tone="plain" onClick={() => void navigator.clipboard.writeText(text).then(() => toast('The chapter list is on the clipboard.', 'ok'), (e) => toastError(e, 'It was not copied.'))}><Copy size={13} />Copy the list</Button><a className="btn plain sm" href={longApi.subtitlesUrl(project.id, seqId, { format: 'chapters' })} download><Download size={13} />As a file</a></header>
      <ol className="lf-chapter-list">{info.chapters.map((c, i) => { const at = times.find((x) => x.title === c.title); return <li key={c.id}><button type="button" className="mono" onClick={() => player.seek(c.t)}>{at ? clock(at.sec) : '–'}</button><input className="lf-title" defaultValue={c.title} key={c.title} aria-label={`Chapter ${i + 1}`} maxLength={90} onBlur={(e) => { if (e.target.value !== c.title) save(c.id, e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = c.title; e.currentTarget.blur(); } }} />{i > 0 && <IconButton size="sm" label={`Remove the chapter “${c.title}”`} onClick={() => change('Remove a chapter', (d) => { const x = editLongform(d).masters[seqId]; x.chapters = x.chapters.filter((y) => y.id !== c.id); syncFlags(d); })}><X size={13} /></IconButton>}</li>; })}</ol>
      <p className="quiet">Times follow the clean-up. The list is also in the description that comes with the export.</p>
    </section>
  );
}

function Excerpts({ project, seqId }: { project: Project; seqId: string }) {
  const list = excerptsOf(project).filter((e) => e.sequence.parent?.sequenceId === seqId), fps = project.sequences[seqId].fps;
  if (!list.length) return null;
  return <section className="lf-block" aria-label="Excerpts"><header><h3>Short cuts from this recording</h3></header><ul className="lf-excerpts">{list.map(({ cut, sequence, source }) => <li key={cut.id}><button type="button" className="mono" onClick={() => player.play(source.t0, source.t1)} title="Play the source"><Play size={11} />{clock(framesToSec(sequence.parent!.from, fps))}</button><span>{cut.name}<small>{PLATFORM_NAME[cut.destination]}, from {clock(source.t0)} to {clock(source.t1)} in the recording</small></span><a className="btn plain sm" href={to.edit(project.id, sequence.id)}>Editor</a></li>)}</ul><p className="quiet">They are timelines of their own. Changing the full version does not change them, and the other way round.</p></section>;
}
