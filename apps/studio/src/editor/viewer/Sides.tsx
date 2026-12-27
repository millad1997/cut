/** Several pictures on one clock: every opening of a cut, or a cut next to an earlier version of itself. Drawn live, so nothing has to be rendered first. */
import { activateOpening, edit, fpsNumber, framesToSec, type Project, type Sequence } from '@cut/core';
import { Volume2, VolumeX } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { clockTenths } from '../../lib/format.ts';
import { useProject } from '../../state/project.ts';
import { Button, cx, IconButton, Segmented } from '../../ui/index.tsx';
import { player, type Shown } from '../engine/player.ts';
import { sameMoment } from '../logic/differences.ts';
import { commit, useEd, useEditor, useHead, type Compare } from '../state.ts';

interface Side { id: string; label: string; note: string; on: boolean; shown: Shown; frame(f: number): number | null }
const GAP = 18, FOOT = 54;

/** The project with another opening switched in. The rest is shared, so only what differs is drawn differently. */
const swapped = new WeakMap<Project, Map<string, Project>>();
function withOpening(p: Project, seqId: string, variant: string): Project {
  if (p.sequences[seqId].openings?.active === variant) return p;
  let m = swapped.get(p);
  if (!m) swapped.set(p, (m = new Map()));
  let q = m.get(variant);
  if (!q) m.set(variant, (q = edit(p, '', (d) => activateOpening(d, seqId, variant)).project));
  return q;
}
function sidesOf(p: Project, seq: Sequence, c: Compare): Side[] {
  if (c.kind === 'openings') return (seq.openings?.variants ?? []).map((v) => ({ id: v.id, label: v.label, note: v.hypothesis, on: v.id === seq.openings!.active, shown: { project: withOpening(p, seq.id, v.id), seqId: seq.id }, frame: (f) => f }));
  const { pair, project } = c;
  return [
    { id: 'then', label: 'Then', note: c.label, on: false, shown: { project, seqId: seq.id }, frame: (f) => (pair === 'shot' ? sameMoment(project, p, seq.id, f) : f + pair) },
    { id: 'now', label: 'Now', note: 'As it is', on: true, shown: { project: p, seqId: seq.id }, frame: (f) => f },
  ];
}
/** As large as the room allows, next to each other or above each other. */
function fit(n: number, ratio: number, room: { w: number; h: number }): { w: number; h: number; stacked: boolean } {
  const beside = Math.min((room.w - GAP * (n + 1)) / n, (room.h - GAP * 1.5 - FOOT) * ratio), above = Math.min(room.w - GAP * 2, (room.h / n - GAP - FOOT) * ratio);
  const w = Math.max(60, Math.round(Math.max(beside, above)));
  return { w, h: Math.round(w / ratio), stacked: above > beside };
}

export function Sides({ p, seq, c, room }: { p: Project; seq: Sequence; c: Compare; room: { w: number; h: number } }) {
  const sides = useMemo(() => sidesOf(p, seq, c), [p, seq, c]), size = fit(sides.length, seq.width / seq.height, room), set = (hear: string | null) => useEditor.setState({ compare: { ...c, hear } as Compare });
  // Only the moment after an opening is worth repeating, so playback circles there until the comparison ends.
  const circles = c.kind === 'openings', end = seq.openings ? Math.min(seq.duration, seq.openings.handoff + Math.round(1.5 * fpsNumber(seq.fps))) : 0;
  useEffect(() => {
    if (!circles) return;
    const { range, loop } = useEditor.getState();
    useEditor.setState({ range: { in: 0, out: end }, loop: true });
    player().seek(0);
    return () => { useEditor.setState({ range, loop }); };
  }, [circles, end]);
  useEffect(() => {
    const heard = sides.find((s) => s.id === c.hear);
    player().listen(!heard ? 'nothing' : heard.shown);
  }, [sides, c.hear]);
  useEffect(() => () => player().listen(null), []);
  const use = (id: string) => { commit('Switch opening', (d) => activateOpening(d, seq.id, id)); };
  return (
    <ul className={cx('sides', size.stacked && 'stacked')} style={{ '--w': `${size.w}px` } as React.CSSProperties}>
      {sides.map((s, i) => (
        <li key={s.id} className={cx(s.on && 'on')} data-side={s.id}>
          <Pane side={s} w={size.w} h={size.h} label={`${s.label}${s.note ? `, ${s.note}` : ''}`} />
          <div className="side-foot">
            <span><strong className="clamp-1" title={s.label}>{c.kind === 'openings' && <b className="mono">{'ABCDEF'[i]}</b>}{s.label}</strong><small className="clamp-1" title={s.note}>{s.note}</small></span>
            <IconButton size="sm" label={c.hear === s.id ? 'Sound off' : `Hear ${c.kind === 'openings' ? `opening ${'ABCDEF'[i]}` : s.label.toLowerCase()}`} aria-pressed={c.hear === s.id} onClick={() => set(c.hear === s.id ? null : s.id)}>{c.hear === s.id ? <Volume2 size={14} /> : <VolumeX size={14} />}</IconButton>
            {c.kind === 'openings' && <Button size="sm" tone={s.on ? undefined : 'light'} disabled={s.on} onClick={() => use(s.id)}>{s.on ? 'In use' : 'Use this'}</Button>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Pane({ side, w, h, label }: { side: Side; w: number; h: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), live = useRef(side), f = useHead((s) => (s.rate ? s.frame : s.settled)), mine = side.frame(f), seq = side.shown.project.sequences[side.shown.seqId];
  live.current = side;
  useLayoutEffect(() => {
    const r = Math.min(2, devicePixelRatio || 1);
    return player().addBeside({ canvas: canvas.current!, w: Math.round(w * r), h: Math.round(h * r), source: () => live.current.shown, frame: (n) => live.current.frame(n) });
  }, [w, h]);
  useEffect(() => { player().invalidate(); }, [side]);
  const gone = !seq ? 'This cut did not exist yet' : mine === null ? 'This shot is not in this version' : mine >= seq.duration || mine < 0 ? 'Already over' : null;
  return (
    <div className="picture" style={{ width: w, height: h }}>
      <canvas ref={canvas} role="img" aria-label={label} />
      {gone && <span className="side-gone">{gone}</span>}
      {seq && mine !== null && !gone && <span className="side-time mono">{clockTenths(framesToSec(mine, seq.fps))}</span>}
    </div>
  );
}

/** Says what is being compared, above the pictures. */
export function CompareBar({ seq }: { seq: Sequence }) {
  const { compare: c, set } = useEd('compare', 'set');
  if (!c) return null;
  return (
    <div className="stage-bar">
      {c.kind === 'openings' ? <span className="clamp-1"><strong>Openings</strong> Everything after {clockTenths(framesToSec(seq.openings?.handoff ?? 0, seq.fps))} is the same{c.hear === null && ', sound is off'}</span>
        : <span className="clamp-1"><strong>Compared with</strong> {c.label}</span>}
      {c.kind === 'version' && <Segmented size="sm" label="Line up" value={c.pair === 'shot' ? 'shot' : 'time'} onChange={(v) => set({ compare: { ...c, pair: v === 'shot' ? 'shot' : 0 } })} options={[{ value: 'shot', label: 'Same shot', title: 'Both show the same moment of the same shot' }, { value: 'time', label: c.pair === 'shot' || !c.pair ? 'Same time' : 'Lined up', title: 'Both run at the same time' }]} />}
      <Button size="sm" onClick={() => set({ compare: null })}>Done</Button>
    </div>
  );
}
export const canCompareOpenings = (seq: Sequence | null): boolean => (seq?.openings?.variants.length ?? 0) > 1;
/** The project as saved, or as suggested; a comparison never shows a half-finished drag. */
export function useComparable(): Project | null { const saved = useProject((s) => s.payload?.project ?? null), shown = useEditor((s) => s.shown?.project); return shown ?? saved; }
