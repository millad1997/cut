import { ArrowUp, AudioLines, Film, Folder, Image as ImageIcon, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { api, type BrowseEntry, type BrowseResult } from '../api.ts';
import { bytes, plural } from '../lib/format.ts';
import { Button, cx, Dialog, IconButton, Note } from '../ui/index.tsx';
import './browse.css';

const ICON = { folder: Folder, video: Film, audio: AudioLines, image: ImageIcon } as const;
const LAST = 'cut.browse';

/** Picks files where they already are, so nothing large is copied. `single` is for finding one missing file again. */
export function BrowseDialog({ title, single, hint, onClose, onChoose }: { title: string; single?: boolean; hint?: string; onClose(): void; onChoose(paths: string[]): void }) {
  const [at, setAt] = useState<BrowseResult | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const wanted = useRef(0);

  const open = useCallback(async (path?: string) => {
    const turn = ++wanted.current;
    setLoading(true);
    try {
      const r = await api.browse(path);
      if (turn !== wanted.current) return;
      setAt(r); setTyped(r.path); setChosen([]); setError(null);
      localStorage.setItem(LAST, r.path);
      list.current?.scrollTo(0, 0);
    } catch (e) {
      if (turn !== wanted.current) return;
      setError(e instanceof Error ? e.message : String(e));
      if (path && path === localStorage.getItem(LAST)) { localStorage.removeItem(LAST); void open(); } // the remembered folder is gone
    } finally { if (turn === wanted.current) setLoading(false); }
  }, []);
  useEffect(() => { void open(localStorage.getItem(LAST) ?? undefined); }, [open]);

  const usable = at?.entries.filter((e) => e.kind in ICON) ?? [];
  const media = usable.filter((e) => e.kind !== 'folder');
  const toggle = (e: BrowseEntry, range = false) => setChosen((c) => {
    if (single) return e.kind === 'folder' ? c : [e.path];
    if (range && c.length) {
      const [a, b] = [usable.findIndex((x) => x.path === c.at(-1)), usable.indexOf(e)].sort((x, y) => x - y);
      return [...new Set([...c, ...usable.slice(a, b + 1).map((x) => x.path)])];
    }
    return c.includes(e.path) ? c.filter((x) => x !== e.path) : [...c, e.path];
  });
  const activate = (e: BrowseEntry, ev?: MouseEvent) => { if (e.kind === 'folder') void open(e.path); else toggle(e, ev?.shiftKey); };
  const onKey = (ev: KeyboardEvent<HTMLUListElement>) => {
    const rows = [...ev.currentTarget.querySelectorAll<HTMLElement>('.browse-name')];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)))]?.focus(); }
    if (ev.key === ' ' && usable[i]) { ev.preventDefault(); toggle(usable[i]); }
    if (ev.key === 'Backspace' && at?.parent) { ev.preventDefault(); void open(at.parent); }
  };

  return (
    <Dialog title={title} width={680} onClose={onClose} foot={
      <>
        <span className="browse-count">{single ? hint : chosen.length ? `${plural(chosen.length, 'item')} chosen` : 'Files stay where they are. CUT never changes them.'}</span>
        {!single && at && media.length > 0 && !chosen.length && <Button onClick={() => onChoose([at.path])}>Use this whole folder</Button>}
        <Button tone="light" disabled={!chosen.length} onClick={() => onChoose(chosen)}>{single ? 'Use this file' : chosen.length ? `Add ${plural(chosen.length, 'item')}` : 'Add'}</Button>
      </>
    }>
      <form className="browse-path" onSubmit={(e) => { e.preventDefault(); void open(typed.trim()); }}>
        <IconButton label="Up one folder" disabled={!at?.parent} onClick={() => at?.parent && void open(at.parent)}><ArrowUp size={16} /></IconButton>
        <input className="input mono" aria-label="Folder or file path" value={typed} spellCheck={false} autoCapitalize="none" placeholder="Type or paste a path" onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit">Go</Button>
      </form>
      {!!at?.roots?.length && <div className="browse-roots">{at.roots.map((r) => <Button key={r.path} size="sm" aria-pressed={r.path === at.path} onClick={() => void open(r.path)}>{r.label}</Button>)}</div>}
      {error && <Note tone="error">{error}</Note>}
      <ul className="browse-list" ref={list} onKeyDown={onKey} aria-label="Folders and media" aria-busy={loading}>
        {usable.map((e) => {
          const Icon = ICON[e.kind as keyof typeof ICON], on = chosen.includes(e.path);
          return (
            <li key={e.path} className={cx(on && 'on')}>
              {(!single || e.kind !== 'folder') ? <input type="checkbox" checked={on} aria-label={`Choose ${e.name}`} tabIndex={-1} onChange={() => {}} onClick={(ev) => toggle(e, ev.shiftKey)} /> : <span />}
              <button type="button" className="browse-name" onClick={(ev) => activate(e, ev)}><Icon size={16} aria-hidden className={e.kind} /><span className="clamp-1">{e.name}</span></button>
              <span className="mono quiet">{e.kind !== 'folder' && e.size !== undefined ? bytes(e.size) : ''}</span>
            </li>
          );
        })}
        {!loading && !error && at && !usable.length && <li className="browse-empty">No folders, video, sound or pictures here.</li>}
        {loading && !at && <li className="browse-empty"><LoaderCircle size={16} className="spin" /> Reading the folder</li>}
      </ul>
    </Dialog>
  );
}
