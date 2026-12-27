/** Supplying one to three reference videos. Files only: CUT does not fetch videos from other sites. */
import type { Job, Project } from '@cut/core';
import { Film, FolderOpen, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BrowseDialog } from '../browse/BrowseDialog.tsx';
import { useDropTarget } from '../home/useDropTarget.ts';
import { baseName, bytes } from '../lib/format.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, IconButton, Note, ProgressBar } from '../ui/index.tsx';
import { looksApi } from './api.ts';

type Source = { file: File } | { path: string };
const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mpg|mpeg|3gp|wmv|mxf)$/i, MOST = 3;
export const learnJob = (jobs: Job[]): Job | undefined => jobs.find((j) => j.kind === 'reference' && !j.input.cutId && isActive(j));

export function Learn({ project, onLearned }: { project: Project; onLearned(id: string): void }) {
  const jobs = useProjectJobs(project.id), job = learnJob(jobs), [list, setList] = useState<Source[]>([]), [label, setLabel] = useState(''), [busy, setBusy] = useState(false), [browsing, setBrowsing] = useState(false), input = useRef<HTMLInputElement>(null), watched = useRef<string | null>(job?.id ?? null);
  if (job) watched.current = job.id;
  const last = jobs.find((j) => j.id === watched.current), problem = last?.state === 'failed' ? last.error : null;
  useEffect(() => {
    if (last?.state !== 'done' || typeof last.result?.lookId !== 'string') return;
    const id = last.result.lookId; watched.current = null;
    void useProject.getState().refresh().then(() => onLearned(id));
  }, [last?.state, last?.result, onLearned]);

  const add = (more: Source[]) => { const ok = more.filter((s) => VIDEO.test('file' in s ? s.file.name : s.path)), all = [...list, ...ok]; if (ok.length < more.length) toast('A reference has to be a video file.', 'warn'); if (all.length > MOST) toast('Up to three references. The others were left out.', 'warn'); setList(all.slice(0, MOST)); };
  const { hot, handlers } = useDropTarget((p) => add(p.media.map((file) => ({ file }))));
  const start = async () => {
    setBusy(true);
    try {
      const files = list.flatMap((s) => ('file' in s ? [s.file] : [])), paths = list.flatMap((s) => ('path' in s ? [s.path] : []));
      if (files.length && paths.length) { toast('Drop the files or choose them by folder, not both at once.', 'warn'); return; }
      const j = await looksApi.learn(project.id, files.length ? { files } : { paths }, label.trim());
      watched.current = j.id; useJobs.getState().put(j); setList([]);
    } catch (e) { toastError(e, 'The references were not read.'); } finally { setBusy(false); }
  };

  if (job) {
    const step = job.stages.findLast((s) => s.state === 'running');
    return (
      <div className="learn">
        <h3>{job.title}</h3>
        <ol className="learn-steps">{job.stages.map((s) => <li key={s.id} className={s.state}><span>{s.label}</span><ProgressBar value={s.state === 'done' ? 1 : s.state === 'running' ? (s.progress ?? null) : 0} label={s.label} /><small>{s.id === step?.id ? s.detail : s.state === 'done' ? 'Done' : s.state === 'failed' ? s.detail : ''}</small></li>)}</ol>
        <p className="quiet">You can close this. The look appears here when it is ready.</p>
        <Button size="sm" onClick={() => void useJobs.getState().cancel(job.id)}>Cancel</Button>
      </div>
    );
  }
  return (
    <div className="learn">
      <div className="learn-head"><h3>Learn a look from videos you like</h3><p>CUT measures how they are cut, lettered, coloured, filmed and mixed, and turns that into a look you can adjust and use here.</p></div>
      {problem && <Note tone="error">{problem.message}{problem.hint && ` ${problem.hint}`}</Note>}
      <div className={cx('learn-drop', hot && 'hot')} {...handlers}>
        <Upload size={20} aria-hidden />
        <p><b>Drop one to three videos here</b></p>
        <div><Button onClick={() => input.current?.click()}>Choose files</Button><Button onClick={() => setBrowsing(true)}><FolderOpen size={14} />Use them where they are</Button></div>
        <input ref={input} type="file" accept="video/*,.mkv,.mts,.mxf" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])].map((file) => ({ file }))); e.target.value = ''; }} />
      </div>
      {list.length > 0 && <ul className="learn-list">{list.map((s, i) => { const name = 'file' in s ? s.file.name : baseName(s.path); return <li key={`${name}${i}`}><Film size={15} aria-hidden /><span className="clamp-1">{name}</span><small className="mono">{'file' in s ? bytes(s.file.size) : ''}</small><IconButton size="sm" label={`Remove ${name}`} onClick={() => setList(list.filter((_, k) => k !== i))}><X size={13} /></IconButton></li>; })}</ul>}
      {list.length > 0 && <form className="learn-go" onSubmit={(e) => { e.preventDefault(); void start(); }}><input className="input" aria-label="Name for this look" placeholder="Name this look (optional)" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /><Button type="submit" tone="light" busy={busy}>Learn this look</Button></form>}
      <ul className="learn-rules">
        <li>Everything is measured on this computer. CUT keeps numbers only: no pictures, faces, logos, words or sound from the reference, and not its file name.</li>
        <li>Dropped files are copied to be measured and deleted right after. Files used where they are stay untouched.</li>
        <li>CUT does not download videos from other sites. Use files you already have.</li>
      </ul>
      {browsing && <BrowseDialog title="Choose reference videos" onClose={() => setBrowsing(false)} onChoose={(paths) => { setBrowsing(false); add(paths.map((path) => ({ path }))); }} />}
    </div>
  );
}
