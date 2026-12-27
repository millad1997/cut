import { useEffect, useRef, useState } from 'react';
import { Segmented } from '../../ui/index.tsx';
import { player } from '../engine/player.ts';
import { histogramOf, type ScopeKind } from '../logic/grade.ts';
import { colours } from '../timeline/draw.ts';

const W = 216, H = 122, SW = 180, KEEP = 'cut.scope';
const NAMES: Record<ScopeKind, string> = { parade: 'Red, green and blue levels from left to right', waveform: 'Brightness from left to right', vector: 'Hue and saturation', histogram: 'How much of the picture has each brightness' };
const last = (): ScopeKind => { try { const v = localStorage.getItem(KEEP); return v && v in NAMES ? (v as ScopeKind) : 'parade'; } catch { return 'parade'; } };

/** Measures the preview itself, after every effect. Read from a small copy, which is plenty for judging levels. */
export function Scopes() {
  const ref = useRef<HTMLCanvasElement>(null), note = useRef<HTMLParagraphElement>(null), [kind, setKind] = useState(last);
  useEffect(() => {
    const small = document.createElement('canvas'), sc = small.getContext('2d', { willReadFrequently: true })!, out = ref.current!.getContext('2d', { willReadFrequently: true })!, p = player();
    let at = 0, words = 0;
    const read = (c: HTMLCanvasElement) => {
      const t = performance.now();
      if (p.rate && t - at < 100) return; // ten times a second is enough while playing, and leaves time to draw
      at = t;
      small.width = SW; small.height = Math.max(8, Math.round((SW * c.height) / c.width));
      sc.drawImage(c, 0, 0, small.width, small.height);
      const img = sc.getImageData(0, 0, small.width, small.height);
      paint(out, img, kind);
      if (note.current && (t - words > 400 || !p.rate)) { words = t; const h = histogramOf(img.data, 4), share = (v: number) => (v < 0.001 ? 'none' : v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`); note.current.textContent = `No detail left: shadows ${share(h.dark)}, highlights ${share(h.bright)}`; }
    };
    p.drawn.add(read);
    p.invalidate();
    return () => { p.drawn.delete(read); };
  }, [kind]);
  const choose = (k: ScopeKind) => { setKind(k); try { localStorage.setItem(KEEP, k); } catch { /* not remembered */ } };
  return (
    <div className="scopes" onPointerDown={(e) => e.stopPropagation()}>
      <Segmented size="sm" label="Scope" value={kind} onChange={choose} options={[{ value: 'parade', label: 'RGB', title: NAMES.parade }, { value: 'waveform', label: 'Luma', title: NAMES.waveform }, { value: 'vector', label: 'Vector', title: NAMES.vector }, { value: 'histogram', label: 'Levels', title: NAMES.histogram }]} />
      <canvas ref={ref} data-testid="scope" width={W * 2} height={H * 2} style={{ width: W, height: H }} role="img" aria-label={`${NAMES[kind]}, measured from the preview`} />
      <p ref={note} />
    </div>
  );
}

const R = [255, 70, 70] as const, G = [70, 235, 90] as const, B = [90, 130, 255] as const;
function paint(ctx: CanvasRenderingContext2D, img: ImageData, kind: ScopeKind): void {
  const w = W * 2, h = H * 2, k = colours(), line = 'rgb(255 255 255 / 0.16)';
  ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = k.well; ctx.fillRect(0, 0, w, h);
  if (kind === 'histogram') {
    const g = histogramOf(img.data), n = g.luma.length, all = [...g.r, ...g.g, ...g.b].sort((a, b) => a - b), top = Math.max(1, all[Math.floor(all.length * 0.985)]) * 1.1;
    ctx.fillStyle = line; for (const v of [0.25, 0.5, 0.75]) ctx.fillRect(Math.round(v * w), 0, 1, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const [d, c] of [[g.r, R], [g.g, G], [g.b, B]] as const) { ctx.fillStyle = `rgb(${c.map((v) => Math.round(v * 0.62)).join(' ')})`; ctx.beginPath(); ctx.moveTo(0, h); for (let i = 0; i < n; i++) ctx.lineTo(((i + 0.5) / n) * w, h - Math.min(1, d[i] / top) * (h - 10)); ctx.lineTo(w, h); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
    return;
  }
  const { data, width, height } = img, hits = ctx.getImageData(0, 0, w, h), px = hits.data;
  const add = (x: number, y: number, r: number, g: number, b: number, s: number) => { const i = (Math.round(y) * w + Math.round(x)) * 4; if (i < 0 || i >= px.length) return; px[i] = Math.min(255, px[i] + r * s); px[i + 1] = Math.min(255, px[i + 1] + g * s); px[i + 2] = Math.min(255, px[i + 2] + b * s); };
  const level = (v: number) => h - 6 - (v / 255) * (h - 12), s = Math.min(1, 26 / height), third = w / 3;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    if (kind === 'parade') { const u = (x / width) * (third - 8) + 4; add(u, level(r), ...R, s); add(u + third, level(g), ...G, s); add(u + third * 2, level(b), ...B, s); }
    else if (kind === 'waveform') { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, u = (x / width) * (w - 8) + 4; add(u, level(l), 220, 220, 220, s); add(u + 1, level(l), 220, 220, 220, s); }
    else { const cb = (-0.1146 * r - 0.3854 * g + 0.5 * b) / 127.5, cr = (0.5 * r - 0.4542 * g - 0.0458 * b) / 127.5; add(w / 2 + cb * h * 0.48, h / 2 - cr * h * 0.48, 90 + r * 0.65, 90 + g * 0.65, 90 + b * 0.65, 0.35); }
  }
  ctx.putImageData(hits, 0, 0);
  ctx.strokeStyle = line; ctx.lineWidth = 1; ctx.beginPath();
  if (kind === 'vector') { ctx.moveTo(w / 2, 8); ctx.lineTo(w / 2, h - 8); ctx.moveTo(w / 2 - h * 0.45, h / 2); ctx.lineTo(w / 2 + h * 0.45, h / 2); ctx.moveTo(w / 2 + h * 0.36, h / 2); ctx.arc(w / 2, h / 2, h * 0.36, 0, Math.PI * 2); }
  else for (const v of [0, 64, 128, 191, 255]) { const y = Math.round(level(v)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  if (kind !== 'vector') return;
  // Boxes where fully saturated primaries fall, and the line that skin of any tone keeps close to.
  ctx.font = `500 15px ${k['font-ui']}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [name, r, g, b] of [['R', 191, 0, 0], ['Y', 191, 191, 0], ['G', 0, 191, 0], ['C', 0, 191, 191], ['B', 0, 0, 191], ['M', 191, 0, 191]] as const) { const x = w / 2 + ((-0.1146 * r - 0.3854 * g + 0.5 * b) / 127.5) * h * 0.48, y = h / 2 - ((0.5 * r - 0.4542 * g - 0.0458 * b) / 127.5) * h * 0.48; ctx.strokeStyle = 'rgb(255 255 255 / 0.32)'; ctx.strokeRect(x - 7, y - 7, 14, 14); ctx.fillStyle = k['text-3']; ctx.fillText(name, w / 2 + (x - w / 2) * 1.24, h / 2 + (y - h / 2) * 1.2); }
  ctx.strokeStyle = 'rgb(255 255 255 / 0.4)'; ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.lineTo(w / 2 - Math.cos((57 * Math.PI) / 180) * h * 0.4, h / 2 - Math.sin((57 * Math.PI) / 180) * h * 0.4); ctx.stroke();
}
