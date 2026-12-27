import type { ProjectSummary } from '@cut/core';
import { Copy, Ellipsis, FolderOpen, Pencil, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiFailure, url } from '../api.ts';
import { ago, baseName, clock, plural } from '../lib/format.ts';
import { navigate, to } from '../router.ts';
import { openCuts, useUploads } from '../state/intake.ts';
import { onReconnect, onServerEvent } from '../state/events.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Menu, Note, Segmented } from '../ui/index.tsx';
import { Mark } from '../ui/Mark.tsx';
import { Picture } from '../ui/Picture.tsx';

type Filter = 'all' | 'website' | 'footage' | 'both';
const isBoth = (p: ProjectSummary) => p.studios.length > 1;
const matches = (p: ProjectSummary, f: Filter) => f === 'all' || (f === 'both' ? isBoth(p) : p.studios.includes(f));

export function ProjectBrowser() {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try { setList(await api.projects()); setError(null); }
    catch (e) { setError(e instanceof ApiFailure ? e : new ApiFailure(500, String(e))); }
  }, []);
  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 400); };
    const stop = [onReconnect(soon), onServerEvent((e) => { if (e.type === 'project' || e.type === 'export') soon(); })];
    return () => { clearTimeout(timer); stop.forEach((f) => f()); };
  }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list ?? []).filter((p) => matches(p, filter) && p.name.toLowerCase().includes(q)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [list, filter, search]);

  const remove = async (p: ProjectSummary) => {
    setList((l) => l && l.filter((x) => x.id !== p.id));
    try {
      const { trashed } = await api.deleteProject(p.id);
      const undo = () => { api.restoreProject(baseName(trashed)).then(load).catch((e) => toastError(e, `${p.name} did not come back.`)); };
      toast(`Deleted ${p.name}.`, 'info', { detail: 'Your original files are untouched.', ms: 10_000, action: { label: 'Undo', run: undo } });
    } catch (e) { toastError(e, `${p.name} was not deleted.`); void load(); }
  };
  const rename = async (p: ProjectSummary, name: string) => {
    setList((l) => l && l.map((x) => (x.id === p.id ? { ...x, name } : x)));
    try { await api.updateProject(p.id, { name }); } catch (e) { toastError(e, 'The name was not changed.'); void load(); }
  };
  const duplicate = async (p: ProjectSummary) => {
    try { const copy = await api.duplicateProject(p.id); toast(`Made a copy of ${p.name}.`, 'ok', { action: { label: 'Open', run: () => navigate(to.project(copy.project.id)) } }); void load(); }
    catch (e) { toastError(e, 'The copy was not made.'); }
  };

  const opening = useUploads((s) => s.uploads).filter((u) => !u.projectId);
  const picker = useRef<HTMLInputElement>(null);
  const total = list?.length ?? 0;
  return (
    <section className="projects" aria-labelledby="projects-title">
      <div className="projects-head">
        <h2 id="projects-title">Projects</h2>
        {total > 0 && (
          <>
            <Segmented size="sm" label="Show" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'website', label: 'Website' }, { value: 'footage', label: 'Footage' }, { value: 'both', label: 'Both' }]} />
            <label className="search"><Search size={14} aria-hidden /><span className="sr-only">Search projects</span><input type="search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          </>
        )}
        <Button size="sm" className="projects-open" onClick={() => picker.current?.click()}>Open a .cut file</Button>
        <input ref={picker} type="file" hidden multiple accept=".cut" aria-label="Choose .cut files" onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; if (files.length) void openCuts(files); }} />
      </div>
      {opening.map((u) => <p key={u.id} className="projects-opening" role="status">Opening {u.label}{u.total > 0 && u.sent < u.total ? `, ${Math.round((u.sent / u.total) * 100)}%` : ''}<button type="button" className="link" onClick={u.cancel}>Cancel</button></p>)}
      {error && !list && <Note tone={error.offline ? 'warn' : 'error'} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error.offline ? 'Your projects will appear here once CUT’s local server answers.' : error.message}</Note>}
      {!list && !error && <ul className="tiles" aria-busy>{[0, 1, 2, 3].map((i) => <li key={i} className="tile-skeleton"><i className="skeleton" /><span><i className="skeleton" /><i className="skeleton" /></span></li>)}</ul>}
      {list && total === 0 && <p className="projects-empty">Nothing here yet. Paste an address or drop in footage above, and the project appears here.</p>}
      {total > 0 && !shown.length && <p className="projects-empty">{search ? `No project matches “${search}”.` : 'No projects of this kind.'} <button type="button" className="link" onClick={() => { setSearch(''); setFilter('all'); }}>Show all</button></p>}
      {shown.length > 0 && <ul className="tiles">{shown.map((p) => <Tile key={p.id} p={p} onRename={(n) => void rename(p, n)} onDuplicate={() => void duplicate(p)} onDelete={() => void remove(p)} />)}</ul>}
    </section>
  );
}

const KIND = { website: 'Website', footage: 'Footage' } as const;

function Tile({ p, onRename, onDuplicate, onDelete }: { p: ProjectSummary; onRename(name: string): void; onDuplicate(): void; onDelete(): void }) {
  const [editing, setEditing] = useState(false);
  const thumb = p.thumb ? (p.thumb.startsWith('/') ? p.thumb : url.file(p.id, p.thumb)) : null;
  const save = (v: string) => { setEditing(false); if (v.trim() && v.trim() !== p.name) onRename(v.trim()); };
  return (
    <li className="tile">
      <div className="tile-thumb">{thumb ? <Picture src={thumb} alt="" loading="lazy" fallback={<Mark size={28} />} /> : <Mark size={28} />}</div>
      <div className="tile-text">
        {editing
          ? <input className="input" aria-label="Project name" autoFocus defaultValue={p.name} maxLength={120} onFocus={(e) => e.target.select()} onBlur={(e) => save(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(e.currentTarget.value); if (e.key === 'Escape') setEditing(false); }} />
          : <h3><a href={to.project(p.id)} className="clamp-2" title={p.name}>{p.name}</a></h3>}
        <p className="tile-kinds">{p.studios.length ? p.studios.map((s) => <span key={s} className={s}>{KIND[s]}</span>) : <span>Empty</span>}</p>
        <p className="tile-facts">
          {p.cuts > 0 ? plural(p.cuts, 'cut') : 'No cuts yet'}{p.exports > 0 && <>, {plural(p.exports, 'file')}</>}{!!p.durationSec && <>, <span className="mono">{clock(p.durationSec)}</span> of footage</>}
        </p>
        {p.offlineAssets > 0 && <p className="tile-missing">{plural(p.offlineAssets, 'file')} missing</p>}
        <p className="tile-when">{ago(p.updatedAt)}</p>
      </div>
      <Menu label={`More for ${p.name}`} size="sm" className="icon tile-more" trigger={<Ellipsis size={16} />} items={[
        { label: 'Open', icon: <FolderOpen size={14} />, run: () => navigate(to.project(p.id)) },
        { label: 'Rename', icon: <Pencil size={14} />, run: () => setEditing(true) },
        { label: 'Duplicate', icon: <Copy size={14} />, run: onDuplicate },
        { label: 'Delete', icon: <Trash2 size={14} />, danger: true, rule: true, run: onDelete },
      ]} />
    </li>
  );
}
