import { ChartSpline, History, Redo2, Settings2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { mod } from '../lib/format.ts';
import { to, type Route } from '../router.ts';
import { useConnection } from '../state/events.ts';
import { useProject } from '../state/project.ts';
import { toastError, useUi } from '../state/ui.ts';
import { Button, cx, IconButton } from '../ui/index.tsx';
import { Mark } from '../ui/Mark.tsx';
import { VersionsSheet } from '../versions/VersionsSheet.tsx';

async function renameProject(id: string, name: string): Promise<void> {
  try { await api.updateProject(id, { name }); await useProject.getState().refresh(); } catch (e) { toastError(e, 'The name was not changed.'); }
}

function ProjectName({ id, name }: { id: string; name: string }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <button type="button" className="crumb-name clamp-1" title={`${name}\nClick to rename`} onClick={() => setEditing(true)}>{name}</button>;
  const save = (v: string) => { setEditing(false); if (v.trim() && v.trim() !== name) void renameProject(id, v.trim()); };
  return <input className="input" autoFocus aria-label="Project name" defaultValue={name} maxLength={120} onFocus={(e) => e.target.select()} onBlur={(e) => save(e.target.value)}
    onKeyDown={(e) => { if (e.key === 'Enter') save(e.currentTarget.value); if (e.key === 'Escape') setEditing(false); }} />;
}

export function TopBar({ route }: { route: Route }) {
  const { payload, saving, undo, redo } = useProject();
  const connection = useConnection((s) => s.state);
  const setSetupOpen = useUi((s) => s.setSetupOpen);
  const [versions, setVersions] = useState(false);
  const inProject = 'id' in route && payload?.project.id === route.id;
  const editing = route.page === 'edit', insights = route.page === 'insights';

  useEffect(() => { document.title = inProject ? `${payload.project.name} · CUT` : 'CUT'; }, [inProject, payload?.project.name]);
  // The editor binds its own undo keys because it also has to handle its text fields.
  useEffect(() => {
    if (!inProject || editing) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest?.('input, textarea, select, dialog')) return;
      e.preventDefault();
      void (e.shiftKey ? redo() : undo());
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [inProject, editing, undo, redo]);

  return (
    <header className="topbar">
      <a className="brandmark" href={to.home()} aria-label="CUT, all projects"><Mark size={22} />CUT</a>
      {inProject && (
        <nav className="crumb" aria-label="Project">
          {editing || insights ? <><a className="crumb-name clamp-1" href={to.project(route.id)}>{payload.project.name}</a><span className="quiet" aria-hidden>/</span><span className="crumb-name clamp-1">{editing ? payload.project.sequences[route.sequenceId]?.name ?? 'Editor' : 'After posting'}</span></>
            : <ProjectName key={payload.project.name} id={route.id} name={payload.project.name} />}
          <span className={cx('save-state', saving === 'offline' && 'unsaved')} role="status">{saving === 'saved' ? 'Saved' : saving === 'saving' ? 'Saving' : 'Not saved yet'}</span>
        </nav>
      )}
      <span className="spacer" />
      {inProject && (
        <>
          <IconButton label={payload.undoLabel ? `Undo ${payload.undoLabel} (${mod}Z)` : `Undo (${mod}Z)`} disabled={!payload.canUndo} onClick={() => void undo()}><Undo2 size={16} /></IconButton>
          <IconButton label={payload.redoLabel ? `Redo ${payload.redoLabel}` : 'Redo'} disabled={!payload.canRedo} onClick={() => void redo()}><Redo2 size={16} /></IconButton>
          <Button tone="plain" onClick={() => setVersions(true)}><History size={16} /><span className="wide-only">Versions</span></Button>
        </>
      )}
      <a className={cx('btn plain', insights && 'here')} href={to.insights(inProject ? route.id : undefined)} aria-current={insights ? 'page' : undefined}><ChartSpline size={16} /><span className="wide-only">After posting</span></a>
      <Button tone="plain" onClick={() => setSetupOpen(true)}><Settings2 size={16} /><span className="wide-only">Setup</span>
        {connection === 'offline' && <span className="dot" style={{ '--dot': 'var(--warn)' } as React.CSSProperties} aria-label="Server not answering" />}
      </Button>
      {versions && inProject && <VersionsSheet projectId={route.id} onClose={() => setVersions(false)} />}
    </header>
  );
}
