/** The whole recording at a glance: its sound, its chapters, the selects, and what is left out. Click to go there. */
import type { Chapter, LeftOut, Removal, Select } from '@cut/footage/long/model.ts';
import type { Project, Transcript } from '@cut/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { clock } from '../lib/format.ts';
import { cx } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { onTime, player } from './state.ts';

interface Wave { perSecond: number; min: number[]; max: number[] }
const waves = new Map<string, Promise<Wave | null>>();
export function useWave(project: Project, assetId: string | null): Wave | null {
  const file = assetId ? project.assets[assetId]?.derived.waveform : undefined, key = file ? `${project.id}/${file}` : '', [wave, setWave] = useState<{ key: string; wave: Wave | null } | null>(null);
  useEffect(() => {
    if (!file) return;
    let live = true, p = waves.get(key);
    if (!p) waves.set(key, (p = fetch(url.file(project.id, file)).then((r) => (r.ok ? (r.json() as Promise<Wave>) : null)).catch(() => null)));
    void p.then((w) => { if (live) setWave({ key, wave: w }); });
    return () => { live = false; };
  }, [key]);
  return wave?.key === key ? wave.wave : null;
}
const strips = new Map<string, Promise<number>>();
/** A small picture of a moment, taken from the thumbnails that were made on import, so a list of selects is there at once. */
export function Thumb({ project, assetId, sec }: { project: Project; assetId: string; sec: number }) {
  const dir = project.assets[assetId]?.derived.thumbs, [every, setEvery] = useState(0);
  useEffect(() => { if (!dir) return; let live = true, p = strips.get(dir); if (!p) strips.set(dir, (p = fetch(url.file(project.id, `${dir}/index.json`)).then((r) => r.json() as Promise<{ everySec: number }>).then((x) => x.everySec, () => 0))); void p.then((n) => { if (live) setEvery(n); }); return () => { live = false; }; }, [dir]);
  if (!project.assets[assetId]?.video || (dir && !every)) return null;
  return <Picture src={dir ? url.file(project.id, `${dir}/${String(Math.floor(sec / every)).padStart(4, '0')}.jpg`) : url.assetFrame(project.id, assetId, Math.round(sec), 200)} alt="" loading="lazy" />;
}
/** Peaks of a stretch, one pair per column, normalised so that quiet recordings can be read too. */
function columns(w: Wave, from: number, to: number, n: number): [number, number][] {
  const a = from * w.perSecond, step = ((to - from) * w.perSecond) / n;
  return Array.from({ length: n }, (_, i) => { let lo = 0, hi = 0; const s = Math.max(0, Math.floor(a + i * step)), e = Math.min(w.max.length, Math.max(s + 1, Math.floor(a + (i + 1) * step))); for (let k = s; k < e; k++) { if (w.min[k] < lo) lo = w.min[k]; if (w.max[k] > hi) hi = w.max[k]; } return [lo, hi]; });
}
const loudest = (w: Wave): number => { const m = w.max.filter((_, i) => i % 7 === 0).sort((x, y) => x - y); return Math.max(0.05, m[Math.floor(m.length * 0.995)] ?? 1); };
const css = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();

function useWidth(ref: React.RefObject<HTMLElement | null>): number { const [w, set] = useState(0); useEffect(() => { const el = ref.current; if (!el) return; const o = new ResizeObserver(() => set(el.clientWidth)); o.observe(el); set(el.clientWidth); return () => o.disconnect(); }, [ref]); return w; }
function draw(c: HTMLCanvasElement, w: number, h: number, wave: Wave | null, from: number, to: number, paint: (t: number) => string): void {
  const k = devicePixelRatio || 1, x = c.getContext('2d')!; c.width = Math.round(w * k); c.height = Math.round(h * k); x.scale(k, k); x.clearRect(0, 0, w, h);
  if (!wave || w < 2) return;
  const cols = columns(wave, from, to, Math.floor(w)), top = loudest(wave), mid = h / 2;
  let last = '';
  cols.forEach(([lo, hi], i) => { const color = paint(from + ((i + 0.5) / cols.length) * (to - from)); if (color !== last) { x.fillStyle = color; last = color; } const a = Math.min(1, hi / top) * (mid - 2), b = Math.min(1, -lo / top) * (mid - 2); x.fillRect(i, mid - Math.max(0.5, a), 1, Math.max(1, a + b)); });
}

export function Overview({ project, assetId, seconds, transcript, selects = [], current, chapters = [], aside = [], removals = [], onSelect }: { project: Project; assetId: string; seconds: number; transcript: Transcript | null; selects?: Select[]; current?: string | null; chapters?: Chapter[]; aside?: LeftOut[]; removals?: Removal[]; onSelect?(id: string): void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null), width = useWidth(box), wave = useWave(project, assetId), [hover, setHover] = useState<number | null>(null);
  const x = (t: number) => (seconds ? (t / seconds) * width : 0), gone = useMemo(() => removals.filter((r) => r.out), [removals]);
  useEffect(() => {
    const c = canvas.current; if (!c || !width) return;
    const film = css(c, '--film'), light = css(c, '--text-1'), base = css(c, '--line-strong'), dim = css(c, '--surface-4'), on = selects.filter((s) => s.status !== 'rejected');
    let r = 0;
    draw(c, width, 64, wave, 0, seconds, (t) => { while (r < gone.length && gone[r].to < t) r++; if (gone[r] && t >= gone[r].from) return dim; const s = on.find((s) => t >= s.t0 && t <= s.t1); return s ? (s.status === 'approved' ? film : light) : base; });
  }, [wave, width, seconds, selects, gone]);
  useEffect(() => onTime((t) => { if (head.current) head.current.style.transform = `translateX(${x(t)}px)`; }), [width, seconds]);
  const at = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.min(seconds, Math.max(0, ((e.clientX - r.left) / r.width) * seconds)); };
  const said = hover !== null ? transcript?.sentences.findLast((s) => s.t0 <= hover && s.t1 > hover - 4) : undefined;
  return (
    <div className="lf-over">
      {chapters.length > 1 && <ol className="lf-chapters" aria-label="Chapters">{chapters.map((c, i) => { const w = x(chapters[i + 1]?.t ?? seconds) - x(c.t); return <li key={c.id} style={{ left: x(c.t), width: w }}><button type="button" title={`${clock(c.t)} ${c.title}`} onClick={() => player.seek(c.t)}>{w > 54 ? c.title : ''}</button></li>; })}</ol>}
      <div className="lf-wave" ref={box} onPointerMove={(e) => { const t = at(e); setHover(t); if (e.buttons === 1) player.seek(t); }} onPointerLeave={() => setHover(null)} onPointerDown={(e) => { if ((e.target as HTMLElement).closest('.lf-mark')) return; player.seek(at(e)); }}>
        <canvas ref={canvas} style={{ width: '100%', height: 64 }} aria-hidden />
        {aside.filter((a) => a.assetId === assetId && a.kind !== 'thin').map((a) => <i key={a.t0} className="lf-left-out" style={{ left: x(a.t0), width: Math.max(3, x(a.t1 - a.t0)) }} title={`${a.why} “${a.quote.slice(0, 90)}”`} />)}
        {selects.map((s, i) => <button key={s.id} type="button" className={cx('lf-mark', s.status, s.id === current && 'now')} style={{ left: x(s.t0), width: Math.max(8, x(s.t1 - s.t0)) }} title={`${i + 1}. ${s.title}`} aria-label={`Select ${i + 1}, ${clock(s.t0)}, ${s.title}`} aria-current={s.id === current || undefined} onClick={() => onSelect?.(s.id)}><span>{i + 1}</span></button>)}
        <div className="lf-head" ref={head} aria-hidden />
        {hover !== null && <div className={cx('lf-hover', x(hover) > width * 0.7 && 'left')} style={{ left: x(hover) }}><b className="mono">{clock(hover)}</b>{said && <span>{said.text}</span>}</div>}
      </div>
      <div className="lf-ticks" aria-hidden>{ticks(seconds, width).map((t) => <span key={t} className="mono" style={{ left: x(t) }}>{clock(t)}</span>)}</div>
    </div>
  );
}
function ticks(seconds: number, width: number): number[] { const step = [5, 10, 15, 30, 60, 120, 300, 600, 900].find((s) => (s / Math.max(1, seconds)) * width > 74) ?? 1800; return Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => i * step).filter((t) => (t / seconds) * width < width - 34); }

/** One select from close by, with both ends to drag. */
export function Trim({ project, select: s, seconds, transcript, onEdge }: { project: Project; select: Select; seconds: number; transcript: Transcript | null; onEdge(edge: 'in' | 'out', sec: number): void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null), width = useWidth(box), wave = useWave(project, s.assetId), [drag, setDrag] = useState<{ edge: 'in' | 'out'; t: number } | null>(null), [view, setView] = useState<[number, number]>([0, 1]);
  const pad = Math.max(4, (s.t1 - s.t0) * 0.16);
  // The frame stays put while an end moves inside it, so the waveform does not slide under the hand.
  useEffect(() => { setView((v) => (s.t0 > v[0] + 1 && s.t1 < v[1] - 1 && v[1] - v[0] < (s.t1 - s.t0) * 1.9 ? v : [Math.max(0, s.t0 - pad), Math.min(seconds, s.t1 + pad)])); }, [s.id, s.t0, s.t1, seconds]);
  const [from, to] = view, x = (t: number) => ((t - from) / (to - from)) * width, t0 = drag?.edge === 'in' ? drag.t : s.t0, t1 = drag?.edge === 'out' ? drag.t : s.t1;
  useEffect(() => { const c = canvas.current; if (!c || !width) return; const on = css(c, s.status === 'approved' ? '--film' : '--text-1'), off = css(c, '--line-strong'); draw(c, width, 56, wave, from, to, (t) => (t >= t0 && t <= t1 ? on : off)); }, [wave, width, from, to, t0, t1, s.status]);
  useEffect(() => onTime((t) => { const el = head.current; if (el) { el.style.transform = `translateX(${x(t)}px)`; el.style.visibility = t < from || t > to ? 'hidden' : 'visible'; } }), [width, from, to]);
  const at = (e: PointerEvent | React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return from + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (to - from); };
  const grab = (edge: 'in' | 'out') => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation(); setDrag({ edge, t: edge === 'in' ? s.t0 : s.t1 });
    const move = (q: PointerEvent) => setDrag({ edge, t: at(q) }), up = (q: PointerEvent) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); setDrag(null); onEdge(edge, at(q)); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  return (
    <div className="lf-trim" ref={box} onPointerDown={(e) => player.seek(at(e))}>
      <canvas ref={canvas} style={{ width: '100%', height: 56 }} aria-hidden />
      {transcript?.sentences.filter((q) => q.t0 > from && q.t0 < to).map((q) => <i key={q.id} className="lf-stop" style={{ left: x(q.t0) }} aria-hidden />)}
      <div className="lf-range" style={{ left: x(t0), width: Math.max(2, x(t1) - x(t0)) }} aria-hidden />
      <div className="lf-grip in" style={{ left: x(t0) }} onPointerDown={grab('in')} title="Drag the start" aria-hidden />
      <div className="lf-grip out" style={{ left: x(t1) }} onPointerDown={grab('out')} title="Drag the end" aria-hidden />
      <div className="lf-head" ref={head} aria-hidden />
    </div>
  );
}
