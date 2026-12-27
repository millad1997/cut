import type { VersionInfo } from '@cut/core';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.ts';
import { dayTime, plural } from '../lib/format.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Dialog, Note } from '../ui/index.tsx';
import { compareProjects } from './diff.ts';
import './versions.css';

export function VersionsSheet({ projectId, onClose }: { projectId: string; onClose(): void }) {
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [error, setError] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [compared, setCompared] = useState<{ id: string; lines: string[] } | null>(null);

  const load = useCallback(() => api.versions(projectId).then((l) => { setList([...l].sort((a, b) => b.createdAt.localeCompare(a.createdAt))); setError(''); }).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => { void load(); }, [load]);
  const doing = async (key: string, run: () => Promise<unknown>, failed: string) => { setBusy(key); try { await run(); } catch (e) { toastError(e, failed); } finally { setBusy(''); } };

  const save = () => doing('save', async () => { await api.saveVersion(projectId, label.trim() || 'Saved version'); setLabel(''); await load(); }, 'The version was not saved.');
  const compare = (v: VersionInfo) => doing(`c${v.id}`, async () => {
    if (compared?.id === v.id) { setCompared(null); return; }
    const { project } = await api.version(projectId, v.id), now = useProject.getState().payload?.project;
    if (now) setCompared({ id: v.id, lines: compareProjects(project, now) });
  }, 'That version could not be read.');
  const restore = (v: VersionInfo) => doing(`r${v.id}`, async () => {
    await api.restoreVersion(projectId, v.id);
    await useProject.getState().refresh();
    toast(`Went back to “${v.label}”.`, 'ok', { action: { label: 'Undo', run: () => void useProject.getState().undo() } });
    await load();
  }, 'That version was not restored.');

  return (
    <Dialog sheet title="Versions" onClose={onClose}>
      <p className="versions-intro">CUT keeps a version before every big change. Save one yourself when you like where things are.</p>
      <form className="versions-new" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input className="input" placeholder="Name this version" aria-label="Version name" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
        <Button type="submit" tone="light" busy={busy === 'save'}>Save version</Button>
      </form>
      {error && <Note tone="error" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Note>}
      {!list && !error && <div className="skeleton" style={{ height: 160 }} />}
      {list && !list.length && <p className="quiet">No versions yet. The first one is kept when CUT makes your cuts.</p>}
      <ol className="versions">
        {list?.map((v) => (
          <li key={v.id}>
            <div className="version-row">
              <div><h3>{v.label}</h3><p>{dayTime(v.createdAt)}, {v.cuts ? plural(v.cuts, 'cut') : 'no cuts'}{v.auto ? ', kept automatically' : ''}</p></div>
              <Button size="sm" tone="plain" aria-expanded={compared?.id === v.id} busy={busy === `c${v.id}`} onClick={() => void compare(v)}>Compare</Button>
              <Button size="sm" busy={busy === `r${v.id}`} onClick={() => void restore(v)}>Go back to this</Button>
            </div>
            {compared?.id === v.id && <ul className="version-diff">{compared.lines.length ? compared.lines.map((l) => <li key={l}>{l}</li>) : <li>Nothing visible has changed since this version.</li>}</ul>}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
