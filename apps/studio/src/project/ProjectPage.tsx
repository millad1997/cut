import { useEffect, useMemo, useState } from 'react';
import { Films } from '../films/Films.tsx';
import { isFilm } from '../films/model.ts';
import { useDropTarget } from '../home/useDropTarget.ts';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { addMaterial } from '../state/intake.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { useLives } from '../state/lives.ts';
import { askForLongform } from '../state/longform.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx, Note } from '../ui/index.tsx';
import { Ideas, type Picks } from './Ideas.tsx';
import { JobList } from './JobList.tsx';
import { MakeBar } from './MakeBar.tsx';
import { batchResults, results, studios } from './model.ts';
import { ResearchPanel } from './ResearchPanel.tsx';
import { Results } from './Results.tsx';
import { SourcePanel } from './SourcePanel.tsx';
import { WhatIsShown } from './WhatIsShown.tsx';
import './project.css';

export function ProjectPage({ id }: { id: string }) {
  const { payload, status, error, load } = useProject();
  const exports = useExports((s) => s.byProject[id]);
  const jobs = useProjectJobs(id);
  const [picks, setPicks] = useState<Picks>({});
  const { hot, handlers } = useDropTarget((picked) => void addMaterial(id, { picked }));

  useEffect(() => {
    useExports.getState().load(id).catch((e) => toastError(e, 'The finished files could not be listed.'));
    void useJobs.getState().load(id).catch(() => {});
    void useLives.getState().load(id).catch(() => {}); // none are listed until the server answers
    void askForLongform();
  }, [id]);

  const project = payload?.project.id === id ? payload.project : null;
  const all = useMemo(() => (project ? results(project, exports ?? []) : []), [project, exports]);
  const batches = useMemo(() => batchResults(all.filter((r) => !isFilm(r)), jobs), [all, jobs]), films = useMemo(() => all.filter(isFilm), [all]);

  if (status === 'error' && !project) {
    return <div className="page-message"><h1>This project did not open.</h1><p>{error}</p><p><Button onClick={() => void load(id)}>Try again</Button> <a className="link" href={to.home()}>All projects</a></p></div>;
  }
  if (!project) return <div className="project" aria-busy><div className="rail"><div className="skeleton" style={{ height: 320 }} /></div><div className="work"><div className="skeleton" style={{ height: 88 }} /><div className="skeleton" style={{ height: 420 }} /></div></div>;

  const kinds = studios(project);
  const active = jobs.filter(isActive);
  return (
    <div className={cx('project', hot && 'hot', kinds.web && !kinds.film && 'only-web', kinds.film && !kinds.web && 'only-film', !kinds.web && !kinds.film && 'no-source')} {...handlers}>
      <SourcePanel project={project} jobs={active} />
      <div className="work"><div className="work-main">
        {payload!.recovered && <Note>CUT closed unexpectedly last time. Everything up to your last change was recovered.</Note>}
        <MakeBar project={project} jobs={active} picks={picks} onClear={() => setPicks({})} />
        <WhatIsShown project={project} />
        <JobList jobs={jobs} />
        <Results project={project} batches={batches} jobs={active} />
        <Films project={project} films={films} jobs={active} />
      </div><div className="work-side">
        <Ideas project={project} jobs={active} picks={picks} onPicks={setPicks} />
        <ResearchPanel project={project} jobs={active} />
      </div></div>
      {hot && <div className="drop-veil" aria-hidden><p>Let go to add this footage to {project.name}</p></div>}
    </div>
  );
}
