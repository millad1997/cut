import { useState } from 'react';
import { startProject } from '../state/intake.ts';
import { ProjectBrowser } from './ProjectBrowser.tsx';
import { SourcePair } from './SourcePair.tsx';
import './home.css';

export function Home() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="home">
      <h1 className="sr-only">Start a project</h1>
      <SourcePair busy={busy} onStart={async (m) => { setBusy(true); try { return await startProject(m); } finally { setBusy(false); } }} />
      <ProjectBrowser />
    </div>
  );
}
