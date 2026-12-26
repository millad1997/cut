import { useEffect, useRef, useState } from 'react';
import { Segmented } from '../../ui/index.tsx';
import { player } from '../engine/player.ts';
import { colours } from '../timeline/draw.ts';

type Kind = 'parade' | 'waveform' | 'vector';
const W = 224, H = 116, SW = 160;

/** Measures the preview itself, after every effect. Read from a small copy, which is plenty for judging levels. */
export function Scopes() {
  const ref = useRef<HTMLCanvasElement>(null), [kind, setKind] = useState<Kind>('parade');
  useEffect(() => {
    const small = document.createElement('canvas'), sc = small.getContext('2d', { willReadFrequently: true })!, out = ref.current!.getContext('2d')!;
    let last = 0;
    const read = (c: HTMLCanvasElement) => {
      const t = performance.now();
      if (player().rate && t - last < 100) return; // ten times a second is enough while playing, and leaves time to draw
      last = t;
      small.width = SW; small.height = Math.max(8, Math.round((SW * c.height) / c.width));
      sc.drawImage(c, 0, 0, small.width, small.height);
      paint(out, sc.getImageData(0, 0, small.width, small.height), kind);
    };
    player().drawn.add(read);
    player().invalidate();
    return () => { player().drawn.delete(read); };
  }, [kind]);
  return (
    <div className="scopes" onPointerDown={(e) => e.stopPropagation()}>
      <Segmented size="sm" label="Scope" value={kind} onChange={setKind} options={[{ value: 'parade', label: 'RGB' }, { value: 'waveform', label: 'Luma' }, { value: 'vector', label: 'Vector' }]} />
      <canvas ref={ref} width={W * 2} height={H * 2} style={{ width: W, height: H }} role="img" aria-label={`${{ parade: 'Red, green and blue levels', waveform: 'Brightness', vector: 'Hue and saturation' }[kind]} of the preview`} />
    </div>
  );
}

function paint(ctx: CanvasRenderingContext2D, img: ImageData, kind: Kind): void {
  const w = W * 2, h = H * 2, k = colours(), { data, width, height } = img, hits = ctx.createImageData(w, h), px = hits.data;
  const add = (x: number, y: number, r: number, g: number, b: number, s: number) => { const i = (Math.round(y) * w + Math.round(x)) * 4; if (i < 0 || i >= px.length) return; px[i] = Math.min(255, px[i] + r * s); px[i + 1] = Math.min(255, px[i + 1] + g * s); px[i + 2] = Math.min(255, px[i + 2] + b * s); px[i + 3] = 255; };
  const level = (v: number) => h - 6 - (v / 255) * (h - 12), s = Math.min(1, 26 / height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
    if (kind === 'parade') { const u = (x / width) * (w / 3 - 8) + 4; add(u, level(r), 255, 70, 70, s); add(u + w / 3, level(g), 70, 235, 90, s); add(u + (2 * w) / 3, level(b), 90, 130, 255, s); }
    else if (kind === 'waveform') { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, u = (x / width) * (w - 8) + 4; add(u, level(l), 220, 220, 220, s); add(u + 1, level(l), 220, 220, 220, s); }
    else { const cb = (-0.1146 * r - 0.3854 * g + 0.5 * b) / 127.5, cr = (0.5 * r - 0.4542 * g - 0.0458 * b) / 127.5; add(w / 2 + cb * h * 0.48, h / 2 - cr * h * 0.48, 90 + r * 0.65, 90 + g * 0.65, 90 + b * 0.65, 0.35); }
  }
  ctx.putImageData(hits, 0, 0);
  ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = k.well; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgb(255 255 255 / 0.16)'; ctx.lineWidth = 1; ctx.beginPath();
  if (kind === 'vector') { ctx.moveTo(w / 2, 8); ctx.lineTo(w / 2, h - 8); ctx.moveTo(w / 2 - h * 0.45, h / 2); ctx.lineTo(w / 2 + h * 0.45, h / 2); ctx.arc(w / 2, h / 2, h * 0.36, 0, Math.PI * 2); }
  else for (const v of [0, 64, 128, 191, 255]) { const y = Math.round(level(v)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  // Where skin of any tone tends to fall.
  if (kind === 'vector') { ctx.strokeStyle = 'rgb(255 255 255 / 0.4)'; ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.lineTo(w / 2 - Math.cos((57 * Math.PI) / 180) * h * 0.4, h / 2 - Math.sin((57 * Math.PI) / 180) * h * 0.4); ctx.stroke(); }
}
