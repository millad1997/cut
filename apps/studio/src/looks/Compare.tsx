/** The original and the styled copy, side by side and in step, with everything that is different in words. */
import { framesToSec, type Cut, type Project } from '@cut/core';
import type { LearnedLook } from '@cut/reference/look.ts';
import { Pause, Play, Scissors, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clockTenths } from '../lib/format.ts';
import { PLATFORM_NAME, results } from '../project/model.ts';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { usePlayback } from '../state/playback.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, IconButton, Note, ProgressBar } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { looksApi } from './api.ts';
import { pairs } from './model.ts';
import { useTogether } from './together.ts';

export function Compare({ project, look, onClose }: { project: Project; look: LearnedLook; onClose(): void }) {
  const list = useMemo(() => pairs(project, look), [project, look]), [chosen, setChosen] = useState<string>(''), [busy, setBusy] = useState(false), [sound, setSound] = useState<0 | 1 | null>(null);
  const exports = useExports((s) => s.byProject[project.id]), jobs = useProjectJobs(project.id), all = useMemo(() => results(project, exports ?? []), [project, exports]);
  const pair = list.find((p) => p.original.id === chosen) ?? list.find((p) => p.styled) ?? list[0], job = jobs.find((j) => j.kind === 'reference' && j.input.lookId === look.id && j.input.cutId === pair?.original.id && isActive(j));
  const failed = jobs.find((j) => j.kind === 'reference' && j.input.cutId === pair?.original.id && j.input.lookId === look.id), problem = failed?.state === 'failed' ? failed.error : null;
  const seq = pair && project.sequences[pair.original.sequenceId], seconds = seq ? framesToSec(seq.duration, seq.fps) : 1, play = useTogether(`${pair?.original.id} ${pair?.styled?.id}`, seconds);
  useEffect(() => { usePlayback.getState().setSounding(null); }, []);
  if (!pair || !seq) return <aside className="look-compare"><h3>Original and styled</h3><p className="quiet">Make your cuts first. Then you can see any of them in this look, next to the original. New cuts can also use this look from the start.</p></aside>;

  const apply = async () => { setBusy(true); try { useJobs.getState().put(await looksApi.apply(project.id, look.id, { cutId: pair.original.id, quality: 'draft', ...(pair.styled && { replace: pair.styled.id }) })); } catch (e) { toastError(e, 'The copy was not made.'); } finally { setBusy(false); } };
  const remove = async () => { try { await looksApi.drop(project.id, pair.styled!.id); await useProject.getState().refresh(); toast('Removed the styled copy.', 'ok', { action: { label: 'Undo', run: () => void useProject.getState().undo() } }); } catch (e) { toastError(e, 'The copy was not removed.'); } };
  const fileOf = (cut: Cut | null) => { const r = cut && all.find((x) => x.cut.id === cut.id); return r?.file && !r.stale ? r.file : undefined; };
  const files = [fileOf(pair.original), fileOf(pair.styled)], frame = Math.min(seq.duration - 1, Math.round((play.now * seq.fps.num) / seq.fps.den));
  const step = job?.stages.findLast((s) => s.state === 'running');

  const side = (i: 0 | 1, cut: Cut | null, name: string) => {
    const file = files[i], s = cut && project.sequences[cut.sequenceId];
    return (
      <figure className={cx('look-side', i === 1 && 'styled')}>
        <figcaption><b>{name}</b>{file && <IconButton size="sm" label={sound === i ? 'Sound off' : `Hear the ${name.toLowerCase()}`} onClick={() => setSound(sound === i ? null : i)}>{sound === i ? <Volume2 size={14} /> : <VolumeX size={14} />}</IconButton>}</figcaption>
        <div className={cx('phone-screen', seq.width > seq.height && 'wide')} style={{ aspectRatio: seq.width / seq.height }}>
          {file ? <video key={file.id} ref={play.bind(i)} src={url.file(project.id, file.file)} poster={s ? url.still(project.id, s.id, 0, 540, contentHash(project, s.id)) : undefined} muted={sound !== i} playsInline preload="auto" aria-label={name} onClick={play.toggle} />
            : s ? <Picture src={url.still(project.id, s.id, frame, 540, contentHash(project, s.id))} alt={`${name}, still frame`} /> : <div className="look-empty">{job ? null : <p>Nothing here yet.</p>}</div>}
          {s && !file && <span className="phone-tag">Still frame, no video yet</span>}
        </div>
      </figure>
    );
  };
  return (
    <aside className="look-compare" aria-label="Original and styled">
      <header><h3>Original and styled</h3>
        {list.length > 1 && <select className="select" aria-label="Cut to compare" value={pair.original.id} onChange={(e) => { setChosen(e.target.value); setSound(null); }}>{list.map((p) => <option key={p.original.id} value={p.original.id}>{PLATFORM_NAME[p.original.destination]}: {p.original.name}{p.styled ? ' (styled)' : ''}</option>)}</select>}
      </header>
      <div className={cx('look-pair', seq.width > seq.height && 'wide')}>{side(0, pair.original, 'Original')}{side(1, pair.styled, 'Styled')}</div>
      <div className="look-transport">
        <IconButton tone="light" label={play.playing ? 'Pause' : 'Play both'} disabled={!files[0] && !files[1]} onClick={play.toggle}>{play.playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</IconButton>
        <span className="scrub"><input type="range" min={0} max={seconds} step={1 / 30} value={Math.min(play.now, seconds)} aria-label="Position in both" aria-valuetext={clockTenths(play.now)} onChange={(e) => play.seek(Number(e.target.value))} style={{ '--at': `${(Math.min(play.now, seconds) / seconds) * 100}%` } as React.CSSProperties} /></span>
        <span className="mono">{clockTenths(play.now)}</span>
      </div>
      {job ? <div className="look-working"><p>{step?.label ?? 'Waiting its turn'}{step?.progress ? <span className="mono"> {Math.round(step.progress * 100)}%</span> : null}</p><ProgressBar value={job.progress} label={job.title} /><Button size="sm" tone="plain" onClick={() => void useJobs.getState().cancel(job.id)}>Cancel</Button></div>
        : <div className="look-actions">
          <Button tone={pair.styled && !pair.behind ? undefined : 'light'} busy={busy} onClick={() => void apply()}>{!pair.styled ? 'Style a copy' : pair.behind ? 'Update the copy' : 'Style it again'}</Button>
          {pair.styled && <><a className="btn plain" href={to.edit(project.id, pair.styled.sequenceId)} onClick={onClose}><Scissors size={14} />Edit the copy</a><IconButton label="Remove the copy" onClick={() => void remove()}><Trash2 size={15} /></IconButton></>}
        </div>}
      {problem && !job && <Note tone="error">{problem.message}{problem.hint && ` ${problem.hint}`}</Note>}
      {!job && pair.behind && <p className="look-odd">You changed the look after this copy was made.</p>}
      {!job && pair.styled && (!files[0] || !files[1]) && <Button size="sm" onClick={() => void missing(project, [pair.original, pair.styled!].filter((_, i) => !files[i]))}>Make both playable</Button>}
      {pair.record ? <div className="look-changes"><h4>What is different</h4><ul>{pair.record.changes.map((c) => <li key={c.text}>{c.text}</li>)}</ul>{pair.record.skipped.length > 0 && <><h4>What stayed, and why</h4><ul className="quiet">{pair.record.skipped.map((c) => <li key={c.text}>{c.text}</li>)}</ul></>}<p className="quiet">Same scenes, words, order and length as the original.</p></div>
        : !job && <p className="quiet">CUT styles a copy. Your cut stays as it is, with the same scenes, words, order and length in both.</p>}
    </aside>
  );
}
async function missing(project: Project, cuts: Cut[]): Promise<void> {
  for (const c of cuts) try { useJobs.getState().put(await api.render(project.id, { sequenceId: c.sequenceId, cutId: c.id, settings: { quality: 'draft', container: 'mp4', scale: 1, alpha: false, music: 'full', captions: 'burned', encoder: 'auto', stems: false } })); } catch (e) { toastError(e, 'The video was not started.'); }
}
