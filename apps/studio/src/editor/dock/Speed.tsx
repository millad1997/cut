/** Speed along one clip: a level for every stretch, and joins between them that sit on a moment of the recording. */
import { fpsNumber, type Sequence, type TimeMap } from '@cut/core';
import { Scissors, Snowflake, Trash2, TrendingUp } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { Button, cx, IconButton } from '../../ui/index.tsx';
import { player } from '../engine/player.ts';
import { NumberField } from '../inspector/fields.tsx';
import { freezeAt, mapOf, moveJoin, paceStretch, rampJoin, removeJoin, retimeMap, shown, splitSpeed, stretches, type Edit, type Timed } from '../logic/speed.ts';
import { onTimeline } from '../logic/timeline.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, commit, finishPreview, preview, useEditor, useHead } from '../state.ts';
import { tickLabel, ticks } from '../timeline/layout.ts';
import { useSize } from '../useSize.ts';
import { gridLines } from '../logic/curves.ts';
import { Head } from './Curves.tsx';

/** A stretch by its number, or the join at the end of it. */
export interface SpeedSpot { i: number; join: boolean }
interface Props { seq: Sequence; clip: Timed; blocked: string | null; spot: SpeedSpot | null; setSpot(s: SpeedSpot | null): void }
const RULER = 22;
const useMap = (seq: Sequence, clip: Timed): TimeMap => shown(mapOf(clip, seq), clip.duration);
const recipe = (seqId: string, id: string, edit: (m: TimeMap) => Edit) => { const { ripple } = useEditor.getState(); return onTimeline(seqId, (s) => retimeMap(s, id, edit, ripple), { ripple }); };

export function SpeedBar({ seq, clip, blocked, spot, setSpot }: Props) {
  const map = useMap(seq, clip), fps = fpsNumber(seq.fps), list = stretches(map, fps), f = useHead((s) => s.settled) - clip.start, inside = f > 1 && f < clip.duration - 1, ripple = useEditor((s) => s.ripple), [ramp, setRamp] = useState(12);
  const i = spot && !spot.join ? spot.i : list.length === 1 ? 0 : null, one = i === null ? null : list[i], join = spot?.join && spot.i + 1 < map.length - 1 ? spot.i + 1 : null;
  const run = (label: string, edit: (m: TimeMap) => Edit) => commit(label, recipe(seq.id, clip.id, edit));
  return (
    <span className="dock-tools">
      <Button size="sm" tone="plain" disabled={!!blocked || !inside} title={blocked ?? 'Give the two sides of the playhead their own speed'} onClick={() => { if (run('Split speed', (m) => splitSpeed(m, f))) setSpot({ i: list.findIndex((x) => f < x.f1) + 1, join: false }); }}><Scissors size={13} />Split at playhead</Button>
      <Button size="sm" tone="plain" disabled={!!blocked || !inside} title={blocked ?? 'Hold the picture at the playhead for one second'} onClick={() => { if (run('Freeze frame', (m) => freezeAt(m, f, Math.round(fps)))) setSpot(null); }}><Snowflake size={13} />Freeze 1 s</Button>
      <i className="rule" />
      {one && i !== null && <>
        <NumberField label="Speed of this stretch" bare="Speed" unit="%" value={Math.round(one.speed * 1000) / 10} min={5} max={1000} disabled={blocked} on={{ show: (v) => { preview(recipe(seq.id, clip.id, (m) => paceStretch(m, i, v / 100, fps))); }, save: () => { finishPreview('Change speed'); }, set: (v) => { run('Change speed', (m) => paceStretch(m, i, v / 100, fps)); } }} />
        {[25, 50, 100, 200].map((v) => <button key={v} type="button" className="mini-text" disabled={!!blocked} onClick={() => run('Change speed', (m) => paceStretch(m, i, v / 100, fps))}>{v}%</button>)}
        <span className="quiet">Shows {one.s0.toFixed(1)} to {one.s1.toFixed(1)} s in {((one.f1 - one.f0) / fps).toFixed(1)} s</span>
      </>}
      {join !== null && <>
        <Button size="sm" tone="plain" disabled={!!blocked} title="Change speed gradually around this point" onClick={() => { if (run('Ease speed change', (m) => rampJoin(m, join, ramp, fps))) setSpot(null); }}><TrendingUp size={13} />Ease over</Button>
        <NumberField label="Length of the speed change" unit="f" value={ramp} min={4} max={90} on={{ show: setRamp, save: () => undefined, set: setRamp }} />
        <IconButton size="sm" label="Remove this speed change" disabled={!!blocked} onClick={() => { if (run('Remove speed change', (m) => removeJoin(m, join))) setSpot(null); }}><Trash2 size={14} /></IconButton>
      </>}
      {!one && join === null && <span className="quiet">Drag a level up or down to change its speed, or a join sideways to land a moment on a beat.</span>}
      <span className="spacer" />
      <span className="quiet">{ripple ? 'What follows moves along' : 'Ripple is off, so the clip stops at its neighbour'}</span>
      {list.length > 1 && <Button size="sm" tone="plain" disabled={!!blocked} onClick={() => { if (run('Reset speed', (m) => plain(m, fps))) setSpot(null); }}>One speed</Button>}
    </span>
  );
}
/** As recorded, over the same part of the recording. */
const plain = (m: TimeMap, fps: number): Edit => { const a = m[0], z = m.at(-1)!, n = Math.max(1, Math.round(Math.abs(z.s - a.s) * fps)); return { map: [a, { f: n, s: z.s }], grow: n - z.f }; };

export function SpeedGraph({ seq, clip, blocked, spot, setSpot }: Props) {
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box), map = useMap(seq, clip), fps = fpsNumber(seq.fps), list = stretches(map, fps), H = h - RULER, held = useRef<{ top: number; low: number; long: number } | null>(null);
  const auto = { top: Math.max(2.2, Math.max(...list.map((x) => x.speed)) * 1.25), low: Math.min(0, Math.min(...list.map((x) => x.speed)) * 1.25), long: clip.duration * 1.06 }, { top, low, long } = held.current ?? auto;
  const X = (f: number) => ((f + long * 0.02) / long) * w, Y = (v: number) => RULER + 10 + ((top - v) / (top - low)) * (H - 34), perF = w / long, perV = (H - 34) / (top - low), t = ticks(perF, fps), marks: number[] = [];
  if (w) for (let f = Math.ceil(clip.start / t.major) * t.major; f <= clip.start + long; f += t.major) marks.push(f);
  const level = (e: PointerEvent<Element>, i: number) => {
    setSpot({ i, join: false });
    if (blocked) { e.stopPropagation(); return; }
    held.current = auto;
    follow(e, {
      cursor: 'ns-resize',
      move(_dx, dy, m) { const v = list[i].speed - dy / perV, near = [0.25, 0.5, 1, 2, 4].find((n) => Math.abs(n - v) * perV < 5); preview(recipe(seq.id, clip.id, (q) => paceStretch(q, i, m.altKey ? v : near ?? Math.round(v * 20) / 20, fps))); },
      end(moved, keep) { held.current = null; if (moved && keep) finishPreview('Change speed'); else { cancelPreview(); if (!moved) go(list[i].f0); } },
    });
  };
  const go = (f: number) => { player().pause(); player().seek(clip.start + Math.max(0, Math.min(clip.duration - 1, Math.round(f)))); };
  const join = (e: PointerEvent<Element>, i: number) => {
    setSpot({ i: i - 1, join: true });
    if (blocked) { e.stopPropagation(); return; }
    held.current = auto;
    let at = map[i].f;
    follow(e, {
      cursor: 'ew-resize',
      move(dx) {
        const head = useHead.getState().frame - clip.start, f = map[i].f + dx / perF;
        at = Math.abs(f - head) * perF < 6 ? head : Math.round(f);
        preview(recipe(seq.id, clip.id, (q) => moveJoin(q, i, at)));
        player().peek(clip.start + at);
      },
      end(moved, keep) { held.current = null; player().peek(null); if (moved && keep) finishPreview('Move speed change'); else { cancelPreview(); if (!moved) go(map[i].f); } },
    });
  };
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    const r = box.current!.getBoundingClientRect(), at = (x: number) => clip.start + Math.max(0, Math.min(clip.duration - 1, Math.floor((x - r.left) / perF - long * 0.02)));
    if (e.clientY - r.top > RULER) { setSpot(null); return; }
    const p = player();
    p.pause(); p.seek(at(e.clientX), { scrub: true });
    follow(e, { move: (_x, _y, m) => p.seek(at(m.clientX), { scrub: true }), end() { p.seek(p.frame); } });
  };
  return (
    <div className="graph" ref={box} data-testid="speed" onPointerDown={scrub}>
      {w > 0 && <svg width={w} height={h} role="group" aria-label="Speed over the length of the clip">
        <rect className="beyond" x={0} y={RULER} width={X(0)} height={H} /><rect className="beyond" x={X(clip.duration)} y={RULER} width={Math.max(0, w - X(clip.duration))} height={H} />
        {gridLines(low * 100, top * 100, Math.max(2, Math.floor(H / 44))).map((n) => <g key={n}><path className={n === 100 ? 'grid strong' : 'grid'} d={`M0 ${Math.round(Y(n / 100)) + 0.5}H${w}`} /><text x={6} y={Y(n / 100) - 4}>{n}%</text></g>)}
        {marks.map((f) => <g key={f}><path className="grid" d={`M${Math.round(X(f - clip.start)) + 0.5} ${RULER - 6}V${h}`} /><text x={X(f - clip.start) + 4} y={12}>{tickLabel(f, t.major, fps)}</text></g>)}
        <path className="edge" d={`M0 ${RULER + 0.5}H${w}`} />
        {list.map((x, i) => { const a = X(x.f0), b = X(x.f1), y = Y(x.speed), on = spot?.i === i && !spot.join; return (
          <g key={i} className={cx('level', on && 'on')} data-level={i} onPointerDown={(e) => level(e, i)}>
            <rect className="fill" x={a} y={Math.min(y, Y(0))} width={Math.max(1, b - a)} height={Math.max(2, Math.abs(Y(0) - y))} /><rect className="near" x={a} y={y - 8} width={Math.max(1, b - a)} height={16} /><path d={`M${a} ${y}H${b}`} />
            {b - a > 44 && <text x={a + 8} y={y - 8}>{Math.abs(x.speed) < 0.001 ? 'Frozen' : `${Math.round(x.speed * 100)}%`}</text>}
          </g>); })}
        {map.slice(1, -1).map((k, i) => { const on = spot?.join && spot.i === i, a = X(k.f); return <g key={i} className={cx('join', on && 'on')} data-join={i + 1} onPointerDown={(e) => join(e, i + 1)}><path d={`M${a} ${Y(list[i].speed)}V${Y(list[i + 1].speed)}`} /><path className="near" d={`M${a} ${RULER}V${h}`} /><rect x={a - 4.5} y={h - 20} width={9} height={9} transform={`rotate(45 ${a} ${h - 15.5})`} /></g>; })}
      </svg>}
      <Head at={(f) => X(f - clip.start)} top={0} height={h} within={w} />
    </div>
  );
}
