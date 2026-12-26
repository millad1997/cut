import { lazy, Suspense, useEffect } from 'react';
import { Home } from './home/Home.tsx';
import { ProjectPage } from './project/ProjectPage.tsx';
import { parseRoute, to, useHash } from './router.ts';
import { SetupSheet } from './setup/SetupSheet.tsx';
import { connectEvents, onServerEvent, useConnection } from './state/events.ts';
import { useJobs } from './state/jobs.ts';
import { useProject } from './state/project.ts';
import { toast, useUi } from './state/ui.ts';
import { TopBar } from './shell/TopBar.tsx';
import './shell/shell.css';
import { Toasts } from './ui/index.tsx';

const Editor = lazy(async () => ({ default: (await import('./editor/index.tsx')).Editor }));
const Longform = lazy(async () => ({ default: (await import('./longform/Longform.tsx')).LongformPage }));
const Insights = lazy(async () => ({ default: (await import('./insights/Insights.tsx')).Insights }));

function OfflineBanner() {
  const state = useConnection((s) => s.state);
  const saving = useProject((s) => s.saving);
  if (state !== 'offline' && saving !== 'offline') return null;
  return (
    <div className="server-gone" role="status">
      <strong>CUT’s local server is not answering.</strong> Start it again with <code>./cut</code> in the CUT folder; this page reconnects by itself.
      {saving === 'offline' && ' Your latest edits are kept in this tab until then, so leave it open.'}
    </div>
  );
}

export function App() {
  const route = parseRoute(useHash());
  const setupOpen = useUi((s) => s.setupOpen), setSetupOpen = useUi((s) => s.setSetupOpen);
  const projectId = 'id' in route ? route.id : undefined;

  useEffect(() => {
    connectEvents();
    void useJobs.getState().load().catch(() => {}); // the banner reports an unreachable server
    return onServerEvent((e) => { if (e.type === 'notice') toast(e.message, e.level); });
  }, []);
  useEffect(() => { if (projectId) void useProject.getState().load(projectId); }, [projectId]);

  return (
    <div className="app">
      <TopBar route={route} />
      <OfflineBanner />
      <main className="app-main" key={route.page === 'edit' ? 'edit' : route.page}>
        {route.page === 'home' && <Home />}
        {route.page === 'project' && <ProjectPage key={route.id} id={route.id} />}
        {route.page === 'edit' && <EditRoute sequenceId={route.sequenceId} projectId={route.id} />}
        {route.page === 'long' && <Suspense fallback={<div className="page-message quiet" aria-busy>Opening your recordings</div>}><Longform key={route.id} id={route.id} /></Suspense>}
        {route.page === 'insights' && <Suspense fallback={<div className="page-message quiet" aria-busy>Opening your posts</div>}><Insights route={route} /></Suspense>}
        {route.page === 'missing' && <div className="page-message"><h1>There is nothing at this address.</h1><p><a className="link" href={to.home()}>Go to your projects</a></p></div>}
      </main>
      {setupOpen && <SetupSheet onClose={() => setSetupOpen(false)} />}
      <Toasts />
    </div>
  );
}

function EditRoute({ projectId, sequenceId }: { projectId: string; sequenceId: string }) {
  const { payload, status, error } = useProject();
  if (status === 'error') return <div className="page-message"><h1>This project did not open.</h1><p>{error}</p><p><a className="link" href={to.home()}>Go to your projects</a></p></div>;
  if (!payload || payload.project.id !== projectId) return <div className="page-message quiet" aria-busy>Opening the project</div>;
  if (!payload.project.sequences[sequenceId]) return <div className="page-message"><h1>This cut is no longer in the project.</h1><p>It may have been replaced or undone. <a className="link" href={to.project(projectId)}>Go back to the project</a></p></div>;
  return <Suspense fallback={<div className="page-message quiet" aria-busy>Opening the editor</div>}><Editor sequenceId={sequenceId} /></Suspense>;
}
