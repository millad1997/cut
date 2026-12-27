/** Learned looks: learn one from references, see what was measured, adjust it, try it on a cut, keep it for other projects. */
import type { Project } from '@cut/core';
import { LOOKS } from '@cut/director/looks.ts';
import type { LearnedLook } from '@cut/reference/look.ts';
import { BookmarkCheck, BookmarkPlus, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { stableStringify } from '@cut/core';
import { useCallback, useEffect, useState } from 'react';
import { plural } from '../lib/format.ts';
import { useProjectJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, Dialog, Menu } from '../ui/index.tsx';
import { looksApi } from './api.ts';
import { Compare } from './Compare.tsx';
import { Groups } from './Groups.tsx';
import { Learn, learnJob } from './Learn.tsx';
import { changeLook, deleteLook, learnedLooks, renameLook, useForNewCuts } from './model.ts';
import { useLooks } from './store.ts';
import './looks.css';

export function LooksDialog({ project }: { project: Project }) {
  const { open, show, close, library, loadLibrary } = useLooks(), mine = learnedLooks(project), working = learnJob(useProjectJobs(project.id));
  const look = open === 'new' ? null : (mine.find((l) => l.id === open) ?? mine[0] ?? null), others = (library ?? []).filter((l) => !project.looks[l.id]);
  useEffect(() => { loadLibrary().catch((e) => toastError(e, 'Your saved looks could not be listed.')); }, [loadLibrary]);
  const learned = useCallback((id: string) => show(id), [show]);
  const add = async (l: LearnedLook) => { try { await looksApi.add(project.id, l.id); await useProject.getState().refresh(); show(l.id); } catch (e) { toastError(e, 'The look was not added.'); } };
  const forget = async (l: LearnedLook) => { try { await looksApi.forget(l.id); await loadLibrary(); toast(`Removed ${l.label} from your library.`, 'ok'); } catch (e) { toastError(e, 'The look was not removed.'); } };
  return (
    <Dialog title="Looks learned from references" width={1480} onClose={close}>
      <div className="looks-page">
        <nav className="looks-rail" aria-label="Learned looks">
          <Button aria-pressed={!look} onClick={() => show('new')}><Plus size={14} />{working ? 'Learning a look' : 'Learn a new look'}</Button>
          {mine.length > 0 && <><h3>In this project</h3><ul>{mine.map((l) => <li key={l.id}><button type="button" aria-current={look?.id === l.id || undefined} onClick={() => show(l.id)}><b className="clamp-1">{l.label}</b><small>{LOOKS[l.learned.base]?.label}{project.brief.look === l.id ? ', used for new cuts' : ''}</small></button></li>)}</ul></>}
          {others.length > 0 && <><h3>From other projects</h3><ul>{others.map((l) => <li key={l.id} className="kept"><button type="button" onClick={() => void add(l)}><b className="clamp-1">{l.label}</b><small>Add to this project</small></button><Menu label={`More for ${l.label}`} size="sm" className="icon" trigger={<MoreHorizontal size={14} />} items={[{ label: 'Add to this project', icon: <Plus size={14} />, run: () => void add(l) }, { label: 'Remove from my library', icon: <Trash2 size={14} />, danger: true, run: () => void forget(l) }]} /></li>)}</ul></>}
        </nav>
        {look ? <LookPage key={look.id} project={project} look={look} /> : <Learn project={project} onLearned={learned} />}
      </div>
    </Dialog>
  );
}

function LookPage({ project, look }: { project: Project; look: LearnedLook }) {
  const { library, loadLibrary, close, show } = useLooks(), kept = library?.find((l) => l.id === look.id), same = !!kept && kept.label === look.label && stableStringify(kept.learned) === stableStringify(look.learned), inUse = project.brief.look === look.id, [naming, setNaming] = useState(false), n = look.learned.references.length;
  const keep = async () => { try { await looksApi.keep(project.id, look.id); await loadLibrary(); toast(kept ? 'Updated the copy in your library.' : `${look.label} is now in your library, for every project.`, 'ok'); } catch (e) { toastError(e, 'The look was not kept.'); } };
  const remove = () => { deleteLook(look); show(''); toast(`Deleted ${look.label} from this project.`, 'ok', { action: { label: 'Undo', run: () => void useProject.getState().undo() } }); };
  return (
    <div className="look-page">
      <header className="look-head">
        <div>
          {naming ? <input className="input" autoFocus aria-label="Name of this look" defaultValue={look.label} maxLength={80} onFocus={(e) => e.target.select()} onBlur={(e) => { setNaming(false); renameLook(look, e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setNaming(false); } }} />
            : <h2><button type="button" title="Rename" onClick={() => setNaming(true)}>{look.label}</button></h2>}
          <p>Learned from {plural(n, 'reference')}, {Math.round(look.learned.references.reduce((a, r) => a + r.measured, 0))} seconds in all. {look.learned.baseWhy}</p>
        </div>
        <label className="look-base"><span>Starts from</span><select className="select" value={look.learned.base} onChange={(e) => changeLook(look, { base: e.target.value }, `Start from ${LOOKS[e.target.value].label}`)}>{Object.values(LOOKS).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
        <Button tone={inUse ? undefined : 'light'} disabled={inUse} onClick={() => { useForNewCuts(look.id); toast(`New cuts will use ${look.label}.`, 'ok'); }}>{inUse ? 'Used for new cuts' : 'Use for new cuts'}</Button>
        <Button disabled={same} onClick={() => void keep()}>{same ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />}{same ? 'In your library' : kept ? 'Update library' : 'Save to library'}</Button>
        <Menu label="More for this look" className="icon" trigger={<MoreHorizontal size={16} />} items={[{ label: 'Rename', icon: <Pencil size={14} />, run: () => setNaming(true) }, { label: 'Delete from this project', icon: <Trash2 size={14} />, danger: true, rule: true, run: remove }]} />
      </header>
      <div className={cx('look-columns')}><Groups look={look} /><Compare project={project} look={look} onClose={close} /></div>
    </div>
  );
}
