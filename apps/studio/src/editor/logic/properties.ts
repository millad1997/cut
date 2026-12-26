/** Names, units and ranges of everything on a clip that can move, in one place for the curve editor and the key list. */
import type { Clip } from '@cut/core';
import { EFFECT_PARAMS, NODE_PARAMS, TEXTURE_PARAMS, type EffectParam } from '@cut/renderer';
import { getPath, type Value } from './keys.ts';

export interface PartInfo { name: string; /** Shown value = stored value × factor. */ factor: number; unit: string; step: number; min?: number; max?: number }
export interface Property { path: string; label: string; parts: PartInfo[]; fallback: Value }

const EFFECT_NAMES: Record<string, string> = { color: 'Colour', lut: 'Film look', chromatic: 'Colour fringes', displace: 'Ripple', input: 'Clip', output: 'Result', solid: 'Plain colour', merge: 'Combine', mask: 'Mask', transform: 'Move and scale' };
export const words = (id: string): string => { const t = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
export const effectName = (t: string): string => EFFECT_NAMES[t] ?? words(t);
export const paramsOf = (type: string): EffectParam[] => (EFFECT_PARAMS as Record<string, EffectParam[]>)[type] ?? (NODE_PARAMS as Record<string, EffectParam[]>)[type] ?? [];

const one = (label: string, unit: string, step: number, factor = 1, min?: number, max?: number): PartInfo[] => [{ name: label, unit, step, factor, min, max }];
const xywh = (unit: string, step: number, factor: number): PartInfo[] => ['X', 'Y', 'Width', 'Height'].map((name) => ({ name, unit, step, factor }));
const FIXED: Property[] = [
  { path: 'transform.x', label: 'Position X', parts: one('Position X', 'px', 1), fallback: 0 },
  { path: 'transform.y', label: 'Position Y', parts: one('Position Y', 'px', 1), fallback: 0 },
  { path: 'transform.scale', label: 'Scale', parts: one('Scale', '%', 0.5, 100, 1, 2000), fallback: 1 },
  { path: 'transform.rotation', label: 'Rotation', parts: one('Rotation', '°', 0.5), fallback: 0 },
  { path: 'transform.opacity', label: 'Opacity', parts: one('Opacity', '%', 1, 100, 0, 100), fallback: 1 },
  { path: 'transform.rotX', label: 'Tilt', parts: one('Tilt', '°', 0.5, 1, -89, 89), fallback: 0 },
  { path: 'transform.rotY', label: 'Turn', parts: one('Turn', '°', 0.5, 1, -89, 89), fallback: 0 },
  { path: 'view', label: 'Camera', parts: [{ name: 'Across', unit: 'px', step: 1, factor: 1 }, { name: 'Down', unit: 'px', step: 1, factor: 1 }, { name: 'Width shown', unit: 'px', step: 1, factor: 1, min: 24 }], fallback: [195, 400, 390] },
  { path: 'crop', label: 'Framing', parts: xywh('%', 0.5, 100), fallback: [0, 0, 1, 1] },
  { path: 'mask.rect', label: 'Mask area', parts: xywh('%', 0.5, 100), fallback: [0, 0, 1, 1] },
  { path: 'mask.feather', label: 'Mask edge', parts: one('Mask edge', 'px', 1, 1, 0), fallback: 0 },
  { path: 'mask.radius', label: 'Mask corners', parts: one('Mask corners', 'px', 1, 1, 0), fallback: 0 },
  { path: 'radius', label: 'Corners', parts: one('Corners', 'px', 1, 1, 0), fallback: 0 },
  { path: 'trim', label: 'Drawn part', parts: [{ name: 'From', unit: '%', step: 1, factor: 100 }, { name: 'To', unit: '%', step: 1, factor: 100 }], fallback: [0, 1] },
  { path: 'gain', label: 'Volume', parts: one('Volume', 'dB', 0.1, 1, -60, 24), fallback: 0 },
  { path: 'pan', label: 'Balance', parts: one('Balance', '', 1, 100, -100, 100), fallback: 0 },
  { path: 'camera.pos', label: 'Camera position', parts: ['X', 'Y', 'Z'].map((name) => ({ name, unit: '', step: 1, factor: 1 })), fallback: [0, 0, 2000] },
  { path: 'camera.target', label: 'Camera target', parts: ['X', 'Y', 'Z'].map((name) => ({ name, unit: '', step: 1, factor: 1 })), fallback: [0, 0, 0] },
  { path: 'camera.fov', label: 'Lens angle', parts: one('Lens angle', '°', 0.5, 1, 5, 120), fallback: 35 },
  { path: 'camera.roll', label: 'Camera roll', parts: one('Camera roll', '°', 0.5), fallback: 0 },
  { path: 'camera.aperture', label: 'Blur strength', parts: one('Blur strength', '', 0.1, 1, 0, 100), fallback: 0 },
  { path: 'camera.focus', label: 'Focus', parts: one('Focus', '', 1, 1, 1), fallback: 2000 },
];
const BY_PATH = new Map(FIXED.map((p) => [p.path, p]));

/** What a path means on this clip. Anything unknown still gets a readable name and plain numbers. */
export function propertyOf(c: Clip, path: string): Property {
  const known = BY_PATH.get(path);
  if (known) return known;
  const m = /^(effects|graph\.nodes)\.(\d+)\.params\.(.+)$/.exec(path);
  if (m) {
    const type = String(getPath(c, `${m[1]}.${m[2]}.type`)), d = paramsOf(type).find((x) => x.key === m[3]);
    if (d) return { path, label: `${effectName(type)}: ${d.label.toLowerCase()}`, parts: one(d.label, '', d.step || 1, 1, d.min, d.max), fallback: Number(d.default) || 0 };
  }
  const t = c.kind === 'texture' && /^params\.(.+)$/.exec(path), d = t ? TEXTURE_PARAMS[c.texture].find((x) => x.key === t[1]) : undefined;
  if (d) return { path, label: d.label, parts: one(d.label, '', d.step, 1, d.min, d.max), fallback: d.default };
  const v = getPath(c, path), keys = (v as { keys?: { v: Value }[] } | undefined)?.keys, first = keys?.[0]?.v ?? 0, name = words(path.split('.').at(-1)!);
  return { path, label: name, parts: Array.isArray(first) ? first.map((_, i) => ({ name: 'XYZW'[i] ?? String(i + 1), unit: '', step: 0.01, factor: 1 })) : one(name, '', 0.01), fallback: first };
}
/** Everything on this clip that could be animated, the usual things first. */
export function movable(c: Clip): Property[] {
  if (c.kind === 'audio' || c.kind === 'synth') return ['gain', 'pan'].map((p) => propertyOf(c, p));
  if (!('transform' in c)) return [];
  const own = c.kind === 'capture' ? ['view', 'radius'] : c.kind === 'video' || c.kind === 'image' ? ['crop'] : c.kind === 'scene3d' ? ['camera.pos', 'camera.target', 'camera.fov', 'camera.roll', 'camera.aperture'] : c.kind === 'shape' ? [...(c.stroke ? ['trim'] : []), ...(c.shape === 'rect' ? ['radius'] : [])] : [];
  const params = (list: { type: string }[], at: string) => list.flatMap((e, i) => paramsOf(e.type).filter((d) => typeof d.default === 'number').map((d) => `${at}.${i}.params.${d.key}`));
  return [...(c.kind === 'adjustment' ? ['transform.opacity'] : ['transform.x', 'transform.y', 'transform.scale', 'transform.rotation', 'transform.opacity', 'transform.rotX', 'transform.rotY']), ...own, ...(c.mask && c.mask.type !== 'clip' ? ['mask.rect', 'mask.feather'] : []), ...(c.graph ? params(c.graph.nodes, 'graph.nodes') : params(c.effects, 'effects'))].map((p) => propertyOf(c, p));
}
