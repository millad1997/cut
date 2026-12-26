import { ease, EaseName, type Ease } from '@cut/core';
import { Trash2 } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import { cx } from '../../ui/index.tsx';
import { animatedPaths, onClip } from '../commands.ts';
import { player } from '../engine/player.ts';
import { getPath, keysOf, moveKey, removeKey, setEase, setPath } from '../logic/keys.ts';
import { cancelPreview, commit, finishPreview, preview, useEditor } from '../state.ts';
import { NumberField, Pick, Section, words } from './fields.tsx';
import { effectName } from './Effects.tsx';
import { useTarget, useWrite } from './Prop.tsx';

const NAMES: Record<string, string> = { 'transform.x': 'Position X', 'transform.y': 'Position Y', 'transform.scale': 'Scale', 'transform.rotation': 'Rotation', 'transform.opacity': 'Opacity', 'transform.rotX': 'Tilt forward', 'transform.rotY': 'Turn', view: 'Camera', crop: 'Framing', gain: 'Volume', pan: 'Balance' };
function nameOf(path: string, clip: unknown): string {
  if (NAMES[path]) return NAMES[path];
  const m = /^effects\.(\d+)\.params\.(.+)$/.exec(path);
  if (m) return `${effectName(String(getPath(clip, `effects.${m[1]}.type`)))}: ${words(m[2]).toLowerCase()}`;
  return words(path.split('.').at(-1)!);
}

/** Every animated property of the clip on one small time axis. */
export function Keyframes() {
  const { clip, f, seq } = useTarget(), { blocked } = useWrite('framing'), { key, set } = useEditor(), box = useRef<HTMLDivElement>(null);
  const rows = animatedPaths(clip);
  if (!rows.length) return null;
  const x = (n: number) => `${(Math.max(0, Math.min(clip.duration, n)) / clip.duration) * 100}%`, mine = key?.clipId === clip.id ? key : null;
  const seekTo = (n: number) => { player().pause(); player().seek(clip.start + Math.min(clip.duration - 1, n)); };
  const grab = (e: PointerEvent<HTMLButtonElement>, path: string, from: number) => {
    e.preventDefault(); e.stopPropagation();
    set({ key: { clipId: clip.id, path, f: from } });
    e.currentTarget.focus();
    const el = e.currentTarget, w = box.current!.getBoundingClientRect().width, x0 = e.clientX;
    let to = from;
    if (blocked) { seekTo(from); return; }
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => { const n = Math.max(0, Math.min(clip.duration, Math.round(from + ((m.clientX - x0) / w) * clip.duration))); if (n === to) return; to = n; preview(onClip(clip.id, 'framing', (c) => setPath(c, path, moveKey(getPath(c, path), from, to)))); set({ key: { clipId: clip.id, path, f: to } }); };
    const end = (ok: boolean) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (to === from) { cancelPreview(); seekTo(from); } else if (ok) finishPreview('Move keyframe'); };
    const up = () => end(true);
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  const picked = mine && keysOf(getPath(clip, mine.path))?.find((k) => Math.abs(k.f - mine.f) < 0.5), after = mine && keysOf(getPath(clip, mine.path))?.find((k) => k.f > mine.f + 0.5);
  return (
    <Section title="Keyframes">
      <div className="key-strip">
        <div className="key-names">{rows.map((r) => <span key={r.path} className={cx('clamp-1', mine?.path === r.path && 'on')}>{nameOf(r.path, clip)}</span>)}</div>
        <div className="key-lanes" ref={box} onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seekTo(Math.round(((e.clientX - r.left) / r.width) * clip.duration)); }}>
          {rows.map((r) => <div key={r.path} className="key-lane">{r.frames.length > 1 && <i style={{ left: x(r.frames[0]), right: `calc(100% - ${x(r.frames.at(-1)!)})` }} />}{r.frames.map((k) => <button key={k} type="button" className={cx('key-dot', mine?.path === r.path && Math.abs(mine.f - k) < 0.5 && 'on')} style={{ left: x(k) }} aria-label={`${nameOf(r.path, clip)} keyframe at frame ${k}`} onPointerDown={(e) => grab(e, r.path, k)} />)}</div>)}
          <b style={{ left: x(f) }} />
        </div>
      </div>
      {mine && picked && <>
        <div className="row key-edit"><NumberField label="Keyframe time" bare="Frame" value={picked.f} min={0} max={clip.duration} disabled={blocked} on={{ show: () => undefined, save: () => undefined, set: (n) => { if (commit('Move keyframe', onClip(clip.id, 'framing', (c) => setPath(c, mine.path, moveKey(getPath(c, mine.path), mine.f, n))))) set({ key: { ...mine, f: Math.round(n) } }); } }} />
          <button type="button" className="mini" aria-label="Delete keyframe" title="Delete keyframe (Del)" disabled={!!blocked} onClick={() => { commit('Delete keyframe', onClip(clip.id, 'framing', (c) => setPath(c, mine.path, removeKey(getPath(c, mine.path), mine.f)))); set({ key: null }); }}><Trash2 size={13} /></button></div>
        {after ? <Easing value={picked.ease} span={(after.f - picked.f) / (seq.fps.num / seq.fps.den)} blocked={blocked} show={(e) => { preview(onClip(clip.id, 'framing', (c) => setPath(c, mine.path, setEase(getPath(c, mine.path), mine.f, e)))); }} save={() => { finishPreview('Change easing'); }} set={(e) => { commit('Change easing', onClip(clip.id, 'framing', (c) => setPath(c, mine.path, setEase(getPath(c, mine.path), mine.f, e)))); }} />
          : <p className="prop-hint">This is the last keyframe. Easing is set on the keyframe a move starts from.</p>}
      </>}
    </Section>
  );
}

const PRESETS: Record<string, [number, number, number, number]> = { inOutCubic: [0.65, 0, 0.35, 1], outCubic: [0.33, 1, 0.68, 1], inCubic: [0.32, 0, 0.67, 0], inOut: [0.45, 0, 0.55, 1], out: [0.5, 1, 0.89, 1], in: [0.11, 0, 0.5, 0], outExpo: [0.16, 1, 0.3, 1], inExpo: [0.7, 0, 0.84, 0], inOutExpo: [0.87, 0, 0.13, 1], outBack: [0.34, 1.56, 0.64, 1], inBack: [0.36, 0, 0.66, -0.56], inOutBack: [0.68, -0.6, 0.32, 1.6], linear: [0.33, 0.33, 0.67, 0.67] };
const EASE_LABELS: Record<string, string> = { linear: 'Even', hold: 'Hold, then jump', in: 'Ease in', out: 'Ease out', inOut: 'Ease in and out', inCubic: 'Ease in, strong', outCubic: 'Ease out, strong', inOutCubic: 'Smooth (standard)', inExpo: 'Ease in, sharp', outExpo: 'Ease out, sharp', inOutExpo: 'Snap', inBack: 'Wind up', outBack: 'Overshoot', inOutBack: 'Wind up and overshoot', outElastic: 'Elastic', outBounce: 'Bounce' };
const S = 148, PAD = 34;

/** The curve between two keyframes, with Bézier handles to bend it. */
export function Easing({ value, span, show, save, set, blocked }: { value: Ease | undefined; span: number; show(e: Ease): void; save(): void; set(e: Ease): void; blocked: string | null }) {
  const now: Ease = value ?? 'inOutCubic', kind = typeof now === 'string' ? now : 'bezier' in now ? 'bezier' : 'spring', svg = useRef<SVGSVGElement>(null);
  const bez: [number, number, number, number] | null = typeof now === 'string' ? PRESETS[now] ?? null : 'bezier' in now ? now.bezier : null;
  const X = (t: number) => PAD / 2 + t * (S - PAD), Y = (v: number) => S - PAD - v * (S - PAD * 2);
  const curve = Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${X(i / 60).toFixed(1)} ${Y(ease(now, i / 60, span)).toFixed(1)}`).join(' ');
  const grab = (e: PointerEvent<SVGCircleElement>, i: 0 | 2) => {
    if (!bez || blocked) return;
    e.preventDefault();
    const el = e.currentTarget, r = svg.current!.getBoundingClientRect(), k = S / r.width;
    el.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (m: globalThis.PointerEvent) => { moved = true; const next = [...bez] as typeof bez; next[i] = Number(Math.min(1, Math.max(0, ((m.clientX - r.left) * k - PAD / 2) / (S - PAD))).toFixed(3)); next[i + 1] = Number(Math.min(2, Math.max(-1, (S - PAD - (m.clientY - r.top) * k) / (S - PAD * 2))).toFixed(3)); show({ bezier: next }); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (moved) save(); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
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
