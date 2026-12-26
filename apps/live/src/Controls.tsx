/** The bar while the film plays. */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { CaptionsIcon, FullIcon, ListIcon, MutedIcon, PauseIcon, PlayIcon, ReplayIcon, SoundIcon } from './icons.tsx';
import type { Player, State } from './player.ts';
import { fullScreen } from './Theatre.tsx';
import { Timeline } from './Timeline.tsx';

export const clock = (sec: number): string => { const s = Math.max(0, Math.floor(sec + 0.001)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function Controls({ player, state: s, room }: { player: Player; state: State; room: RefObject<HTMLDivElement | null> }) {
  const m = player.manifest, playing = s.phase === 'playing', ended = s.phase === 'ended';
  const chapter = m.chapters.findLast((c) => c.frame <= s.frame);
  return (
    <div className="controls">
      <Timeline player={player} state={s} />
      <div className="row">
        <button type="button" className="btn icon play" aria-label={playing ? 'Pause' : ended ? 'Play again' : 'Play'} onClick={() => player.toggle()}>{playing ? <PauseIcon /> : ended ? <ReplayIcon size={18} /> : <PlayIcon />}</button>
        <span className="time">{clock(s.frame / player.fps)}<i>{clock(m.video.frames / player.fps)}</i></span>
        <span className="chapter">{chapter?.label}</span>
        {(m.chapters.length > 1 || m.checkpoints.length > 0) && <Chapters player={player} state={s} />}
        {m.captions.length > 0 && <button type="button" className="btn icon" aria-label="Subtitles" aria-pressed={s.captions} onClick={() => player.setCaptions(!s.captions)}><CaptionsIcon /></button>}
        {m.video.sound && <button type="button" className="btn icon" aria-label={s.muted ? 'Sound on' : 'Sound off'} onClick={() => player.setMuted(!s.muted)}>{s.muted ? <MutedIcon /> : <SoundIcon />}</button>}
        <button type="button" className="btn icon" aria-label="Full screen" onClick={() => fullScreen(room.current)}><FullIcon /></button>
      </div>
    </div>
  );
}

/** Everything one can jump to, in order. */
function Chapters({ player, state: s }: { player: Player; state: State }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), m = player.manifest;
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [open]);
  const items = [...m.chapters.map((c) => ({ ...c, id: null as string | null })), ...m.checkpoints.map((c) => ({ frame: c.frame, label: c.label, id: c.id }))].sort((a, b) => a.frame - b.frame);
  const now = items.findLastIndex((i) => i.id === null && i.frame <= s.frame);
  const move = (e: React.KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]')], i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setOpen(false); box.current!.querySelector('button')!.focus(); }
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to !== null) { e.preventDefault(); e.stopPropagation(); all[(to + all.length) % all.length].focus(); }
  };
  return (
    <div className="chapters" ref={box} data-menu={open || undefined} onKeyDown={open ? move : undefined}>
      <button type="button" className="btn icon" aria-label="Chapters" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><ListIcon /></button>
      {open && (
        <div className="menu" role="menu" aria-label="Chapters">
          {items.map((i, n) => (
            <button key={`${i.frame}-${i.id}`} type="button" role="menuitem" data-turn={i.id !== null || undefined} aria-current={n === now || undefined}
              onClick={() => { setOpen(false); if (i.id) void player.enter(i.id); else player.seek(i.frame); }}>
              <span className="menu-time">{clock(i.frame / player.fps)}</span>
              <span>{i.label}</span>
              {i.id && s.session && <span className="menu-kind">{'link' in (s.session.checkpoints[i.id] ?? {}) ? 'Live' : 'Recording'}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
