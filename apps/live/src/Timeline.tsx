/** The film as a line: chapters are pieces of it, joined with the slanted edit; the viewer's turns stand on it. */
import { useRef, useState } from 'react';
import { clock } from './Controls.tsx';
import type { Player, State } from './player.ts';

export function Timeline({ player, state: s }: { player: Player; state: State }) {
  const line = useRef<HTMLDivElement>(null), [over, setOver] = useState<number | null>(null), m = player.manifest, total = m.video.frames;
  const starts = [...new Set([0, ...m.chapters.map((c) => c.frame)])].sort((a, b) => a - b), pct = (f: number) => (f / total) * 100;
  const at = (x: number) => { const r = line.current!.getBoundingClientRect(); return Math.max(0, Math.min(total - 1, Math.round(((x - r.left) / r.width) * total))); };
  const keys = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -player.fps, ArrowRight: player.fps, PageDown: -5 * player.fps, PageUp: 5 * player.fps }[e.key];
    if (e.key === 'Home') player.seek(0); else if (e.key === 'End') player.seek(total - 1); else if (by) player.seek(s.frame + by); else return;
    e.preventDefault(); e.stopPropagation();
  };
  const name = over === null ? null : m.chapters.findLast((c) => c.frame <= over)?.label;
  return (
    <div className="timeline">
      <div className="line" ref={line} role="slider" tabIndex={0} aria-label="Position in the film" aria-valuemin={0} aria-valuemax={Math.round(total / player.fps)} aria-valuenow={Math.round(s.frame / player.fps)} aria-valuetext={`${clock(s.frame / player.fps)} of ${clock(total / player.fps)}`}
        onKeyDown={keys} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); player.seek(at(e.clientX)); }}
        onPointerMove={(e) => { const f = at(e.clientX); setOver(f); if (e.currentTarget.hasPointerCapture(e.pointerId)) player.seek(f); }} onPointerLeave={() => setOver(null)}>
        {starts.map((f, i) => {
          const end = starts[i + 1] ?? total, done = Math.max(0, Math.min(1, (s.frame - f) / (end - f)));
          return <span key={f} className="piece" style={{ left: `${pct(f)}%`, width: `${pct(end - f)}%` }} data-first={i === 0 || undefined} data-last={end === total || undefined}><i style={{ transform: `scaleX(${done})` }} /></span>;
        })}
      </div>
      {m.checkpoints.map((c) => <button key={c.id} type="button" className="turn" style={{ left: `${pct(c.frame)}%` }} aria-label={`${c.label}, at ${clock(c.frame / player.fps)}`} data-past={s.frame >= c.frame || undefined} onClick={() => void player.enter(c.id)}><i /></button>)}
      {over !== null && <span className="tip" style={{ left: `${Math.max(6, Math.min(94, pct(over)))}%` }}>{clock(over / player.fps)}{name && <b>{name}</b>}</span>}
    </div>
  );
}
