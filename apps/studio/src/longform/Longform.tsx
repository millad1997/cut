/** Long recordings: choose passages, make them into shorts, keep the full version, switch angles, tell one story from many files. */
import type { Project } from '@cut/core';
import { longform, masterFor } from '@cut/footage/long/model.ts';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { url } from '../api.ts';
import { clock } from '../lib/format.ts';
import { JobList } from '../project/JobList.tsx';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { useJobs, useProjectJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { cx, Note, Segmented } from '../ui/index.tsx';
import { Angles } from './Angles.tsx';
import { Full } from './Full.tsx';
import './longform.css';
import { Selects } from './Selects.tsx';
import { lengthOf, player, recordings, talking, transcriptOf, useLong, type View } from './state.ts';
import { Story } from './Story.tsx';

const VIEWS: { value: View; label: string; title: string }[] = [
  { value: 'selects', label: 'Selects', title: 'Passages that stand alone, for shorts' }, { value: 'full', label: 'Full version', title: 'The whole recording, cleaned up, with chapters and subtitles' },
  { value: 'angles', label: 'Angles', title: 'Several cameras at one event' }, { value: 'story', label: 'One story', title: 'A longer piece from several recordings' },
];
export function LongformPage({ id }: { id: string }) {
  const { payload, status, error } = useProject(), project = payload?.project.id === id ? payload.project : null, jobs = useProjectJobs(id);
  useEffect(() => { void useJobs.getState().load(id).catch(() => {}); void useExports.getState().load(id).catch(() => {}); }, [id]);
  if (status === 'error' && !project) return <div className="page-message"><h1>This project did not open.</h1><p>{error}</p></div>;
  if (!project) return <div className="lf" aria-busy><div className="skeleton" style={{ height: 120, margin: 20 }} /></div>;
  return <Page project={project} jobs={jobs} />;
}

function Page({ project, jobs }: { project: Project; jobs: ReturnType<typeof useProjectJobs> }) {
  const { view, assetId, set } = useLong(), talk = useMemo(() => talking(project), [project.assets, project.transcripts]), all = useMemo(() => recordings(project), [project.assets]);
  // The longest recording with speech is what somebody most likely came for.
  const id = assetId && project.assets[assetId] ? assetId : talk[0]?.id ?? all[0]?.id ?? null;
  useEffect(() => { if (id !== assetId) set({ assetId: id }); }, [id, assetId]);
  // A run that failed is no news any more once the same thing worked.
  const mine = jobs.filter((j) => ['shorts', 'again', 'angles', 'tale', 'translate'].includes(String(j.input.task))), about = (j: (typeof jobs)[number]) => JSON.stringify([j.input.task, j.input.cutId, j.input.sequenceId]);
  const busy = mine.filter((j) => (j.state !== 'failed' && j.state !== 'cancelled') || !mine.some((k) => k.state === 'done' && about(k) === about(j) && k.createdAt > j.createdAt)), reading = jobs.some((j) => j.kind === 'media' && !j.input.task && (j.state === 'running' || j.state === 'queued'));
  return (
    <div className="lf">
      <header className="lf-top">
        <a className="btn plain" href={to.project(project.id)}><ArrowLeft size={15} />Project</a>
        <Segmented label="What to work on" value={view} options={VIEWS} onChange={(v) => { player.pause(); set({ view: v }); }} />
        {(view === 'selects' || view === 'full') && all.length > 1 && <select className="select lf-pick" aria-label="Recording" value={id ?? ''} onChange={(e) => { player.pause(); set({ assetId: e.target.value, current: null }); }}>{all.map((a) => <option key={a.id} value={a.id}>{a.name}, {clock(lengthOf(a))}{masterFor(project, a.id) ? ', opened' : ''}</option>)}</select>}
        <span className="lf-space" />
      </header>
      {busy.length > 0 && <div className="lf-jobs"><JobList jobs={busy} /></div>}
      {!all.length ? <div className="lf-none"><div className="empty"><h3>There is no recording in this project yet.</h3><p>Add a long video or an episode on the project page. CUT listens to it once, and everything here works from that.</p><a className="link" href={to.project(project.id)}>Add footage</a></div></div>
        : reading && !talk.length ? <div className="lf-none"><JobList jobs={jobs.filter((j) => j.kind === 'media')} /><Note>CUT is listening to the recording. This page opens by itself when it is done.</Note></div>
          : view === 'selects' ? <Selects key={id} project={project} assetId={id!} jobs={jobs} /> : view === 'full' ? <Full key={id} project={project} assetId={id!} jobs={jobs} /> : view === 'angles' ? <Angles project={project} jobs={jobs} /> : <Story project={project} jobs={jobs} />}
    </div>
  );
}

/** The one player of this page. It plays the light copy, which starts at once even in an hour of video. */
export function Player({ project, assetId, className }: { project: Project; assetId: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null), a = project.assets[assetId], src = a.derived.proxy ? url.file(project.id, a.derived.proxy) : a.kind === 'audio' && a.derived.audio ? url.file(project.id, a.derived.audio) : url.original(project.id, a.id), t = transcriptOf(project, assetId);
  useEffect(() => { player.attach(ref.current); return () => player.attach(null); }, [src]);
  useEffect(() => { player.reads(t); return () => player.reads(null); }, [t, src]);
  return <div className={cx('lf-player', className)} style={{ '--shape': a.video ? a.video.width / a.video.height : 16 / 9 } as React.CSSProperties}><video ref={ref} src={src} controls playsInline preload="auto" aria-label={a.name} /></div>;
}
export const hasSelects = (p: Project): boolean => !!longform(p).selects;
