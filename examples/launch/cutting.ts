/**
 * The cutting table for both films: a timeline that keeps its tracks in order, type in the studio's own faces, and the splice,
 * the slanted pair of lines from CUT's home screen, as something that can move across a picture and join two of them.
 */
import {
  Clip, clipEnd, CUE_PRESETS, captionClips, FPS_30, idFactory, keys, makeSequence, makeTrack, Sequence,
  type Anim, type AudioClip, type CaptionClip, type CaptureClip, type Ease, type Effect, type Pointer, type Rect, type SynthClip, type TextAnim, type TextClip, type TextStyle, type TimedWord, type TimeMap, type Track, type Vec2, type Vec3, type Vec4, type VisualClip,
} from '@cut/core';
import { fitText } from '@cut/director';

export const FPS = 30;
export const f = (sec: number): number => Math.round(sec * FPS);

/** The studio's own colours; see apps/studio/src/styles/tokens.css. */
export const COLOR = { web: '#5b9cff', film: '#ff6a45', ground: '#1c1c1c', well: '#111111', ink: '#f2f2f2', soft: '#a3a3a3', on: '#0d0d0d' } as const;
export const GLIDE: Ease = { bezier: [0.6, 0, 0.08, 1] }, LAND: Ease = { bezier: [0.16, 1, 0.3, 1] }, LEAVE: Ease = { bezier: [0.7, 0, 0.84, 0] };

export const display = (size: number, o: Partial<TextStyle> = {}): TextStyle => ({ family: 'Bricolage Grotesque', weight: 800, italic: false, size, lineHeight: 1.02, tracking: -0.02, color: COLOR.ink, align: 'left', uppercase: false, ...o });
export const plain = (size: number, o: Partial<TextStyle> = {}): TextStyle => ({ family: 'Geist', weight: 500, italic: false, size, lineHeight: 1.25, tracking: -0.005, color: COLOR.ink, align: 'left', uppercase: false, ...o });

/**
 * The comparison, in both films. All its parts play by the same amount quieter than in their file, so that the limiter leaves them
 * alone: it would hold back the plucked strings and not the even hum. The clean phrase is taken up half a second in, where its title
 * stands still and it is as loud as the stretch that is heard before it.
 */
export const QUIETER = -3.5, LATER = 16;

type Kind = 'visual' | 'caption' | 'audio';
type Base = { start: number; duration: number; name?: string; evidenceId?: string; beat?: string };
type Place = { x: Anim<number>; y: Anim<number>; scale?: Anim<number>; rotation?: Anim<number>; opacity?: Anim<number>; anchor?: Vec2 };
export interface Look { effects?: Omit<Effect, 'id' | 'enabled'>[]; mask?: VisualClip['mask']; in?: VisualClip['in']; out?: VisualClip['out']; blend?: VisualClip['blend'] }

export class Table {
  readonly id: (prefix: string) => string;
  readonly width: number; readonly height: number; readonly name: string;
  /** Sequences this one plays inside itself. */
  readonly nested: Sequence[] = [];
  readonly markers: Sequence['markers'] = [];
  private readonly lanes: { name: string; kind: Kind; clips: Clip[]; extra: Partial<Track> }[] = [];
  constructor(o: { name: string; scope: string; width: number; height: number; tracks: [string, Kind, Partial<Track>?][] }) {
    this.id = idFactory(o.scope); this.name = o.name; this.width = o.width; this.height = o.height;
    for (const [name, kind, extra = {}] of o.tracks) this.lanes.push({ name, kind, clips: [], extra });
  }

  /** Puts a clip on a track. A second clip at the same time opens another track of that name, right above. */
  put<T extends Clip>(track: string, clip: Record<string, unknown> & Base & { kind: T['kind'] }): T {
    const c = Clip.parse({ id: this.id('clip'), ...clip, name: clip.name ?? '' }) as T;
    if (!Number.isInteger(c.start) || c.duration < 1) throw new Error(`${this.name}: “${c.name}” does not sit on whole frames.`);
    const first = this.lanes.findIndex((l) => l.name === track);
    if (first < 0) throw new Error(`${this.name} has no track “${track}”.`);
    let i = first, n = 1;
    const free = (l: (typeof this.lanes)[number]) => l.clips.every((x) => clipEnd(x) - ('in' in c && c.in ? c.in.frames : 0) <= c.start || x.start >= clipEnd(c));
    while (this.lanes[i] && (this.lanes[i].name === track || this.lanes[i].name === `${track} ${n}`) && !free(this.lanes[i])) { i++; n++; }
    if (!this.lanes[i] || (i > first && this.lanes[i].name !== `${track} ${n}`)) this.lanes.splice(i, 0, { name: `${track} ${n}`, kind: this.lanes[first].kind, clips: [], extra: this.lanes[first].extra });
    this.lanes[i].clips.push(c);
    return c;
  }
  private visual(p: Place, o: Look) { return { transform: { x: p.x, y: p.y, scale: p.scale ?? 1, rotation: p.rotation ?? 0, opacity: p.opacity ?? 1, anchor: p.anchor ?? [0.5, 0.5] }, effects: (o.effects ?? []).map((e) => ({ ...e, id: this.id('fx'), enabled: true })), ...(o.mask && { mask: o.mask }), ...(o.in && { in: o.in }), ...(o.out && { out: o.out }), ...(o.blend && { blend: o.blend }) }; }

  video(track: string, assetId: string, b: Base & { from: number; box: Vec2; at?: Place; crop?: Anim<Vec4>; speed?: number; timeMap?: TimeMap } & Look): VisualClip { return this.put(track, { kind: 'video', ...only(b), assetId, sourceIn: b.from, speed: b.speed ?? 1, timeMap: b.timeMap, box: b.box, crop: b.crop, ...this.visual(b.at ?? this.middle, b) }); }
  capture(track: string, captureId: string, b: Base & { map: TimeMap; box: Vec2; view: Anim<Vec3>; at?: Place; pointer?: Partial<Pointer>; radius?: number; device?: CaptureClip['device']; matte?: string } & Look): CaptureClip {
    return this.put(track, { kind: 'capture', ...only(b), captureId, timeMap: b.map, box: b.box, view: b.view, pointer: { style: 'none', color: '#ffffff', size: 1, travel: 12, ...b.pointer }, radius: b.radius ?? 0, device: b.device ?? 'none', matte: b.matte, ...this.visual(b.at ?? this.middle, b) });
  }
  rect(track: string, b: Base & { box: Vec2; fill: string; at: Place; radius?: number } & Look): VisualClip { return this.put(track, { kind: 'shape', shape: 'rect', ...only(b), box: b.box, fill: b.fill, radius: b.radius ?? 0, ...this.visual(b.at, b) }); }
  nest(track: string, s: Sequence, b: Base & { sourceIn?: number; box?: Vec2; at?: Place } & Look): VisualClip { return this.put(track, { kind: 'sequence', ...only(b), sequenceId: s.id, sourceIn: b.sourceIn ?? 0, box: b.box ?? [s.width, s.height], ...this.visual(b.at ?? this.middle, b) }); }
  get middle(): Place { return { x: this.width / 2, y: this.height / 2 }; }

  /** A line of type that fits its space. */
  type(track: string, text: string, b: Base & { style: TextStyle; at: Place; maxWidth: number; maxLines?: number; min?: number; enter?: TextAnim; leave?: TextAnim; role?: TextClip['role']; spans?: TextClip['spans'] } & Look): TextClip {
    const pad = 2 * (b.style.box?.padX ?? 0), fit = fitText(text, b.style, { maxWidth: b.maxWidth, maxHeight: this.height, maxLines: b.maxLines ?? 3, min: b.min ?? b.style.size * 0.8 });
    if (!fit.ok) throw new Error(`${this.name}: “${text}” does not fit.`);
    return this.put(track, { kind: 'text', ...only(b), name: b.name ?? text, text: fit.text, style: fit.style, maxWidth: b.maxWidth - pad, maxLines: b.maxLines ?? 3, spans: b.spans ?? [], animIn: b.enter, animOut: b.leave, role: b.role ?? 'label', ...this.visual(b.at, b) });
  }

  sound(track: string, assetId: string, b: Base & { from: number; gain?: Anim<number>; bus: AudioClip['bus']; fadeIn?: number; fadeOut?: number; fx?: AudioClip['fx']; pan?: Anim<number>; speed?: number }): AudioClip {
    return this.put(track, { kind: 'audio', ...only(b), assetId, sourceIn: b.from, speed: b.speed ?? 1, gain: b.gain ?? 0, pan: b.pan ?? 0, bus: b.bus, fadeIn: b.fadeIn ?? 1, fadeOut: b.fadeOut ?? 1, fx: b.fx ?? [] });
  }
  /** An effect whose loudest or deciding moment falls on `at`. */
  fx(generator: SynthClip['generator'], at: number, o: { gain?: number; pan?: Anim<number>; params?: SynthClip['params']; length?: number; lead?: number; seed?: number; bus?: string; fadeOut?: number; name?: string } = {}): SynthClip | null {
    const length = o.length ?? LENGTH[generator] ?? 30, start = Math.max(0, at - (o.lead ?? 0));
    return this.put('Effects', { kind: 'synth', generator, start, duration: length, name: o.name ?? generator, gain: o.gain ?? 0, pan: o.pan ?? 0, params: o.params ?? {}, seed: o.seed ?? 1 + start, bus: o.bus ?? 'sfx', fadeOut: o.fadeOut ?? 0 });
  }
  captions(track: string, words: TimedWord[], preset: keyof typeof CUE_PRESETS = 'standard'): CaptionClip[] { return captionClips(words, FPS_30, CUE_PRESETS[preset], this.id).map((c) => this.put(track, c as never)); }
  cue(track: string, text: string, start: number, duration: number, y?: number): CaptionClip { return this.put(track, { kind: 'caption', start, duration, text, words: [], y }); }
  mark(frame: number, label: string, kind: Sequence['markers'][number]['kind'] = 'beat'): void { this.markers.push({ id: this.id('mark'), frame, label, kind }); }

  done(duration: number, o: Partial<Sequence> = {}): Sequence {
    const tracks = this.lanes.filter((l) => l.clips.length).map((l) => {
      const clips = l.clips.filter((c) => c.start < duration).map((c) => (clipEnd(c) > duration ? { ...c, duration: duration - c.start } : c)).sort((a, b) => a.start - b.start);
      return makeTrack(l.kind, l.name, clips, { id: this.id('trk'), ...l.extra });
    });
    return Sequence.parse({ ...makeSequence({ id: this.id('seq'), name: this.name, width: this.width, height: this.height, fps: FPS_30, duration, tracks }), markers: this.markers.sort((a, b) => a.frame - b.frame), ...o });
  }
}
const only = (b: Base) => ({ start: b.start, duration: b.duration, ...(b.name && { name: b.name }), ...(b.evidenceId && { evidenceId: b.evidenceId }), ...(b.beat && { beat: b.beat }) });
const LENGTH: Partial<Record<SynthClip['generator'], number>> = { tap: 6, click: 8, key: 7, tick: 4, pop: 8, whoosh: 18, riser: 48, impact: 60, success: 36, 'sub-drop': 48, shimmer: 48, room: 30 };

// ───────────────────────────── the splice ─────────────────────────────

/** How far the seam on CUT's home screen leans: 92 px over the height of the two halves. */
export const LEAN = (92 / 340);
/** The same lean as a rotation. 90° lays the seam flat, with the website above and the footage below. */
export const TILT = (Math.atan(LEAN) * 180) / Math.PI;

export interface SeamKey { f: number; x: number; y: number; rot?: number; ease?: Ease }
export interface Seam { /** Shows a clip on the website's side of the lines. */ web: VisualClip['mask']; /** …or on the footage's side. */ film: VisualClip['mask'] }
/**
 * Lays the pair of lines over the picture and returns the masks that keep one clip on each side. The masks are shapes on a
 * hidden track that move with the lines, so moving the seam means moving three clips by the same keys.
 */
export function seam(t: Table, b: { start: number; duration: number; line?: number; gap?: number; opacity?: Anim<number> }, path: SeamKey[]): Seam {
  const line = b.line ?? 14, gap = b.gap ?? 14, long = Math.hypot(t.width, t.height) * 2.4, wide = t.width * 5;
  const move = (pick: (k: SeamKey) => number): Anim<number> => (path.length === 1 ? pick(path[0]) : keys(...path.map((k) => [k.f, pick(k), k.ease ?? GLIDE] as [number, number, Ease])));
  const at = (anchor: Vec2): Place => ({ x: move((k) => k.x), y: move((k) => k.y), rotation: move((k) => k.rot ?? TILT), anchor, opacity: b.opacity ?? 1 });
  const matte = t.rect('Matte', { ...only(b), name: 'Website side', box: [wide, long], fill: '#ffffff', at: { ...at([1, 0.5]), opacity: 1 } });
  t.rect('Splice', { ...only(b), name: 'Gap', box: [gap + 2, long], fill: COLOR.ground, at: at([0.5, 0.5]) });
  t.rect('Splice', { ...only(b), name: 'Website edge', box: [line, long], fill: COLOR.web, at: at([1 + gap / 2 / line, 0.5]) });
  t.rect('Splice', { ...only(b), name: 'Footage edge', box: [line, long], fill: COLOR.film, at: at([-gap / 2 / line, 0.5]) });
  const mask = (invert: boolean) => ({ type: 'clip' as const, clipId: matte.id, channel: 'alpha' as const, feather: 0, invert });
  return { web: mask(false), film: mask(true) };
}

/** Plays capture seconds `from`–`to` over `frames` frames. */
export const span = (from: number, to: number, frames: number): TimeMap => [{ f: 0, s: from }, { f: frames, s: to }];
/** The view of a page rectangle that fills a box of this shape: [centre x, centre y, width]. */
export const viewOf = (r: Rect, box: Vec2, room = 0): Vec3 => { const w = Math.max(r[2], (r[3] * box[0]) / box[1]) * (1 + room); return [r[0] + r[2] / 2, r[1] + r[3] / 2, w]; };
