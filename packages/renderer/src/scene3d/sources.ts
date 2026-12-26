/** Turns whatever a plane shows into prepared pixels. Pictures that stay the same are prepared once and kept. */
import type { Capture, Project, Rect, Scene3DClip, Sequence } from '@cut/core';
import { asImage, context } from '../cache.ts';
import { lightness, parseColour } from '../colour.ts';
import { captureScale, fetchPicture, fitPicture, wholeFrame, type Picture } from '../media.ts';
import { drawPointer, pointerAt, pointerHits, type Hit } from '../pointer.ts';
import { planeRequest } from '../requests.ts';
import type { Env, Surface } from '../types.ts';
import { warn } from '../types.ts';
import { keep } from './kernel.ts';
import { makeTexture, pack, type Texture } from './pixels.ts';

type Plane = Scene3DClip['planes'][number];
export type Uv = [ox: number, oy: number, sx: number, sy: number];
export interface Content { tex: Texture | null; color: number; uv: Uv; /** Identifies the outline for shadows; null = plain rounded rectangle. */ outline: string | null; /** Drawn on top of the plane, in its units. */ decal?: { tex: Texture; rect: Rect } }

/** Pictures belong to the host that supplied them: two projects may use one name for different things. */
const hosts = new WeakMap<object, number>();
let hostCount = 0;
export const hostId = (env: Env): number => { let n = hosts.get(env.host); if (n === undefined) hosts.set(env.host, (n = ++hostCount)); return n; };

function pixelsOf(env: Env, source: CanvasImageSource, w: number, h: number, opaque: boolean): Texture {
  const own = (source as unknown as Partial<Surface>).getContext;
  // Reading a canvas directly saves a copy; images and video frames have to be drawn first.
  if (typeof own === 'function') { const c = (source as unknown as Surface).getContext('2d'); if (c?.getImageData) return makeTexture(c.getImageData(0, 0, w, h).data, w, h, opaque); }
  const s = env.cache.scratch(w, h), c = context(s);
  c.drawImage(source, 0, 0, w, h);
  const t = makeTexture(c.getImageData(0, 0, w, h).data, w, h, opaque);
  env.cache.release(s);
  return t;
}
export function pictureTexture(env: Env, pic: Picture, local: Map<string, Texture>, key: string): Texture {
  if (pic.stable) return keep(`tex|${hostId(env)}|${pic.stable}`, () => pixelsOf(env, pic.source, pic.width, pic.height, pic.opaque));
  let t = local.get(key);
  if (!t) local.set(key, (t = pixelsOf(env, pic.source, pic.width, pic.height, pic.opaque)));
  return t;
}

const QUIET = new Set(['drop-shadow', 'rounded', 'outline', 'color', 'tint', 'invert']);
/** What a sequence shows right now, as text, when nothing in it is moving at this frame; null while something is. */
export function restState(p: Project, id: string, frame: number, depth = 0): string | null {
  const seq = p.sequences[id] as Sequence | undefined;
  if (!seq || depth > 4) return null;
  const out: unknown[] = [seq.background, seq.width, seq.height];
  const still = (v: unknown, f: number): boolean => {
    if (typeof v !== 'object' || v === null) return true;
    if (Array.isArray(v)) return v.every((x) => still(x, f));
    const o = v as Record<string, unknown>;
    if (typeof o.expr === 'string') return false;
    if (Array.isArray(o.keys)) { const k = o.keys as { f: number }[], on = f >= k[0].f && f < k[k.length - 1].f; out.push(f < k[0].f ? 0 : 1); return !on; }
    return Object.values(o).every((x) => still(x, f));
  };
  for (const t of seq.tracks) {
    if (t.hidden || t.kind === 'audio') continue;
    for (const c of t.clips) {
      if (!c.enabled || frame < c.start || frame >= c.start + c.duration) continue;
      const f = frame - c.start;
      if (c.kind === 'sequence') { const inner = restState(p, c.sequenceId, c.sourceIn + f, depth + 1); if (inner === null) return null; out.push(inner); }
      else if (!['text', 'shape', 'image'].includes(c.kind) && !(c.kind === 'texture' && ['solid', 'gradient', 'paper', 'grid', 'dots'].includes(c.texture))) return null;
      if (!('effects' in c) || c.graph || c.effects.some((e) => e.enabled && !QUIET.has(e.type)) || (c.in && f < c.in.frames) || (c.out && f >= c.duration - c.out.frames - 1)) return null;
      if (c.kind === 'text') {
        const span = (a: typeof c.animIn) => (a && a.type !== 'none' ? a.frames + a.stagger * c.text.length + 2 : 0);
        if (f < span(c.animIn) || f >= c.duration - span(c.animOut)) return null;
      }
      if (!still(c, f)) return null;
      out.push(c);
    }
  }
  return JSON.stringify(out);
}

/** How finely to draw a sequence that is seen at this size. Steps of √2 keep it from being redrawn on every frame of a move; a picture at rest at a whole density gets exactly that, so nothing is resampled. */
const sharpness = (perUnit: number): number => {
  const whole = Math.round(perUnit);
  return whole >= 1 && whole <= 4 && Math.abs(perUnit - whole) < 0.002 ? whole : Math.min(4, Math.max(0.5, 2 ** (Math.ceil(Math.log2(Math.max(0.1, perUnit)) * 2 - 0.02) / 2)));
};

/** `perUnit` is how many output pixels one plane unit covers at its largest. */
export function resolve(env: Env, pl: Plane, f: number, perUnit: number, local: Map<string, Texture>): Content | null {
  const s = pl.source, [w, h] = pl.size;
  if (s.type === 'solid') { const c = parseColour(s.color); return { tex: null, color: pack(...c), uv: [0, 0, 1, 1], outline: null }; }
  if (s.type === 'sequence') {
    const seq = env.p.sequences[s.sequenceId], frame = wholeFrame(env, f);
    if (!seq) { warn(env, 'A nested sequence is missing from the project, so that part is empty.'); return null; }
    const k = Math.min(sharpness(perUnit), 4096 / w, 4096 / h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    const make = (): Texture => {
      const surface = env.cache.scratch(W, H), c = context(surface);
      c.setTransform(W / w, 0, 0, H / h, 0, 0);
      env.nested({ ...env, sub: 0, moving: false }, c, s.sequenceId, frame, w, h);
      const t = makeTexture(c.getImageData(0, 0, W, H).data, W, H, false);
      env.cache.release(surface);
      return t;
    };
    const rest = restState(env.p, s.sequenceId, frame), key = rest ? `seq|${W}|${H}|${rest}` : `seq|${s.sequenceId}|${frame}|${W}`;
    let tex: Texture;
    if (rest) tex = keep(`${hostId(env)}|${key}`, make);
    else { tex = local.get(key) ?? make(); local.set(key, tex); }
    return { tex, color: 0, uv: [0, 0, W / w, H / h], outline: tex.opaque ? null : key };
  }
  const r = planeRequest(env.p, s, wholeFrame(env, f), env.seq.fps);
  if (!r) { warn(env, 'A picture in the 3D scene is no longer in the project, so that part is empty.'); return null; }
  const pic = fetchPicture(env, r);
  if (!pic) return null;
  const key = JSON.stringify(r), tex = pictureTexture(env, pic, local, key), { src } = fitPicture(pic.width, pic.height, w, h, 'cover');
  const uv: Uv = [src[0], src[1], src[2] / w, src[3] / h], out: Content = { tex, color: 0, uv, outline: tex.opaque ? null : `pic|${pic.stable ?? key}` };
  if (s.type === 'capture' && s.pointer && s.pointer.style !== 'none') out.decal = pointerDecal(env, env.p.captures[s.captureId], pic, s, f, uv, w, h, local) ?? undefined;
  return out;
}

/** The finger or cursor as a small see-through picture lying on the page. */
function pointerDecal(env: Env, cap: Capture, pic: Picture, s: Extract<Plane['source'], { type: 'capture' }>, f: number, uv: Uv, w: number, h: number, local: Map<string, Texture>): { tex: Texture; rect: Rect } | null {
  const o = s.pointer!, dpr = captureScale(cap, pic), hits = env.cache.value<Hit[]>(`hits|${cap.id}|${cap.capturedAt}|${JSON.stringify(s.timeMap)}`, () => pointerHits(cap, s.timeMap));
  const view: [number, number] = [(w * uv[2]) / dpr, (h * uv[3]) / dpr], st = pointerAt(hits, f, { travel: o.travel, style: o.style as 'touch' | 'arrow', seed: env.p.seed + hits.length, view });
  if (!st) return null;
  const at = (x: number, y: number): [number, number] => [(x * dpr - uv[0]) / uv[2], (y * dpr - uv[1]) / uv[3]], unit = Math.min(w, h) / 1080, reach = 125 * unit * o.size, [x, y] = at(st.x, st.y);
  const pts = [...(st.opacity > 0.003 ? [[x, y]] : []), ...st.ripples.map((p) => at(p.x, p.y))];
  if (!pts.length) return null;
  const x0 = Math.min(...pts.map((p) => p[0])) - reach, y0 = Math.min(...pts.map((p) => p[1])) - reach, x1 = Math.max(...pts.map((p) => p[0])) + reach, y1 = Math.max(...pts.map((p) => p[1])) + reach;
  const k = Math.min(3, Math.max(2, uv[2]), 1600 / (x1 - x0), 1600 / (y1 - y0)), surface = env.cache.scratch((x1 - x0) * k, (y1 - y0) * k), c = context(surface);
  c.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  const light = (px: number, py: number) => env.cache.value(`tone|${pic.stable}|${Math.round(px / 8)}|${Math.round(py / 8)}`, () => {
    const n = env.cache.create(4, 4), nc = context(n), q = 40 * dpr;
    nc.drawImage(pic.source, Math.max(0, Math.min(pic.width - q, px * dpr - q / 2)), Math.max(0, Math.min(pic.height - q, py * dpr - q / 2)), q, q, 0, 0, 4, 4);
    const d = nc.getImageData(1, 1, 1, 1).data;
    return lightness(`rgb(${d[0]}, ${d[1]}, ${d[2]})`) > 0.5;
  });
  drawPointer(c, env, { ...st, x, y, ripples: st.ripples.map((p) => { const [a, b] = at(p.x, p.y); return { x: a, y: b, age: p.age, onLight: light(p.x, p.y) }; }) }, { style: o.style as 'touch' | 'arrow', color: o.color, size: o.size, unit });
  const tex = makeTexture(c.getImageData(0, 0, surface.width, surface.height).data, surface.width, surface.height, false);
  local.set(`pointer|${local.size}`, tex);
  env.cache.release(surface);
  return { tex, rect: [x0, y0, surface.width / k, surface.height / k] };
}
