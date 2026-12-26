/**
 * The room the film happens in, with the interface as the only light in it. World units are CSS px of the studio at 1280 × 720,
 * (0, 0, 0) is the middle of the home screen's two halves, and cameras come from CUT's own film package.
 */
import { keys, makeSequence, makeTrack, type Anim, type Ease, type Pointer, type Rect, type Scene3DClip, type Sequence, type TextAnim, type TextStyle, type TimeMap, type Vec2, type Vec3, type Vec4 } from '@cut/core';
import { measureText } from '@cut/director';
import { holdAll, shoot, type Pose } from '@cut/film/camera.ts';
import { COLOR, LAND, type Table } from './cutting.ts';

export type Plane = Scene3DClip['planes'][number];
export { holdAll, shoot, type Pose };
export const ASPECT = 16 / 9;

/** Blue from the website's side, orange from the footage's, and a soft key from above. */
const LIGHTS: Scene3DClip['lights'] = [{ type: 'ambient', color: '#ffffff', intensity: 0.55 }, { type: 'key', pos: [-900, 1700, 1500], color: '#eef3ff', intensity: 0.7 }, { type: 'rim', pos: [1700, 500, -1300], color: '#ff8a62', intensity: 0.7 }];
export const ROOM = '#0b0b0d';

export class Space {
  readonly t: Table;
  constructor(t: Table) { this.t = t; }

  private nest(name: string, w: number, h: number, duration: number, clips: Record<string, unknown>[], background = 'transparent'): Sequence {
    const W = Math.max(2, Math.round(w)), H = Math.max(2, Math.round(h)), id = this.t.id;
    const s = makeSequence({ id: id('seq'), name, width: W, height: H, duration, role: 'nested', background, tracks: clips.map((c, i) => makeTrack('visual', `V${i + 1}`, [{ id: id('clip'), name, start: 0, duration, locked: false, enabled: true, blend: 'normal', effects: [], transform: { x: W / 2, y: H / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, ...c } as never], { id: id('trk') })) });
    this.t.nested.push(s);
    return s;
  }
  private plane(id: string, source: Plane['source'], size: Vec2, o: Partial<Plane>): Plane { return { id: `${id}_${this.t.id('p')}`, source, size, pos: [0, 0, 0], rot: [0, 0, 0], opacity: 1, radius: 0, device: 'none', castShadow: true, lit: true, ...o }; }

  /**
   * Part of a filmed page as a surface. `mask` is a path in shares of the part, for cutting it along a line; `scale` is world
   * units per CSS px. The picture keeps the density it was filmed at.
   */
  page(captureId: string, area: Rect, duration: number, map: TimeMap, o: Partial<Plane> & { mask?: string; maskAt?: Anim<Vec4>; pointer?: Partial<Pointer>; density?: number; scale?: number; name?: string; matte?: string; /** Moves the picture over the page, for a part whose place changes. The size stays that of `area`. */ view?: Anim<Vec3> } = {}): Plane {
    const { mask, maskAt, pointer, density = 2, scale = 1, name, matte, view, ...rest } = o, W = area[2] * density, H = area[3] * density;
    const s = this.nest(name ?? 'Interface', W, H, duration, [{ kind: 'capture', captureId, timeMap: map, box: [Math.round(W), Math.round(H)], view: view ?? [area[0] + area[2] / 2, area[1] + area[3] / 2, area[2]], pointer: { style: 'none', color: '#ffffff', size: 1, travel: 12, ...pointer }, device: 'none', radius: 0, highlights: [], ...(matte && { matte }), ...(mask && { mask: { type: 'path', path: mask, ...(maskAt && { rect: maskAt }), channel: 'alpha', feather: 0, invert: false } }) }]);
    return this.plane('page', { type: 'sequence', sequenceId: s.id }, [area[2] * scale, area[3] * scale], rest);
  }
  /** A file playing on a surface, cropped if asked. */
  video(assetId: string, from: number, size: Vec2, duration: number, o: Partial<Plane> & { crop?: Anim<Vec4>; mask?: string; maskAt?: Anim<Vec4>; density?: number; name?: string } = {}): Plane {
    const { crop, mask, maskAt, density = 2, name, ...rest } = o;
    if (!crop && !mask) return this.plane('video', { type: 'asset', assetId, sourceIn: from }, size, rest);
    const W = Math.round(size[0] * density), H = Math.round(size[1] * density);
    const s = this.nest(name ?? 'Video', W, H, duration, [{ kind: 'video', assetId, sourceIn: from, speed: 1, box: [W, H], fit: 'cover', ...(crop && { crop }), ...(mask && { mask: { type: 'path', path: mask, ...(maskAt && { rect: maskAt }), channel: 'alpha', feather: 0, invert: false } }) }]);
    return this.plane('video', { type: 'sequence', sequenceId: s.id }, size, rest);
  }
  solid(color: string, size: Vec2, o: Partial<Plane> = {}): Plane { return this.plane('solid', { type: 'solid', color }, size, { castShadow: false, lit: false, ...o }); }

  /** A line of type standing in the room. `at` is the point of the letters named by `anchor`. */
  sign(text: string, duration: number, o: { size: number; at: Vec3; anchor?: Vec2; from?: number; to?: number; style?: Partial<TextStyle>; enter?: TextAnim; leave?: TextAnim; maxWidth?: number; rot?: Vec3 }): { plane: Plane; w: number; h: number; corners: Vec3[] } {
    const px = 2, style: TextStyle = { family: 'Bricolage Grotesque', weight: 800, italic: false, size: o.size * px, lineHeight: 1.04, tracking: -0.02, color: COLOR.ink, align: 'left', uppercase: false, ...o.style, ...(o.style?.size ? { size: o.style.size * px } : {}) };
    const m = measureText(text, style, (o.maxWidth ?? 4000) * px), pad = style.size * 0.25, W = Math.ceil(m.width + pad * 2), H = Math.ceil(m.height + pad * 2), ax = style.align === 'center' ? 0.5 : style.align === 'right' ? 1 : 0, from = o.from ?? 0, to = Math.min(duration, o.to ?? duration);
    const s = this.nest(text, W, H, duration, [{ kind: 'text', start: from, duration: to - from, text, style, maxWidth: m.width + 4, spans: [], role: 'title', transform: { x: ax === 0 ? pad : ax === 1 ? W - pad : W / 2, y: H / 2, scale: 1, rotation: 0, anchor: [ax, 0.5], opacity: 1 }, animIn: o.enter ?? { type: 'mask', frames: 18, by: 'word', stagger: 3, ease: LAND }, ...(to < duration || o.leave ? { animOut: o.leave ?? { type: 'fade', frames: 8, by: 'block', stagger: 0 } } : {}) }]);
    const w = W / px, h = H / px, p = pad / px, a = o.anchor ?? [0, 0.5], x = o.at[0] + w / 2 - p - a[0] * (w - p * 2), y = o.at[1] - h / 2 + p + a[1] * (h - p * 2), lw = w - p * 2, lh = h - p * 2, x0 = o.at[0] - a[0] * lw, y0 = o.at[1] + a[1] * lh;
    return { plane: this.plane('type', { type: 'sequence', sequenceId: s.id }, [w, h], { pos: [x, y, o.at[2]], rot: o.rot ?? [0, 0, 0], castShadow: false, lit: false }), w: lw, h: lh, corners: [[x0, y0, o.at[2]], [x0 + lw, y0, o.at[2]], [x0 + lw, y0 - lh, o.at[2]], [x0, y0 - lh, o.at[2]]] };
  }

  /** The splice standing in the room: two leaning strips of light, `height` tall, their middle at `at`. */
  splice(at: Vec3, height: number, lean: number, o: { width?: number; gap?: number; opacity?: Anim<number>; z?: number } = {}): Plane[] {
    const w = o.width ?? 9, gap = o.gap ?? 9, long = height * Math.hypot(1, lean), roll = (Math.atan(lean) * 180) / Math.PI;
    return ([[COLOR.web, -(gap + w) / 2], [COLOR.film, (gap + w) / 2]] as const).map(([color, dx]) => this.solid(color, [w, long], { pos: [at[0] + dx, at[1], at[2] + (o.z ?? 0)], rot: [0, 0, -roll], opacity: o.opacity ?? 1, castShadow: false }));
  }

  scene(track: string, start: number, duration: number, name: string, planes: Plane[], poses: Pose[], o: Partial<Scene3DClip> & { floorY?: number | null; beat?: string } = {}): Scene3DClip {
    const { floorY = -330, ...rest } = o;
    return this.t.put<Scene3DClip>(track, {
      kind: 'scene3d', start, duration, name, transform: { x: this.t.width / 2, y: this.t.height / 2 }, box: [this.t.width, this.t.height], planes, camera: shoot(poses, duration, ASPECT, { blur: { samples: 12, shutter: 0.5 } }),
      lights: LIGHTS, background: ROOM, ...(floorY === null ? {} : { floor: { y: floorY, reflect: 0.3, fade: 420, color: '#101013' } }), ...rest,
    });
  }
}

/** Where a point on a page of `view` CSS px is in the world, when the page is centred on (0, 0). */
export const onPage = (view: Vec2, x: number, y: number, z = 0, scale = 1): Vec3 => [(x - view[0] / 2) * scale, (view[1] / 2 - y) * scale, z];
export const cornersOf = (c: Vec3, w: number, h: number): Vec3[] => [[c[0] - w / 2, c[1] + h / 2, c[2]], [c[0] + w / 2, c[1] + h / 2, c[2]], [c[0] + w / 2, c[1] - h / 2, c[2]], [c[0] - w / 2, c[1] - h / 2, c[2]]];
/** Keys for a point that travels. */
export const travel = (...list: [number, Vec3, (Ease | 'hold')?][]): Anim<Vec3> => keys(...(list as [number, Vec3, Ease][]));
