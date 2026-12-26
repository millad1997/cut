import { ease, EaseName, type Ease } from '@cut/core';
import { Trash2 } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import { cx } from '../../ui/index.tsx';
import { animatedPaths, guards, onClip } from '../commands.ts';
import { player } from '../engine/player.ts';
import { getPath, keysOf, moveKey, removeKey, setEase, setPath } from '../logic/keys.ts';
import { bezierOf } from '../logic/curves.ts';
import { propertyOf } from '../logic/properties.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, commit, finishPreview, preview, useEd } from '../state.ts';
import { NumberField, Pick, words } from './fields.tsx';
import { useTarget, useWrite } from './Prop.tsx';

/** Every animated property of the clip on one small time axis. */
export function KeyStrip() {
  const { clip, f, seq } = useTarget(), { key, set } = useEd('key', 'set'), { blocked } = useWrite(guards(key?.clipId === clip.id ? key.path : '')), box = useRef<HTMLDivElement>(null);
  const rows = animatedPaths(clip);
  if (!rows.length) return <p className="prop-hint">Driven by an expression.</p>;
  const x = (n: number) => `${(Math.max(0, Math.min(clip.duration, n)) / clip.duration) * 100}%`, mine = key?.clipId === clip.id ? key : null;
  const seekTo = (n: number) => { player().pause(); player().seek(clip.start + Math.min(clip.duration - 1, n)); };
  const grab = (e: PointerEvent<HTMLButtonElement>, path: string, from: number) => {
    set({ key: { clipId: clip.id, path, f: from } });
    const w = box.current!.getBoundingClientRect().width;
    let to = from;
    follow(e, {
      cursor: 'grabbing',
      move(dx) { if (blocked) return; const n = Math.max(0, Math.min(clip.duration, Math.round(from + (dx / w) * clip.duration))); if (n === to) return; to = n; preview(onClip(clip.id, guards(path), (c) => setPath(c, path, moveKey(getPath(c, path), from, to)))); set({ key: { clipId: clip.id, path, f: to } }); },
      end(moved, keep) { if (to !== from && keep) finishPreview('Move keyframe'); else { cancelPreview(); set({ key: { clipId: clip.id, path, f: from } }); if (!moved) seekTo(from); } },
    });
  };
  const picked = mine && keysOf(getPath(clip, mine.path))?.find((k) => Math.abs(k.f - mine.f) < 0.5), after = mine && keysOf(getPath(clip, mine.path))?.find((k) => k.f > mine.f + 0.5);
  return (
    <>
      <div className="key-strip">
        <div className="key-names">{rows.map((r) => <span key={r.path} className={cx('clamp-1', mine?.path === r.path && 'on')}>{propertyOf(clip, r.path).label}</span>)}</div>
        <div className="key-lanes" ref={box} onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seekTo(Math.round(((e.clientX - r.left) / r.width) * clip.duration)); }}>
          {rows.map((r) => <div key={r.path} className="key-lane">{r.frames.length > 1 && <i style={{ left: x(r.frames[0]), right: `calc(100% - ${x(r.frames.at(-1)!)})` }} />}{r.frames.map((k, i) => <button key={i} type="button" className={cx('key-dot', mine?.path === r.path && Math.abs(mine.f - k) < 0.5 && 'on')} style={{ left: x(k) }} aria-label={`${propertyOf(clip, r.path).label} keyframe at frame ${k}`} onPointerDown={(e) => grab(e, r.path, k)} />)}</div>)}
          <b style={{ left: x(f) }} />
        </div>
      </div>
      {mine && picked && <>
        <div className="row key-edit"><NumberField label="Keyframe time" bare="Frame" value={picked.f} min={0} max={clip.duration} disabled={blocked} on={{ show: () => undefined, save: () => undefined, set: (n) => { if (commit('Move keyframe', onClip(clip.id, guards(mine.path), (c) => setPath(c, mine.path, moveKey(getPath(c, mine.path), mine.f, n))))) set({ key: { ...mine, f: Math.round(n) } }); } }} />
          <button type="button" className="mini" aria-label="Delete keyframe" title="Delete keyframe (Del)" disabled={!!blocked} onClick={() => { commit('Delete keyframe', onClip(clip.id, guards(mine.path), (c) => setPath(c, mine.path, removeKey(getPath(c, mine.path), mine.f)))); set({ key: null }); }}><Trash2 size={13} /></button></div>
        {after ? <Easing value={picked.ease} span={(after.f - picked.f) / (seq.fps.num / seq.fps.den)} blocked={blocked} show={(e) => { preview(onClip(clip.id, guards(mine.path), (c) => setPath(c, mine.path, setEase(getPath(c, mine.path), mine.f, e)))); }} save={() => { finishPreview('Change easing'); }} set={(e) => { commit('Change easing', onClip(clip.id, guards(mine.path), (c) => setPath(c, mine.path, setEase(getPath(c, mine.path), mine.f, e)))); }} />
          : <p className="prop-hint">This is the last keyframe. Easing is set on the keyframe a move starts from.</p>}
      </>}
    </>
  );
}

export const EASE_LABELS: Record<string, string> = { linear: 'Even', hold: 'Hold, then jump', in: 'Ease in', out: 'Ease out', inOut: 'Ease in and out', inCubic: 'Ease in, strong', outCubic: 'Ease out, strong', inOutCubic: 'Smooth (standard)', inExpo: 'Ease in, sharp', outExpo: 'Ease out, sharp', inOutExpo: 'Snap', inBack: 'Wind up', outBack: 'Overshoot', inOutBack: 'Wind up and overshoot', outElastic: 'Elastic', outBounce: 'Bounce' };
const S = 148, PAD = 40;

/** The curve between two keyframes, with Bézier handles to bend it. */
export function Easing({ value, span, show, save, set, blocked }: { value: Ease | undefined; span: number; show(e: Ease): void; save(): void; set(e: Ease): void; blocked: string | null }) {
  const now: Ease = value ?? 'inOutCubic', kind = typeof now === 'string' ? now : 'bezier' in now ? 'bezier' : 'spring', svg = useRef<SVGSVGElement>(null);
  const bez = bezierOf(now);
  const X = (t: number) => PAD / 2 + t * (S - PAD), Y = (v: number) => S - PAD - v * (S - PAD * 2);
  const curve = Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${X(i / 60).toFixed(1)} ${Y(ease(now, i / 60, span)).toFixed(1)}`).join(' ');
  const grab = (e: PointerEvent<SVGCircleElement>, i: 0 | 2) => {
    if (!bez || blocked) return;
    const r = svg.current!.getBoundingClientRect(), k = S / r.width;
    follow(e, {
      cursor: 'grabbing',
      move(_dx, _dy, m) { const next = [...bez] as typeof bez; next[i] = Number(Math.min(1, Math.max(0, ((m.clientX - r.left) * k - PAD / 2) / (S - PAD))).toFixed(3)); next[i + 1] = Number(Math.min(2, Math.max(-1, (S - PAD - (m.clientY - r.top) * k) / (S - PAD * 2))).toFixed(3)); show({ bezier: next }); },
      end(moved, keep) { if (moved && keep) save(); else cancelPreview(); },
    });
  };
  const spring = typeof now === 'object' && 'spring' in now ? now.spring : null;
  return (
    <div className="easing">
      <svg ref={svg} viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`Easing curve: ${EASE_LABELS[kind] ?? words(kind)}`}>
        <path className="grid" d={`M${X(0)} ${Y(0)}H${X(1)}M${X(0)} ${Y(1)}H${X(1)}`} />
        {bez && <path className="arm" d={`M${X(0)} ${Y(0)}L${X(bez[0])} ${Y(bez[1])}M${X(1)} ${Y(1)}L${X(bez[2])} ${Y(bez[3])}`} />}
        <path className="curve" d={curve} />
        {bez && !blocked && <><circle cx={X(bez[0])} cy={Y(bez[1])} r={5} data-bezier="0" onPointerDown={(e) => grab(e, 0)} /><circle cx={X(bez[2])} cy={Y(bez[3])} r={5} data-bezier="1" onPointerDown={(e) => grab(e, 2)} /></>}
      </svg>
      <div className="easing-side">
        <Pick label="Easing" disabled={blocked} value={kind} options={[...EaseName.options.map((n) => ({ value: n as string, label: EASE_LABELS[n] })), { value: 'bezier', label: 'Custom curve' }, { value: 'spring', label: 'Spring' }]} onChange={(v) => set(v === 'bezier' ? { bezier: bez ?? [0.65, 0, 0.35, 1] } : v === 'spring' ? { spring: { stiffness: 170, damping: 18, mass: 1 } } : (v as EaseName))} />
        {spring && <><NumberField label="Stiffness" bare="Stiffness" value={spring.stiffness} min={10} max={1200} disabled={blocked} on={{ show: (v) => show({ spring: { ...spring, stiffness: v } }), save, set: (v) => set({ spring: { ...spring, stiffness: v } }) }} /><NumberField label="Damping" bare="Damping" value={spring.damping} min={1} max={100} disabled={blocked} on={{ show: (v) => show({ spring: { ...spring, damping: v } }), save, set: (v) => set({ spring: { ...spring, damping: v } }) }} /></>}
        {kind === 'bezier' && bez && <span className="mono quiet">{bez.map((n) => n.toFixed(2)).join('  ')}</span>}
        <span className="quiet">{span.toFixed(2)} s</span>
      </div>
    </div>
  );
}
