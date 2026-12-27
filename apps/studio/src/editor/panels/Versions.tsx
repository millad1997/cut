import { fpsNumber, framesToSec, type Project, type Sequence, type VersionInfo } from '@cut/core';
import { AudioLines, Clock, Columns2, Images, Type } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../api.ts';
import { clockTenths, dayTime } from '../../lib/format.ts';
import { useProject } from '../../state/project.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Button, cx } from '../../ui/index.tsx';
import { player } from '../engine/player.ts';
import { differences, sameMoment, type Difference } from '../logic/differences.ts';
import { commit, useEditor, useSequence } from '../state.ts';

const ICONS: Record<Difference['kind'], ReactNode> = { time: <Clock size={13} aria-label="Timing" />, picture: <Images size={13} aria-label="Picture" />, words: <Type size={13} aria-label="Words" />, sound: <AudioLines size={13} aria-label="Sound" />, opening: <Columns2 size={13} aria-label="Opening" /> };
/** Versions that were already read, so going back and forth does not load them again. */
const known = new Map<string, Project>();

/** Every kept version of this cut. Choosing one puts it beside the current picture and lists what is different. */
export function Versions() {
  const p = useProject((s) => s.payload?.project), rev = useProject((s) => s.payload?.rev), seq = useSequence(), compare = useEditor((s) => s.compare), set = useEditor((s) => s.set);
  const [list, setList] = useState<VersionInfo[] | null>(null), [problem, setProblem] = useState(''), [busy, setBusy] = useState(''), [name, setName] = useState('');
  const load = (id: string) => api.versions(id).then((l) => { setList([...l].sort((a, b) => b.createdAt.localeCompare(a.createdAt))); setProblem(''); }, (e: Error) => setProblem(e.message));
  useEffect(() => { if (p) void load(p.id); }, [p?.id, Math.floor((rev ?? 0) / 10)]); // automatic versions appear now and then while editing
  useEffect(() => () => { if (useEditor.getState().compare?.kind === 'version') useEditor.setState({ compare: null }); }, []);
  if (!p || !seq) return null;
  const mine = compare?.kind === 'version' ? compare : null;
  const open = async (v: VersionInfo) => {
    if (mine?.id === v.id) { set({ compare: null }); return; }
    setBusy(v.id);
    try {
      const id = `${p.id}/${v.id}`, project = known.get(id) ?? (await api.version(p.id, v.id)).project;
      known.set(id, project);
      if (known.size > 12) known.delete(known.keys().next().value!);
      player().pause();
      set({ compare: { kind: 'version', id: v.id, label: v.label, project, hear: 'now', pair: 'shot' }, crop: false });
    } catch (e) { toastError(e, 'That version could not be read.'); } finally { setBusy(''); }
  };
  const save = async () => { setBusy('save'); try { await api.saveVersion(p.id, name.trim() || 'Saved version'); setName(''); await load(p.id); } catch (e) { toastError(e, 'The version was not saved.'); } finally { setBusy(''); } };
  return (
    <div className="script">
      <form className="panel-bar" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input className="input sm" placeholder="Name this version" aria-label="Version name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <Button size="sm" type="submit" busy={busy === 'save'}>Keep</Button>
      </form>
      <div className="script-body">
        {problem && <p className="panel-empty">{problem} <button type="button" className="link" onClick={() => void load(p.id)}>Try again</button></p>}
        {list && !list.length && <p className="panel-empty">No versions yet. CUT keeps one before every big change, and you can keep one here whenever you like where things are.</p>}
        {list?.map((v) => (
          <div key={v.id} className={cx('ver', mine?.id === v.id && 'on')}>
            <button type="button" className="ver-row" aria-expanded={mine?.id === v.id} aria-busy={busy === v.id} onClick={() => void open(v)}><strong className="clamp-1">{v.label}</strong><span>{dayTime(v.createdAt)}{v.auto ? ', kept automatically' : ''}</span></button>
            {mine?.id === v.id && <Changes then={mine.project} now={p} seq={seq} label={v.label} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Changes({ then, now, seq, label }: { then: Project; now: Project; seq: Sequence; label: string }) {
  const list = useMemo(() => differences(then, now, seq.id), [then, now, seq.id]), was = then.sequences[seq.id], [at, setAt] = useState<string | null>(null);
  const go = (d: Difference) => {
    const c = useEditor.getState().compare, f = d.now ?? d.then ?? 0;
    if (c?.kind !== 'version') return;
    setAt(d.id);
    // Both sides stop at the difference itself, even where a shot has no counterpart.
    const fits = d.now !== null && d.then !== null && sameMoment(then, now, seq.id, d.now) === d.then;
    useEditor.setState({ compare: { ...c, pair: fits ? 'shot' : d.then !== null ? d.then - f : 0 } });
    player().pause(); player().seek(f);
  };
  const back = () => {
    if (commit(`Bring back “${label}” of this cut`, (d) => bringBack(d, then, seq.id))) { useEditor.setState({ compare: null }); toast('This cut is back as it was then. Everything else in the project stayed.', 'ok', { action: { label: 'Undo', run: () => void useProject.getState().undo() } }); }
  };
  const seconds = (s: Sequence | undefined) => (s ? clockTenths(framesToSec(s.duration, s.fps)) : '');
  return (
    <div className="ver-body">
      {was && <p className="quiet">{was.duration === seq.duration ? `Same length, ${seconds(seq)}` : `${seconds(was)} then, ${seconds(seq)} now`}</p>}
      {list.length ? <ol className="diffs">{list.map((d) => <li key={d.id}><button type="button" className={cx(at === d.id && 'on')} onClick={() => go(d)}>{ICONS[d.kind]}<span>{d.text}</span><small className="mono">{clockTenths(((d.now ?? d.then ?? 0) * 1) / fpsNumber(seq.fps))}</small></button></li>)}</ol> : <p className="quiet">This cut has not changed since.</p>}
      {was && list.length > 0 && <Button size="sm" onClick={back}>Bring this cut back</Button>}
    </div>
  );
}

/** Puts one cut, with its openings and anything nested in it, back the way it was. */
export function bringBack(d: Project, then: Project, seqId: string): void {
  const todo = [seqId], done = new Set<string>();
  while (todo.length) {
    const id = todo.pop()!, s = then.sequences[id];
    if (!s || done.has(id)) continue;
    done.add(id);
    d.sequences[id] = structuredClone(JSON.parse(JSON.stringify(s))) as Sequence;
    for (const v of s.openings?.variants ?? []) todo.push(v.sequenceId);
    for (const t of s.tracks) for (const c of t.clips) {
      if (c.kind === 'sequence') todo.push(c.sequenceId);
      if (c.kind === 'scene3d') for (const x of c.planes) if (x.source.type === 'sequence') todo.push(x.source.sequenceId);
      // Files removed from the project since are needed again; where they are on this computer is today's knowledge.
      if ('assetId' in c && !d.assets[c.assetId] && then.assets[c.assetId]) d.assets[c.assetId] = then.assets[c.assetId];
      if (c.kind === 'capture' && !d.captures[c.captureId] && then.captures[c.captureId]) d.captures[c.captureId] = then.captures[c.captureId];
    }
  }
}
