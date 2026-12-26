/** Live versions of one film, with an honest word about each moment that was compared with the real page. */
import { framesToSec, type Project } from '@cut/core';
import { Ellipsis, ExternalLink, FolderOpen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, type Live } from '../api.ts';
import { clock, dayTime, fileManager } from '../lib/format.ts';
import { useLives } from '../state/lives.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, cx, Dialog, Menu } from '../ui/index.tsx';
import { VERDICT } from './model.ts';
import './live.css';

export function LiveList({ project, lives }: { project: Project; lives: Live[] }) {
  return <ul className="lives" aria-label="Interactive versions">{lives.map((l) => <LiveRow key={l.id} project={project} live={l} />)}</ul>;
}

function LiveRow({ project, live }: { project: Project; live: Live }) {
  const [removing, setRemoving] = useState(false), [busy, setBusy] = useState(false), fps = project.sequences[live.sequenceId]?.fps ?? { num: 30, den: 1 };
  const reveal = async () => { try { const { path } = await api.revealLive(project.id, live.id); toast(`Asked ${fileManager} to show it.`, 'info', { detail: `If nothing opened, it is at ${path}` }); } catch (e) { toastError(e, 'The folder did not open.'); } };
  const remove = async () => {
    setBusy(true);
    try { await api.removeLive(project.id, live.id); useLives.getState().drop(project.id, live.id); toast('Removed the interactive version. The film is untouched.'); } catch (e) { toastError(e, 'It was not removed.'); setBusy(false); setRemoving(false); }
  };
  return (
    <li className="live">
      <header>
        <a className="btn sm light" href={live.path} target="_blank" rel="noreferrer">Open the player<ExternalLink size={12} aria-label="in a new tab" /></a>
        <span className="quiet">{dayTime(live.createdAt)}</span>
        <Menu label={`More for the interactive version of ${dayTime(live.createdAt)}`} size="sm" className="icon" trigger={<Ellipsis size={15} />} items={[{ label: `Show in ${fileManager}`, icon: <FolderOpen size={14} />, run: () => void reveal() }, { label: 'Remove…', icon: <Trash2 size={14} />, danger: true, rule: true, run: () => setRemoving(true) }]} />
      </header>
      <ul>{live.checkpoints.map((c) => <Checkpoint key={c.id} c={c} at={clock(framesToSec(c.frame, fps))} />)}</ul>
      {removing && (
        <Dialog title="Remove this interactive version?" width={420} onClose={() => setRemoving(false)} foot={<><Button autoFocus onClick={() => setRemoving(false)}>Keep it</Button><Button tone="danger" busy={busy} onClick={() => void remove()}>Remove it</Button></>}>
          <p>The player and its recording are deleted from the project folder. The film, its MP4 and the moments you placed stay. You can make it again at any time.</p>
        </Dialog>
      )}
    </li>
  );
}

function Checkpoint({ c, at }: { c: Live['checkpoints'][number]; at: string }) {
  const live = !c.whyNotLive, v = live ? VERDICT[c.match.verdict] : { label: c.guided ? 'Guided recording only' : 'Plays on', tone: 'warn' };
  return (
    <li>
      <p><span className="mono">{at}</span> {c.label}<span className={cx('tag', v.tone)}>{v.label}</span></p>
      <small>{live ? [c.match.note, c.match.score !== null && !c.match.note.includes('%') && `${Math.round(c.match.score * 100)}% alike where the camera looks.`, c.match.swap !== null && c.match.swap > 0.03 && `About ${Math.round(c.match.swap * 100)}% of the picture changes when the page takes over, because the film shows something on or over the page there.`].filter(Boolean).join(' ') : `${c.whyNotLive} ${c.guided ? 'Viewers repeat the filmed steps in pictures, and are told it is a recording.' : 'There is no recording to show instead, so the film does not stop there.'}`}</small>
    </li>
  );
}
