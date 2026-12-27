/** Everything a person can do with one cut or film. The same in both places, so nothing has to be learned twice. */
import { collectDeps, type Project } from '@cut/core';
import { Download, Mic, MousePointerClick, Scissors, SlidersHorizontal } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { LiveList } from '../live/LiveList.tsx';
import { to } from '../router.ts';
import { useLives } from '../state/lives.ts';
import { toastError } from '../state/ui.ts';
import { Button, Menu } from '../ui/index.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { downloads } from './Facts.tsx';
import type { Result } from './model.ts';

const LiveDialog = lazy(async () => ({ default: (await import('../live/LiveDialog.tsx')).LiveDialog }));
const VoiceDialog = lazy(async () => ({ default: (await import('../voice/VoiceDialog.tsx')).VoiceDialog }));

export const revealFile = async (projectId: string, exportId: string): Promise<void> => { try { await api.reveal(projectId, exportId); } catch (e) { toastError(e); } };

export function CutActions({ project, r }: { project: Project; r: Result }) {
  const { cut, sequence, file } = r, [open, setOpen] = useState<'export' | 'live' | 'voice' | null>(null), close = () => setOpen(null);
  const showsPage = useMemo(() => collectDeps(project, sequence.id).captures.size > 0, [project, sequence.id]);
  const lives = (useLives((s) => s.byProject[project.id]) ?? []).filter((l) => l.sequenceId === sequence.id);
  return (
    <div className="cut-actions-all">
      <div className="cut-actions">
        <a className="btn" href={to.edit(project.id, sequence.id)} aria-label={`Open in editor, ${cut.name}`}><Scissors size={14} />Open in editor</a>
        <Button aria-label={`Export ${cut.name}`} onClick={() => setOpen('export')}><SlidersHorizontal size={14} />Export</Button>
        <Menu label={`Download files of ${cut.name}`} className="icon" trigger={<Download size={16} />} items={downloads(project, file, () => void revealFile(project.id, file!.id))} />
      </div>
      <div className="cut-extras">
        <Button size="sm" tone="plain" aria-label={`Use your voice in ${cut.name}`} title="Record yourself, or add a recording, in place of the narration" onClick={() => setOpen('voice')}><Mic size={13} />Use your voice</Button>
        {showsPage && <Button size="sm" tone="plain" aria-label={`Make it interactive, ${cut.name}`} title="A web player that stops at one moment and lets people use the real page" onClick={() => setOpen('live')}><MousePointerClick size={13} />Make it interactive</Button>}
      </div>
      {lives.length > 0 && <LiveList project={project} lives={lives} />}
      {open === 'export' && <ExportDialog project={project} r={r} onClose={close} />}
      {open === 'live' && <Suspense fallback={null}><LiveDialog project={project} r={r} onClose={close} /></Suspense>}
      {open === 'voice' && <Suspense fallback={null}><VoiceDialog project={project} r={r} onClose={close} /></Suspense>}
    </div>
  );
}
