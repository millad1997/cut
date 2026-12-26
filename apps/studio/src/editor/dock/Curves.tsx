/** The curve editor: how one property of the selected clip moves, over the clip's whole length. */
import { clipEnd, fpsNumber, type Ease, type Project, type Sequence, type Track, type Clip } from '@cut/core';
import { Diamond, Gauge, Maximize2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Button, cx, IconButton, Menu } from '../../ui/index.tsx';
import { animatedPaths, clipName, guards, onClip, select } from '../commands.ts';
import { player } from '../engine/player.ts';
import { NumberField } from '../inspector/fields.tsx';
import { armOf, dragArm, easeKeys, gridLines, moveKeys, parts, removeKeys, restKeys, sample, smoothKeys, type Arm } from '../logic/curves.ts';
import { addKey, exprOf, getPath, keyAt, keysOf, removeKey, setPath, valueAt, type Animated } from '../logic/keys.ts';
import { movable, propertyOf, type Property } from '../logic/properties.ts';
import { isTimed } from '../logic/speed.ts';
import { lockReason } from '../logic/timeline.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, commit, finishPreview, keyFrames, leadOf, preview, useEd, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { DockSwitch } from '../timeline/DockSwitch.tsx';
import { tickLabel, ticks } from '../timeline/layout.ts';
import { useSize } from '../useSize.ts';
import { contextFor } from '../viewer/stage.ts';
import { EaseMenu } from './EaseMenu.tsx';
import { SpeedBar, SpeedGraph, type SpeedSpot } from './Speed.tsx';

const RULER = 22, SPEED = 'speed';
export interface View { l: number; r: number; lo: number; hi: number }

export function Curves() {
  const p = useEdited(), seq = useSequence(), ids = useEditor((s) => s.selection);
  if (!p || !seq) return null;
  const g = leadOf(seq, ids);
  if (!g || (!movable(g.clip).length && !isTimed(g.clip))) return <DockFrame><Choose seq={seq} p={p} what="movement" fits={(c) => movable(c).length > 0} moves={(c) => animatedPaths(c).length > 0 || ('timeMap' in c && !!c.timeMap)} /></DockFrame>;
  return <Desk key={g.clip.id} p={p} seq={seq} track={g.track} clip={g.clip} />;
}
export function DockFrame({ bar, children }: { bar?: ReactNode; children: ReactNode }) {
  return <section className="tl" aria-label="Curves and nodes"><div className="tl-bar" role="toolbar" aria-label="Tools"><DockSwitch /><i className="rule" />{bar}</div>{children}</section>;
}
/** Offers the clips worth opening here instead of an empty box. */
export function Choose({ seq, p, what, fits, moves }: { seq: Sequence; p: Project; what: string; fits(c: Clip): boolean; moves(c: Clip): boolean }) {
  const all = seq.tracks.flatMap((t) => t.clips).filter(fits), first = all.filter(moves);
  return (
    <div className="dock-empty"><p>Select a clip to see its {what}.{first.length ? ` These have some already:` : ''}</p>
      <div>{(first.length ? first : all.filter((c) => c.kind === 'video' || c.kind === 'capture' || c.kind === 'text')).slice(0, 8).map((c) => <Button key={c.id} size="sm" onClick={() => { select([c.id]); const f = useHead.getState().frame; if (f < c.start || f >= clipEnd(c)) player().seek(c.start); }}><span className="clamp-1">{clipName(c, p)}</span></Button>)}</div></div>
  );
}

function Desk({ p, seq, track, clip }: { p: Project; seq: Sequence; track: Track; clip: Clip }) {
  const { key, set } = useEd('key', 'set'), moving = animatedPaths(clip).map((a) => propertyOf(clip, a.path)), [wanted, setWanted] = useState<string | null>(null), [view, setView] = useState<View | null>(null), [part, setPart] = useState(0), [spot, setSpot] = useState<SpeedSpot | null>(null);
  const driven = movable(clip).filter((q) => exprOf(getPath(clip, q.path)) !== null), timed = isTimed(clip);
  const listed = [...moving, ...driven], picked = key?.clipId === clip.id ? key.path : null, path = picked ?? wanted ?? listed[0]?.path ?? (timed ? SPEED : null), prop = path && path !== SPEED ? propertyOf(clip, path) : null;
  useEffect(() => { setView(null); setPart(0); setSpot(null); }, [path]);
  const show = (x: string) => { setWanted(x); set({ key: null }); }, f = useHead((s) => s.settled) - clip.start, ctx = contextFor(p, seq, clip);
  const start = (q: Property) => { const at = Math.max(0, Math.min(clip.duration - 1, f)); if (commit(`Animate ${q.label.toLowerCase()}`, onClip(clip.id, guards(q.path), (c) => setPath(c, q.path, addKey(getPath(c, q.path) ?? q.fallback, at, ctx, q.fallback))))) { setWanted(q.path); set({ key: { clipId: clip.id, path: q.path, f: Math.round(at) } }); } };
  const blocked = lockReason(seq, track, clip, prop ? guards(prop.path) : 'timing');
  return (
    <DockFrame bar={prop ? <KeyBar seq={seq} clip={clip} prop={prop} part={Math.min(part, prop.parts.length - 1)} blocked={blocked} onFit={() => setView(null)} /> : timed && path === SPEED ? <SpeedBar seq={seq} clip={clip} blocked={blocked} spot={spot} setSpot={setSpot} /> : undefined}>
      <div className="tl-body">
        <div className="tl-heads dock-list">
          <div className="dock-name clamp-1" title={clipName(clip, p)}>{clipName(clip, p)}</div>
          <div className="dock-rows">
            {listed.map((q) => { const v = parts(valueAt(getPath(clip, q.path), Math.max(0, Math.min(clip.duration, f)), ctx, q.fallback)); return (
              <div key={q.path} className={cx('dock-row', path === q.path && 'on')}>
                <button type="button" aria-pressed={path === q.path} onClick={() => show(q.path)}><span className="clamp-1">{q.label}</span><small className="mono">{v.slice(0, 2).map((n, i) => format(n * q.parts[i].factor)).join(' ')}{v.length > 2 ? '…' : ''}</small></button>
                <KeyHere clip={clip} q={q} f={f} ctx={ctx} blocked={lockReason(seq, track, clip, guards(q.path))} />
              </div>); })}
            {timed && <div className={cx('dock-row', path === SPEED && 'on')}><button type="button" aria-pressed={path === SPEED} onClick={() => show(SPEED)}><span><Gauge size={12} aria-hidden /> Speed</span></button></div>}
          </div>
          <Menu size="sm" align="start" label="Animate another property" trigger={<><Plus size={13} />Animate</>} items={movable(clip).filter((q) => !listed.some((x) => x.path === q.path)).map((q) => ({ label: q.label, disabled: !!lockReason(seq, track, clip, guards(q.path)), run: () => start(q) }))} />
        </div>
        {prop ? <Graph key={prop.path} p={p} seq={seq} clip={clip} prop={prop} blocked={blocked} view={view} setView={setView} part={Math.min(part, prop.parts.length - 1)} setPart={setPart} /> : timed && path === SPEED ? <SpeedGraph seq={seq} clip={clip} blocked={blocked} spot={spot} setSpot={setSpot} /> : <div className="dock-empty"><p>Nothing on this clip moves yet. Choose Animate to add a first keyframe at the playhead.</p></div>}
      </div>
    </DockFrame>
  );
}
const format = (n: number): string => (Math.abs(n) >= 100 ? n.toFixed(0) : Number(n.toFixed(Math.abs(n) >= 10 ? 1 : 2)).toString());

function KeyHere({ clip, q, f, ctx, blocked }: { clip: Clip; q: Property; f: number; ctx: ReturnType<typeof contextFor>; blocked: string | null }) {
  const raw = getPath(clip, q.path), here = keyAt(raw, f), inside = f >= 0 && f < clip.duration;
  if (!keysOf(raw)) return null;
  const toggle = () => commit(here ? 'Delete keyframe' : 'Add keyframe', onClip(clip.id, guards(q.path), (c) => setPath(c, q.path, here ? removeKey(getPath(c, q.path), f) : addKey(getPath(c, q.path), f, ctx, q.fallback))));
  return <button type="button" className={cx('key-toggle', here && 'on')} disabled={!!blocked || !inside} aria-pressed={!!here} aria-label={here ? `Remove ${q.label.toLowerCase()} keyframe` : `Add ${q.label.toLowerCase()} keyframe`} title={blocked ?? (inside ? here ? 'Remove this keyframe' : 'Add a keyframe here, without changing the movement' : 'Move the playhead over this clip')} onClick={toggle}><Diamond size={11} fill={here ? 'currentColor' : 'none'} /></button>;
}

/** Exact numbers and shapes for the picked keys. */
function KeyBar({ seq, clip, prop, part: at, blocked, onFit }: { seq: Sequence; clip: Clip; prop: Property; part: number; blocked: string | null; onFit(): void }) {
  const { key, set } = useEd('key', 'set'), raw = getPath(clip, prop.path), mine = key?.clipId === clip.id && key.path === prop.path ? key : null, frames = mine ? keyFrames(mine) : [], keys = keysOf(raw), k = mine && keyAt(raw, mine.f), fps = fpsNumber(seq.fps), info = prop.parts[at];
  const write = (fn: (a: unknown) => Animated) => onClip(clip.id, guards(prop.path), (c) => setPath(c, prop.path, fn(getPath(c, prop.path)))), next = k && keys?.find((x) => x.f > k.f);
  const raise = (v: number) => write((a) => moveKeys(a, frames, 0, v / info.factor - parts(k!.v)[at], at)), ease = (e: Ease) => commit('Change easing', write((a) => easeKeys(a, frames, e)));
  return (
    <span className="dock-tools">
      {k && mine ? <>
        <span className="field-pair"><NumberField label="Keyframe time" bare="Frame" value={k.f} min={0} max={clip.duration} disabled={blocked} on={{ show: () => undefined, save: () => undefined, set: (n) => { const by = Math.round(n) - k.f; if (commit('Move keyframe', write((a) => moveKeys(a, frames, by)))) set({ key: { ...mine, f: k.f + by, more: mine.more?.map((x) => x + by) } }); } }} />
          <NumberField label="Keyframe value" bare={prop.parts.length > 1 ? info.name : 'Value'} unit={info.unit} step={info.step} min={info.min} max={info.max} value={parts(k.v)[at] * info.factor} disabled={blocked} on={{ show: (v) => { preview(raise(v)); }, save: () => { finishPreview('Change keyframe'); }, set: (v) => { commit('Change keyframe', raise(v)); } }} /></span>
        <EaseMenu value={k.ease} span={next ? (next.f - k.f) / fps : 0.5} disabled={blocked ?? (next || frames.length > 1 ? null : 'The last keyframe has nothing to ease towards')} show={(e) => { preview(write((a) => easeKeys(a, frames, e))); }} save={() => { finishPreview('Change easing'); }} set={ease} />
        <Button size="sm" tone="plain" disabled={!!blocked || (keys?.length ?? 0) < 3} title="Run through the picked keyframes without stopping" onClick={() => commit('Smooth keyframes', write((a) => smoothKeys(a, frames)))}>Pass through</Button>
        <Button size="sm" tone="plain" disabled={!!blocked} title="Come to rest at the picked keyframes" onClick={() => commit('Rest at keyframes', write((a) => restKeys(a, frames)))}>Rest</Button>
        <IconButton size="sm" label={frames.length > 1 ? `Delete ${frames.length} keyframes (Del)` : 'Delete keyframe (Del)'} disabled={!!blocked} onClick={() => { if (commit(frames.length > 1 ? 'Delete keyframes' : 'Delete keyframe', write((a) => removeKeys(a, frames)))) set({ key: null }); }}><Trash2 size={14} /></IconButton>
        {frames.length > 1 && <span className="quiet">{frames.length} picked</span>}
      </> : <span className="quiet">{exprOf(raw) !== null ? 'Driven by an expression. Change it in the inspector.' : keys ? 'Drag keyframes and their handles. Drag across several to pick them, double-click the curve to add one.' : ''}</span>}
      <span className="spacer" />
      <Button size="sm" tone="plain" title="Show the whole movement" onClick={onFit}><Maximize2 size={12} />Fit</Button>
    </span>
  );
}

function Graph({ p, seq, clip, prop, blocked, view, setView, part: at, setPart: choose }: { p: Project; seq: Sequence; clip: Clip; prop: Property; blocked: string | null; view: View | null; setView(v: View | null): void; part: number; setPart(i: number): void }) {
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box), { key, set } = useEd('key', 'set'), [area, setArea] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null), dragging = useRef(false);
  const raw = getPath(clip, prop.path), keys = keysOf(raw) ?? [], ctx = contextFor(p, seq, clip), info = prop.parts[at], H = h - RULER;
  const mine = key?.clipId === clip.id && key.path === prop.path ? key : null, frames = mine ? keyFrames(mine) : [], on = (f: number) => frames.some((x) => Math.abs(x - f) < 0.5);
  const curves = useMemo(() => prop.parts.map((_, i) => sample(raw, ctx, 0, clip.duration, Math.max(60, Math.min(600, Math.round(w / 3))), i, prop.fallback)), [raw, clip.duration, prop, w]);
  // The scale holds still while something is dragged, or the point under the hand would run away from it.
  const held = useRef<View | null>(null), auto = useMemo(() => fitView(curves.flat().map((q) => q.v), clip.duration, info.step / info.factor), [curves, clip.duration]), v = view ?? (dragging.current ? held.current ?? auto : auto);
  if (!dragging.current) held.current = v;
  const X = (f: number) => ((f - v.l) / (v.r - v.l)) * w, Y = (n: number) => RULER + H - ((n - v.lo) / (v.hi - v.lo)) * H, perF = w / (v.r - v.l), perV = H / (v.hi - v.lo);
  const write = (fn: (a: unknown) => Animated) => onClip(clip.id, guards(prop.path), (c) => setPath(c, prop.path, fn(getPath(c, prop.path)))), spot = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const pick = (fs: number[]) => set({ key: fs.length ? { clipId: clip.id, path: prop.path, f: fs[0], more: fs.slice(1) } : null });
  const snapF = (f: number) => { const head = useHead.getState().frame - clip.start; return Math.abs(f - head) * perF < 6 ? head : Math.round(f); };

  const dragKey = (e: PointerEvent<Element>, f: number, i: number) => {
    const was = on(f) ? frames : e.shiftKey ? [f, ...frames] : [f];
    if (e.shiftKey && on(f)) { e.stopPropagation(); e.preventDefault(); pick(frames.filter((x) => x !== f)); return; }
    choose(i); pick([f, ...was.filter((x) => x !== f)]);
    if (blocked) { e.stopPropagation(); return; }
    dragging.current = true;
    let by = 0, up = 0;
    follow(e, {
      cursor: 'move',
      move(dx, dy, m) {
        const side = m.shiftKey && Math.abs(dx) > Math.abs(dy), tall = m.shiftKey && !side;
        by = tall ? 0 : Math.max(-Math.min(...was), Math.min(clip.duration - Math.max(...was), snapF(f + dx / perF) - f));
        const step = info.step / info.factor, raise = side ? 0 : -dy / perV;
        up = Math.round(raise / step) * step;
        const [lo, hi] = [(info.min ?? -Infinity) / info.factor, (info.max ?? Infinity) / info.factor], v0 = parts(keyAt(raw, f)!.v)[i];
        up = Math.max(lo - v0, Math.min(hi - v0, up));
        preview(write((a) => moveKeys(a, was, by, up, i)));
        pick([f, ...was.filter((x) => x !== f)].map((x) => x + by));
      },
      end(moved, keep) {
        dragging.current = false;
        if (moved && keep && (by || up)) finishPreview(was.length > 1 ? 'Move keyframes' : 'Move keyframe'); else { cancelPreview(); pick([f, ...was.filter((x) => x !== f)]); }
        if (!moved) { player().pause(); player().seek(clip.start + Math.min(clip.duration - 1, f)); }
      },
    });
  };
  const dragHandle = (e: PointerEvent<Element>, f: number, arm: Arm) => {
    const from = armOf(raw, f, arm, at);
    if (!from || blocked) return;
    dragging.current = true;
    follow(e, {
      cursor: 'grabbing',
      move(dx, dy, m) { preview(write((a) => dragArm(a, f, arm, at, { f: from.f + dx / perF, v: from.v - dy / perV }, m.altKey))); },
      end(moved, keep) { dragging.current = false; if (moved && keep) finishPreview('Shape curve'); else cancelPreview(); },
    });
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const s = spot(e);
    if (s.y < RULER) { const pl = player(); pl.pause(); const go = (x: number) => pl.seek(clip.start + Math.max(0, Math.min(clip.duration - 1, Math.floor(v.l + x / perF))), { scrub: true }); go(s.x); follow(e, { move: (dx) => go(s.x + dx), end() { pl.seek(pl.frame); } }); return; }
    const before = e.shiftKey ? frames : [];
    follow(e, {
      move(dx, dy) {
        const a = { x0: Math.min(s.x, s.x + dx), y0: Math.min(s.y, s.y + dy), x1: Math.max(s.x, s.x + dx), y1: Math.max(s.y, s.y + dy) };
        setArea(a);
        pick([...new Set([...before, ...keys.filter((k) => { const kx = X(k.f); return kx >= a.x0 && kx <= a.x1 && parts(k.v).some((n) => Y(n) >= a.y0 && Y(n) <= a.y1); }).map((k) => k.f)])]);
      },
      end(moved) { setArea(null); if (!moved && !e.shiftKey) pick([]); },
    });
  };
  const add = (e: { clientX: number; clientY: number }) => {
    const s = spot(e), f = Math.max(0, Math.min(clip.duration, Math.round(v.l + s.x / perF)));
    if (s.y < RULER || blocked || !keysOf(raw) || keyAt(raw, f)) return;
    if (commit('Add keyframe', write((a) => addKey(a, f, ctx, prop.fallback)))) pick([f]);
  };
  const latest = useRef(v);
  latest.current = v;
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = latest.current, r = el.getBoundingClientRect(), zoom = Math.exp((Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : 0) * (e.ctrlKey ? 0.01 : 0.002)), fx = (e.clientX - r.left) / r.width, fy = 1 - (e.clientY - r.top - RULER) / (r.height - RULER);
      if (e.ctrlKey || e.metaKey) { const f = c.l + fx * (c.r - c.l), span = Math.max(8, Math.min(clip.duration * 1.6, (c.r - c.l) * zoom)); setView({ ...c, l: f - fx * span, r: f + (1 - fx) * span }); }
      else if (e.altKey) { const n = c.lo + fy * (c.hi - c.lo), span = (c.hi - c.lo) * zoom; setView({ ...c, lo: n - fy * span, hi: n + (1 - fy) * span }); }
      else { const d = (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) ? (e.deltaX || e.deltaY) / r.width : 0) * (c.r - c.l), u = (!e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? -e.deltaY / r.height : 0) * (c.hi - c.lo); setView({ l: c.l + d, r: c.r + d, lo: c.lo + u, hi: c.hi + u }); }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [clip.duration, setView]);

  const fps = fpsNumber(seq.fps), t = ticks(perF, fps), marks: number[] = [];
  if (w) for (let f = Math.ceil((v.l + clip.start) / t.major) * t.major; f <= v.r + clip.start; f += t.major) marks.push(f);
  const rows = w ? gridLines(v.lo * info.factor, v.hi * info.factor, Math.max(2, Math.floor(H / 44))) : [], line = (i: number) => curves[i].map((q, n) => `${n ? 'L' : 'M'}${X(q.f).toFixed(1)} ${Y(q.v).toFixed(1)}`).join('');
  return (
    <div className="graph" ref={box} data-testid="curves" onPointerDown={down} onDoubleClick={add}>
      {w > 0 && <svg width={w} height={h} role="group" aria-label={`${prop.label} over the length of the clip`}>
        <rect className="beyond" x={0} y={RULER} width={Math.max(0, X(0))} height={H} /><rect className="beyond" x={X(clip.duration)} y={RULER} width={Math.max(0, w - X(clip.duration))} height={H} />
        {rows.map((n) => <g key={n}><path className="grid" d={`M0 ${Math.round(Y(n / info.factor)) + 0.5}H${w}`} /><text x={6} y={Y(n / info.factor) - 4}>{format(n)}{info.unit}</text></g>)}
        {marks.map((f) => <g key={f}><path className="grid" d={`M${Math.round(X(f - clip.start)) + 0.5} ${RULER - 6}V${h}`} /><text x={X(f - clip.start) + 4} y={12}>{tickLabel(f, t.major, fps)}</text></g>)}
        <path className="edge" d={`M0 ${RULER + 0.5}H${w}`} />
        {prop.parts.map((q, i) => <g key={q.name} className={i === at ? 'line on' : 'line'}>
          <path className="near" d={line(i)} onPointerDown={i === at ? undefined : (e) => { e.stopPropagation(); choose(i); }} /><path d={line(i)} />
          {prop.parts.length > 1 && <text x={Math.min(w - 74, X(Math.min(clip.duration, v.r)) + 6)} y={Y(curves[i].at(-1)!.v) + 4}>{q.name}</text>}
        </g>)}
        {keys.filter((k) => on(k.f)).map((k) => (['in', 'out'] as const).map((arm) => { const q = armOf(raw, k.f, arm, at); return q && <g key={`${k.f}${arm}`} className="arm"><path d={`M${X(k.f)} ${Y(parts(k.v)[at])}L${X(q.f)} ${Y(q.v)}`} /><circle cx={X(q.f)} cy={Y(q.v)} r={4.5} data-arm={`${k.f}:${arm}`} onPointerDown={(e) => dragHandle(e, k.f, arm)} /></g>; }))}
        {prop.parts.map((_, i) => keys.map((k) => <rect key={`${i}:${k.f}`} className={cx('knot', on(k.f) && 'on', i !== at && 'other')} x={-4.5} y={-4.5} width={9} height={9} transform={`translate(${X(k.f)} ${Y(parts(k.v)[i])}) rotate(45)`} tabIndex={i === at ? 0 : -1} role="button" aria-label={`${prop.label} ${format(parts(k.v)[i] * prop.parts[i].factor)}${prop.parts[i].unit} at frame ${k.f}`} data-knot={`${i}:${k.f}`} onPointerDown={(e) => dragKey(e, k.f, i)} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick([k.f]); } }} />))}
        {area && <rect className="area" x={area.x0} y={area.y0} width={area.x1 - area.x0} height={area.y1 - area.y0} />}
      </svg>}
      <Head at={(f) => X(f - clip.start)} top={0} height={h} within={w} />
    </div>
  );
}
/** The playhead, moved without redrawing the curves. */
export function Head({ at, top, height, within }: { at(frame: number): number; top: number; height: number; within: number }) {
  const ref = useRef<HTMLElement>(null), where = useRef(at);
  where.current = at;
  useLayoutEffect(() => {
    const put = () => { const x = where.current(useHead.getState().frame), el = ref.current; if (el) { el.style.transform = `translateX(${x}px)`; el.style.opacity = x < -1 || x > within + 1 ? '0' : '1'; } };
    put();
    return useHead.subscribe(put);
  });
  return <i ref={ref} className="graph-head" style={{ top, height }} />;
}
/** Everything in view with some air around it; a value that never changes still gets a readable scale. */
export function fitView(values: number[], length: number, least: number): View {
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo, pad = span > least * 2 ? span * 0.16 : Math.max(least * 10, Math.abs(hi) * 0.1);
  return { l: -length * 0.035, r: length * 1.05, lo: lo - pad, hi: hi + pad };
}
