/**
 * The stage: what every shot has to hand. World units are CSS px of the page and (0, 0, 0) is the middle of the panel, so a
 * control's place on the page is also its place in the world. Shots ask for things (the live panel, a line of type, the
 * page's parts, a device) and get surfaces to place; the stage keeps the timelines those surfaces play.
 */
import { FPS_30, fpsNumber, idFactory, makeSequence, makeTrack, type Anim, type Asset, type Clip, type Ease, type Rational, type Rect, type Scene3DClip, type Sequence, type TextAnim, type TextStyle, type TimeMap, type Vec2, type Vec3 } from '@cut/core';
import { measureText } from '@cut/director';
import type { FilmLook } from './looks.ts';
import type { Material } from './material.ts';
import type { Parts } from './parts.ts';

export type Plane = Scene3DClip['planes'][number];
export interface Sign { plane: Plane; w: number; h: number; /** Corners of the letters, for framing. */ corners: Vec3[] }
export interface SignOptions {
  /** Height of the type in world units. */
  size: number;
  /** Where `anchor` (0–1 of the block) goes. */
  at: Vec3 | Anim<Vec3>; anchor?: Vec2; rot?: Vec3;
  /** Frames inside the shot. */
  from?: number; to?: number;
  style?: Partial<TextStyle>; role?: 'display' | 'label'; maxWidth?: number;
  enter?: TextAnim; leave?: TextAnim;
}
const SETTLE: Ease = { bezier: [0.16, 0.9, 0.2, 1] };
const PX = 2; // Type is laid out at two pixels per world unit.

const boxOf = (at: Vec3, a: Vec2, w: number, h: number): Vec3[] => { const x = at[0] - a[0] * w, y = at[1] + a[1] * h; return [[x, y, at[2]], [x + w, y, at[2]], [x + w, y - h, at[2]], [x, y - h, at[2]]]; };

export class Stage {
  readonly m: Material; readonly look: FilmLook; readonly parts: Parts | null;
  readonly width: number; readonly height: number; readonly fps: Rational = FPS_30;
  readonly sequences: Sequence[] = [];
  readonly assets = new Map<string, Asset>();
  readonly id: (prefix: string) => string;
  /** How much of a height is available per width: wide films place type beside things, tall films above them. */
  readonly aspect: number; readonly tall: boolean;
  constructor(o: { material: Material; look: FilmLook; parts: Parts | null; width: number; height: number; scope: string }) {
    this.m = o.material; this.look = o.look; this.parts = o.parts; this.width = o.width; this.height = o.height; this.aspect = o.width / o.height; this.tall = this.aspect < 1.2;
    this.id = idFactory(o.scope);
  }
  frames(sec: number): number { return Math.round(sec * fpsNumber(this.fps)); }
  get panel(): { w: number; h: number } { return { w: this.m.panel[2], h: this.m.panel[3] }; }
  /** Middle of a page rectangle, in the world. */
  spot(r: Rect, z = 0): Vec3 { const p = this.m.panel; return [r[0] + r[2] / 2 - p[0] - p[2] / 2, p[1] + p[3] / 2 - r[1] - r[3] / 2, z]; }
  /** Corners of a page rectangle in the world. */
  corners(r: Rect, z = 0): Vec3[] { const c = this.spot(r, z), x = r[2] / 2, y = r[3] / 2; return [[c[0] - x, c[1] + y, z], [c[0] + x, c[1] + y, z], [c[0] + x, c[1] - y, z], [c[0] - x, c[1] - y, z]]; }
  /** Width of the world to see so that w × h fits, with `room` as the share of the frame left free. */
  see(w: number, h: number, room = 0.12): number { return Math.max(w, h * this.aspect) / (1 - room); }
  /** Lens width for close shots: small things are filmed from nearer, where the same lens would blur more. */
  get lens(): number { return this.look.lens * Math.min(1.15, Math.max(0.4, this.panel.w / 760)); }
  /** Height of the floor: just below the panel, so it stands on air and throws a shadow. */
  get ground(): number { return -this.panel.h / 2 - Math.max(16, this.panel.h * 0.05); }

  private nest(name: string, w: number, h: number, duration: number, clips: Clip[][]): Sequence {
    const s = makeSequence({ id: this.id('seq'), name, width: Math.max(2, Math.round(w)), height: Math.max(2, Math.round(h)), fps: this.fps, duration, role: 'nested', background: 'transparent', tracks: clips.map((c, i) => makeTrack('visual', `V${i + 1}`, c, { id: this.id('trk') })) });
    this.sequences.push(s);
    return s;
  }
  private base(start: number, duration: number, x: number, y: number, anchor: Vec2 = [0.5, 0.5]) { return { id: this.id('clip'), name: '', start, duration, locked: false, enabled: true, transform: { x, y, scale: 1, rotation: 0, anchor, opacity: 1 }, blend: 'normal' as const, effects: [] }; }

  /** The working part of the page, playing. */
  live(duration: number, timeMap: TimeMap, o: { pointer?: boolean; pos?: Anim<Vec3>; rot?: Anim<Vec3>; opacity?: Anim<number>; id?: string; /** Another part of the page than the panel, in CSS px. */ area?: Rect } = {}): Plane {
    const { capture: c, proof } = this.m, r = o.area ?? this.m.panel, k = c.viewport.dpr, W = Math.round(r[2] * k), H = Math.round(r[3] * k), mobile = c.viewport.mobile;
    const s = this.nest('Panel', W, H, duration, [[{
      ...this.base(0, duration, W / 2, H / 2), kind: 'capture', name: c.name, captureId: c.id, timeMap, box: [W, H], view: [r[0] + r[2] / 2, r[1] + r[3] / 2, r[2]],
      pointer: { style: o.pointer === false ? 'none' : mobile ? 'touch' : 'arrow', color: '#ffffff', size: mobile ? 0.9 : 0.74, travel: 15 }, device: 'none', radius: 0, highlights: [], ...(proof ? { evidenceId: proof.id } : {}),
    }]]);
    return { id: o.id ?? 'panel', source: { type: 'sequence', sequenceId: s.id }, size: [r[2], r[3]], pos: o.pos ?? [0, 0, 0], rot: o.rot ?? [0, 0, 0], opacity: o.opacity ?? 1, radius: this.radius, device: 'none', castShadow: true, lit: true };
  }
  /** Corners follow the page's own boards with the margin around them. */
  get radius(): number { return Math.min(this.panel.w, this.panel.h) * 0.048; }

  /** A line of type standing in the scene. */
  sign(text: string, duration: number, o: SignOptions): Sign {
    const base = o.role === 'label' ? this.look.label2 : this.look.display, style: TextStyle = { ...base, ...o.style, size: o.size * PX, lineHeight: o.style?.lineHeight ?? base.lineHeight };
    const wide = (o.maxWidth ?? 4000) * PX, m = measureText(text, style, wide), pad = style.size * 0.22, from = o.from ?? 0, to = Math.min(duration, o.to ?? duration);
    const W = Math.ceil(m.width + pad * 2), H = Math.ceil(m.height + pad * 2), ax = style.align === 'center' ? 0.5 : style.align === 'right' ? 1 : 0;
    const s = this.nest(text, W, H, duration, [[{
      ...this.base(from, Math.max(1, to - from), ax === 0 ? pad : ax === 1 ? W - pad : W / 2, H / 2, [ax, 0.5]), kind: 'text', name: text, text, style, maxWidth: m.width + 4, spans: [], role: 'title',
      animIn: o.enter ?? { type: 'mask', frames: 20, by: 'word', stagger: 3, ease: SETTLE }, ...(to < duration || o.leave ? { animOut: o.leave ?? { type: 'fade', frames: 8, by: 'block', stagger: 0 } } : {}),
    }]]);
    const w = W / PX, h = H / PX, a = o.anchor ?? [0, 0.5], p = pad / PX;
    // The anchor refers to the letters, not to the margin that leaves room for them to move.
    const shift: Vec3 = [w / 2 - p - a[0] * (w - p * 2), -(h / 2 - p - a[1] * (h - p * 2)), 0], move = (v: Vec3): Vec3 => [v[0] + shift[0], v[1] + shift[1], v[2]];
    const pos = Array.isArray(o.at) ? move(o.at) : 'keys' in o.at ? { keys: o.at.keys.map((q) => ({ ...q, v: move(q.v) })) } : move([0, 0, 0]);
    return { plane: { id: this.id('type'), source: { type: 'sequence', sequenceId: s.id }, size: [w, h], pos: pos as Anim<Vec3>, rot: o.rot ?? [0, 0, 0], opacity: 1, radius: 0, device: 'none', castShadow: false, lit: false }, w: w - p * 2, h: h - p * 2, corners: boxOf(Array.isArray(o.at) ? o.at : 'keys' in o.at ? o.at.keys.at(-1)!.v : [0, 0, 0], a, w - p * 2, h - p * 2) };
  }

  /** One of the page's parts, lying where it belongs until `pos` moves it. */
  part(asset: Asset, r: Rect, z: Anim<number>, o: { opacity?: Anim<number>; shift?: Anim<Vec2>; cast?: boolean; radius?: number } = {}): Plane {
    this.assets.set(asset.id, asset);
    const c = this.spot(r), at = (v: number): Vec3 => [c[0], c[1], v];
    const pos: Anim<Vec3> = typeof z === 'number' ? at(z) : 'keys' in z ? { keys: z.keys.map((q) => ({ ...q, v: at(q.v) })) } : at(0);
    return { id: this.id('part'), source: { type: 'asset', assetId: asset.id, sourceIn: 0 }, size: [r[2], r[3]], pos, rot: [0, 0, 0], opacity: o.opacity ?? 1, radius: o.radius ?? 0, device: 'none', castShadow: o.cast ?? true, lit: true };
  }

  /** Two tall panes of soft light on the wall, leaning as they would late in the morning. */
  private window(duration: number): Plane[] {
    if (!this.look.window) return [];
    const color = this.look.window, pane = (x: number): Clip => ({ ...this.base(0, duration, 800, 500), kind: 'shape', shape: 'path', box: [1600, 1000], viewBox: [0, 0, 1600, 1000], path: `M ${x + 190} 90 L ${x + 430} 90 L ${x + 250} 910 L ${x + 10} 910 Z`, fill: color, radius: 0, effects: [{ id: this.id('fx'), type: 'blur', enabled: true, params: { radius: 34 } }] }) as Clip;
    const s = this.nest('Window light', 1600, 1000, duration, [[pane(290)], [pane(620)], [pane(950)]]), k = this.panel.w / 760;
    return [{ id: this.id('window'), source: { type: 'sequence', sequenceId: s.id }, size: [3400 * k, 2125 * k], pos: [260 * k, 420 * k, -1500 * k], rot: [0, 0, 0], opacity: 0.55, radius: 0, device: 'none', castShadow: false, lit: false }];
  }

  scene(start: number, duration: number, name: string, planes: Plane[], camera: Scene3DClip['camera'], o: Partial<Scene3DClip> = {}): Scene3DClip {
    const { look } = this;
    return {
      ...this.base(start, duration, this.width / 2, this.height / 2), kind: 'scene3d', name, ...(this.m.proof ? { evidenceId: this.m.proof.id } : {}), box: [this.width, this.height], planes: [...this.window(duration), ...planes], camera: { motionBlur: { samples: 16, shutter: 0.5 }, ...camera },
      lights: look.lights, floor: { y: this.ground, reflect: look.floor.reflect, fade: look.floor.fade * (this.panel.h / 550), color: look.floor.color }, background: look.background, ...o,
    };
  }
}
