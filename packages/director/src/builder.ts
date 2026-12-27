/**
 * CutBuilder lays out a cut in seconds and returns a valid sequence in frames.
 *
 *   const b = new CutBuilder({ project, recipe, name: 'One date', scope: 'a1' });
 *   b.hook('Six friends. Eight weekends.', { to: 2 });
 *   const shot = b.captureClip('cap_1', { from: 0, to: 4, dur: 3, view: [{ view: wide, at: 0 }, { view: tight, at: 2 }] });
 *   b.payoff({ at: b.timeOf(shot, 3.2)!, text: 'One weekend works', evidenceId: 'ev_4' });
 *   const said = b.narrate(narration, [{ id: 'l1', at: 0.1 }]);       // sound and captions together
 *   b.bed();
 *   const { sequence, warnings } = b.build();
 *
 * Shots follow one another: leave out `at` and a clip starts where the picture track ends. Times given to a clip's own parts
 * (camera stops, highlights) are seconds from that clip's start. Clips land on tracks by role, so nothing is hidden by accident;
 * a second clip that would overlap on graphics or sound gets its own track, and overlapping pictures are an error.
 * Ids come from `scope` and a counter: the same calls always make the same file.
 */
import {
  CUE_PRESETS, Clip, FPS_30, Sequence, clipEnd, framesToSec, idFactory, mapTime, secToFrames, unmapTime,
  type Anim, type Asset, type AudioClip, type Bus, type Capture, type CaptureClip, type CaptionClip, type CueOptions, type Destination, type Ease, type Effect, type ImageClip,
  type Key, type NarrationResult, type Pointer, type Project, type Rational, type Rect, type SequenceClip, type SynthClip, type TextClip, type TextStyle, type TimedWord, type TimeMap,
  type Track, type Transcript, type Transform, type Transition, type Vec3, type Vec4, type VideoClip,
} from '@cut/core';
import { DEFAULT_BUSES } from '@cut/core';
import { bedGrid } from '@cut/audio';
import { captureRect, planCamera, readingSec, viewFor, wholePage, type CameraStop, type ViewKey, type ViewOptions } from './framing.ts';
import { layoutFor, rightLimit, scaleStyle, type Layout, type TextSpot } from './layout.ts';
import { getLook, type CaptionPreset, type HookPlacement, type Hit, type Look, type SoundName } from './looks.ts';
import { breakText, charsPerLine, fitText, measureText } from './measure.ts';
import type { Recipe } from './recipe.ts';
import { groupWords } from './cues.ts';

/** A direction that cannot be laid out as asked. The message says what to change. */
export class BuildError extends Error { constructor(message: string) { super(message); this.name = 'BuildError'; } }

export type Role = 'ground' | 'mount' | 'picture' | 'detail' | 'graphics' | 'hook' | 'captions' | 'voice' | 'source' | 'sfx' | 'room' | 'music';
/** Bottom to top. `single` roles hold one clip at a time; the others open another track when needed. */
const ROLES: Record<Role, { kind: Track['kind']; name: string; single: boolean }> = {
  ground: { kind: 'visual', name: 'Background', single: true }, mount: { kind: 'visual', name: 'Frame', single: true }, picture: { kind: 'visual', name: 'Picture', single: true },
  detail: { kind: 'visual', name: 'Detail', single: false }, graphics: { kind: 'visual', name: 'Graphics', single: false }, hook: { kind: 'visual', name: 'Hook', single: true },
  captions: { kind: 'caption', name: 'Subtitles', single: true },
  voice: { kind: 'audio', name: 'Voice', single: false }, source: { kind: 'audio', name: 'Original sound', single: false }, sfx: { kind: 'audio', name: 'Effects', single: false }, room: { kind: 'audio', name: 'Room', single: true }, music: { kind: 'audio', name: 'Music', single: true },
};
const ROLE_ORDER = Object.keys(ROLES) as Role[];

export interface BuilderOptions {
  project: Pick<Project, 'assets' | 'captures' | 'transcripts' | 'looks' | 'seed'> & Partial<Pick<Project, 'evidence'>>;
  name: string;
  /** Unique within the project, short, letters and digits: it becomes part of every id. */
  scope: string;
  recipe?: Recipe;
  /** Without a recipe: a look id or object and a destination. */
  look?: string | Look; destination?: Destination; hookPlacement?: HookPlacement; size?: { width: number; height: number };
  fps?: Rational; role?: Sequence['role'];
  /** Material not in the project yet. */
  captures?: Capture[]; assets?: Asset[];
}
/** A band of the canvas, in px, that is taken for some frames. */
interface Area { y0: number; y1: number; from: number; to: number }
interface Placed { /** Start in seconds. Defaults to the end of the picture so far. */ at?: number; evidenceId?: string; beat?: string; name?: string }
type Until = { to?: number; dur?: number };
export interface SourceSpan { from: number; to: number; /** Seconds on screen; defaults to real time. */ dur?: number }
export interface PictureOptions extends Placed {
  box?: Rect; role?: 'picture' | 'detail'; radius?: number;
  /** 'cut' and 'accent' use the look's own; null forces a straight cut. Defaults to 'cut'. */
  transition?: Transition | 'cut' | 'accent' | null;
  /** Keep the last frame this much longer. */
  hold?: number;
  effects?: { type: Effect['type']; params: Effect['params'] }[];
}
export interface HighlightSpec { anchorId?: string; rect?: Rect; style?: CaptureClip['highlights'][number]['style']; from?: number; to?: number; label?: string; pad?: number; color?: string }
export interface CaptureShot extends PictureOptions {
  /** Capture seconds. Use `spans` instead to skip or retime parts. */
  from?: number; to?: number; dur?: number; spans?: SourceSpan[];
  /** One fixed camera, stops the camera plans its own moves between, or exact keys. Defaults to the whole page. */
  view?: Vec3 | CameraStop[]; viewKeys?: ViewKey[]; drift?: number;
  pointer?: Partial<Pointer>; device?: CaptureClip['device']; highlights?: HighlightSpec[]; matte?: string;
  /** Tap, key and slider sounds on the captured events. Default true. */
  sounds?: boolean;
}
export interface VideoShot extends PictureOptions {
  /** Source seconds. */
  from: number; to: number; speed?: number;
  fit?: VideoClip['fit'];
  /** Normalised source rectangle, fixed or keyed in seconds from the clip's start. */
  crop?: Vec4 | { t: number; crop: Vec4; ease?: Ease }[]; drift?: number; grade?: boolean;
  /** voice: speech that music should make room for. ambient: natural sound. none: silent. */
  sound?: 'voice' | 'ambient' | 'none'; gain?: number; clean?: boolean;
  /** Sound starts this much before the picture (J-cut) or runs on after it (L-cut), seconds. */
  lead?: number; trail?: number;
}
export interface TextOptions extends Placed, Until {
  role?: TextClip['role']; style?: Partial<TextStyle>; spot?: Partial<TextSpot>;
  /** A word or phrase inside the text to emphasise in the look's own way. */
  emphasis?: string; animIn?: TextClip['animIn']; animOut?: TextClip['animOut']; minSize?: number;
}

export class CutBuilder {
  readonly look: Look; readonly recipe: Recipe | null; readonly layout: Layout; readonly destination: Destination;
  readonly fps: Rational; readonly width: number; readonly height: number; readonly name: string; readonly scope: string;
  /** Deterministic id maker, for anything a studio adds itself. */
  readonly id: (prefix: string) => string;
  /** Assets the cut needs that were not in the project, such as narration. Put them in the plan. */
  readonly assets: Asset[] = [];
  readonly warnings: string[] = [];
  private project: BuilderOptions['project'];
  private extra: { captures: Map<string, Capture>; assets: Map<string, Asset> };
  private lanes = new Map<Role, Clip[][]>();
  private marks: Sequence['markers'] = [];
  private end: number | null = null;
  private sequenceRole: Sequence['role'];
  private seed: number;
  private grid: { bpm: number; beats: number[]; downbeats: number[] } | null = null;
  private bedClip: SynthClip | null = null;
  /** The bed has no end of its own: build() stretches it to the cut. */
  private bedFills = false;
  private bedLevel = false;
  private clear: Area[] = [];
  private paid: { frame: number; text: string; evidenceId?: string } | null = null;

  constructor(o: BuilderOptions) {
    if (!/^[A-Za-z0-9]{1,24}$/.test(o.scope)) throw new BuildError('A builder scope must be 1–24 letters or digits, because it becomes part of every id.');
    this.project = o.project;
    this.recipe = o.recipe ?? null;
    this.look = o.recipe?.look ?? (typeof o.look === 'object' ? o.look : getLook(o.look ?? 'premium-minimal', o.project.looks));
    this.destination = o.recipe?.destination ?? o.destination ?? 'other';
    this.layout = o.recipe && !o.size ? o.recipe.layout : layoutFor(this.look, this.destination, o.size, o.hookPlacement ?? o.recipe?.hookPlacement);
    this.width = this.layout.width; this.height = this.layout.height;
    this.fps = o.fps ?? FPS_30; this.name = o.name; this.scope = o.scope;
    this.id = idFactory(o.scope);
    this.sequenceRole = o.role ?? 'cut';
    this.seed = o.project.seed;
    this.extra = { captures: new Map((o.captures ?? []).map((c) => [c.id, c])), assets: new Map((o.assets ?? []).map((a) => [a.id, a])) };
  }

  /** A second builder for the same cut (an opening, a nested detail) with its own ids. */
  fork(name: string, scope: string, role: Sequence['role'] = 'nested'): CutBuilder {
    const b = new CutBuilder({ project: this.project, name, scope: `${this.scope}${scope}`, recipe: this.recipe ?? undefined, look: this.look, destination: this.destination, size: { width: this.width, height: this.height }, fps: this.fps, role, captures: [...this.extra.captures.values()], assets: [...this.extra.assets.values()] });
    b.grid = this.grid;
    return b;
  }

  // ── time ──
  frame(sec: number): number { return secToFrames(sec, this.fps); }
  sec(frame: number): number { return framesToSec(frame, this.fps); }
  /** End of the picture so far, in seconds: where the next shot goes. */
  get now(): number { return this.sec(this.pictureEnd()); }
  private pictureEnd(): number { return Math.max(0, ...(this.lanes.get('picture') ?? []).flat().map(clipEnd)); }
  /** Seconds in the cut at which a source moment is first seen in this clip, or null if it was cut out. */
  timeOf(clip: CaptureClip | VideoClip | AudioClip, sourceSec: number): number | null {
    const f = clip.kind === 'capture' || clip.timeMap ? playedAt(clip.timeMap!, sourceSec) : ((sourceSec - clip.sourceIn) / clip.speed) * (this.fps.num / this.fps.den);
    return f === null || f < -0.5 || f > clip.duration - 0.5 ? null : this.sec(clip.start + firstFrame(f));
  }

  // ── pictures ──
  capture(id: string): Capture {
    const c = this.extra.captures.get(id) ?? this.project.captures[id];
    if (!c) throw new BuildError(`Capture ${id} is not in this project. Film the site again or pass the capture to the builder.`);
    return c;
  }
  asset(id: string): Asset {
    const a = this.extra.assets.get(id) ?? this.project.assets[id] ?? this.assets.find((x) => x.id === id);
    if (!a) throw new BuildError(`Media ${id} is not in this project. Import it again or pass it to the builder.`);
    return a;
  }

  /**
   * Camera that frames capture rectangles inside this cut's picture area, clear of captions and app buttons. Pass `withHook` for a
   * shot that plays under a headline or a step, so the words do not cover the subject.
   */
  viewFor(captureId: string, target: Rect | Rect[], o: ViewOptions & { box?: Rect; withHook?: boolean } = {}): Vec3 {
    const { viewport } = this.capture(captureId), box = o.box ?? this.layout.picture;
    return viewFor(target, [box[2], box[3]], { page: viewport, stage: o.box ? undefined : this.stage(o.withHook), minWidth: Math.min(viewport.width, 150), ...o });
  }
  /** The clear part of the picture area, relative to that area. */
  stage(withHook = false): Rect { const [px, py] = this.layout.picture, [x, y, w, h] = withHook ? this.layout.stageWithHook : this.layout.stage; return [x - px, y - py, w, h]; }
  /** The rectangle of a tracked element at a moment in the capture, or null while it is absent. */
  anchorRect(captureId: string, anchorId: string, sourceSec: number): Rect | null {
    const a = this.capture(captureId).anchors.find((x) => x.id === anchorId);
    let r: Rect | null = null;
    for (const k of a?.track ?? []) if (k.t <= sourceSec + 1e-6) r = k.rect; else break;
    return r;
  }

  captureClip(captureId: string, o: CaptureShot = {}): CaptureClip {
    const cap = this.capture(captureId);
    const what = o.name ?? o.beat ?? cap.name;
    const spans = o.spans ?? [{ from: o.from ?? 0, to: o.to ?? cap.durationSec, dur: o.dur }];
    const timeMap = this.timeMapFor(spans, o.hold ?? 0, cap.durationSec, `The shot “${what}”`);
    const duration = Math.round(timeMap[timeMap.length - 1].f);
    const box = o.box ?? this.layout.picture;
    const fallback = wholePage(cap.viewport, [box[2], box[3]]);
    const drift = o.drift ?? 0;
    const viewKeys = o.viewKeys ?? (Array.isArray(o.view) && typeof o.view[0] === 'object'
      ? planCamera(o.view as CameraStop[], { move: this.look.motion.camera, ease: this.look.motion.ease, drift, duration: this.sec(duration) })
      : planCamera([{ view: (o.view as Vec3 | undefined) ?? fallback, at: 0, hold: 0 }], { drift, duration: this.sec(duration) }));
    const start = this.startOf(o);
    const clip = this.parse<CaptureClip>({
      id: this.id('clip'), kind: 'capture', name: what, start, duration, captureId, timeMap, box: [box[2], box[3]], transform: this.boxTransform(box),
      view: this.keyed(viewKeys.map((k) => ({ t: k.t, v: k.view, ease: k.ease }))),
      pointer: { style: cap.viewport.mobile ? 'touch' : 'arrow', color: '#ffffff', size: 1, travel: this.look.motion.camera > 0.6 ? 14 : 10, ...o.pointer },
      device: o.device ?? this.look.framing.device, radius: (o.radius ?? (o.box ? 0 : this.look.framing.radius)) * this.layout.k, matte: o.matte ?? this.look.palette.panel,
      highlights: (o.highlights ?? []).map((h) => ({ anchorId: h.anchorId, rect: h.rect, style: h.style ?? (h.rect && h.rect[2] > viewKeys[viewKeys.length - 1].view[2] * 0.72 ? 'box' : 'ring'), color: h.color ?? this.look.palette.accent, from: this.frame(h.from ?? 0), to: h.to === undefined ? duration : this.frame(h.to), pad: h.pad ?? 8, label: h.label })),
      effects: this.effects(o.effects ?? []), evidenceId: o.evidenceId, beat: o.beat,
    });
    this.placePicture(clip, o);
    if (o.sounds !== false) this.eventSounds(clip, cap);
    return clip;
  }

  videoClip(assetId: string, o: VideoShot): { picture: VideoClip; sound: AudioClip | null } {
    const a = this.asset(assetId);
    const what = o.name ?? o.beat ?? a.name, speed = o.speed ?? 1;
    if (!a.video) throw new BuildError(`“${a.name}” has no picture, so it cannot be used as a shot.`);
    const span = this.checkSpan({ from: o.from, to: o.to }, a.video.durationSec, `The shot “${what}”`);
    const box = o.box ?? this.layout.picture, start = this.startOf(o);
    const played = Math.max(1, this.frame((span.to - span.from) / speed)), hold = this.frame(o.hold ?? 0);
    const duration = played + hold;
    const linkId = o.sound !== 'none' && a.audio ? this.id('link') : undefined;
    const crop = this.cropFor(o, a.video, box, duration);
    const grade = o.grade === false ? [] : this.look.framing.grade;
    const picture = this.parse<VideoClip>({
      id: this.id('clip'), kind: 'video', name: what, start, duration, assetId, sourceIn: span.from, speed, box: [box[2], box[3]], fit: o.fit ?? 'cover', crop, linkId,
      timeMap: hold ? [{ f: 0, s: span.from }, { f: played, s: span.to }, { f: duration, s: span.to }] : undefined,
      transform: this.boxTransform(box), effects: this.effects([...grade, ...this.rounding(o), ...(o.effects ?? [])]), evidenceId: o.evidenceId, beat: o.beat,
    });
    this.placePicture(picture, o);
    if (!linkId) return { picture, sound: null };
    const lead = Math.min(this.frame(o.lead ?? 0), start, this.frame(span.from / speed));
    const tail = Math.min(this.frame(o.trail ?? 0) + hold, Math.max(0, this.frame((a.audio!.durationSec - span.to) / speed)));
    const sound = this.parse<AudioClip>({
      id: this.id('clip'), kind: 'audio', name: what, start: start - lead, duration: played + lead + tail, assetId, sourceIn: span.from - this.sec(lead) * speed, speed, linkId,
      gain: o.gain ?? 0, clean: o.clean ?? false, bus: o.sound === 'ambient' ? 'source' : 'voice', fadeIn: 2, fadeOut: tail ? Math.min(12, tail + 2) : 2, evidenceId: o.evidenceId, beat: o.beat,
    });
    this.place(o.sound === 'ambient' ? 'source' : 'voice', sound);
    return { picture, sound };
  }

  /** Original sound on its own, for example over a cutaway. */
  audioClip(assetId: string, o: Placed & { from: number; to: number; speed?: number; gain?: number; clean?: boolean; bus?: 'voice' | 'source'; fadeIn?: number; fadeOut?: number }): AudioClip {
    const a = this.asset(assetId);
    if (!a.audio) throw new BuildError(`“${a.name}” has no sound.`);
    const s = this.checkSpan({ from: o.from, to: o.to }, a.audio.durationSec, `The sound “${o.name ?? a.name}”`), speed = o.speed ?? 1;
    const clip = this.parse<AudioClip>({ id: this.id('clip'), kind: 'audio', name: o.name ?? a.name, start: this.startOf(o), duration: Math.max(1, this.frame((s.to - s.from) / speed)), assetId, sourceIn: s.from, speed, gain: o.gain ?? 0, clean: o.clean ?? false, bus: o.bus ?? 'voice', fadeIn: this.frame(o.fadeIn ?? 0.06), fadeOut: this.frame(o.fadeOut ?? 0.06), evidenceId: o.evidenceId, beat: o.beat });
    this.place(o.bus === 'source' ? 'source' : 'voice', clip);
    return clip;
  }

  imageClip(assetId: string, o: PictureOptions & Until & { fit?: ImageClip['fit']; crop?: Vec4; drift?: number; grade?: boolean }): ImageClip {
    const a = this.asset(assetId), size = a.image ?? a.video;
    const box = o.box ?? this.layout.picture, start = this.startOf(o), duration = this.lengthOf(start, o, this.look.motion.shot.even) + this.frame(o.hold ?? 0);
    const clip = this.parse<ImageClip>({
      id: this.id('clip'), kind: 'image', name: o.name ?? o.beat ?? a.name, start, duration, assetId, box: [box[2], box[3]], fit: o.fit ?? 'cover',
      crop: size ? this.cropFor(o, size, box, duration, o.drift ?? this.look.framing.drift) : o.crop, transform: this.boxTransform(box),
      effects: this.effects([...(o.grade === false ? [] : this.look.framing.grade), ...this.rounding(o), ...(o.effects ?? [])]), evidenceId: o.evidenceId, beat: o.beat,
    });
    this.placePicture(clip, o);
    return clip;
  }

  /** Plays another sequence inside this one. */
  nest(sequenceId: string, o: PictureOptions & Until & { sourceIn?: number }): SequenceClip {
    const box = o.box ?? [0, 0, this.width, this.height], start = this.startOf(o);
    const clip = this.parse<SequenceClip>({ id: this.id('clip'), kind: 'sequence', name: o.name ?? 'Nested sequence', start, duration: this.lengthOf(start, o, 1), sequenceId, sourceIn: this.frame(o.sourceIn ?? 0), box: [box[2], box[3]], transform: this.boxTransform(box), evidenceId: o.evidenceId, beat: o.beat });
    this.placePicture(clip, { transition: null, ...o });
    return clip;
  }

  /** Any other clip kind (shapes, 3D scenes, particles…). Fields are the schema's own, except `at` and `to`/`dur` in seconds. */
  add<T extends Clip>(role: Role, o: Placed & Until & { kind: T['kind'] } & Record<string, unknown>): T {
    const { at: from, to, dur, ...rest } = o;
    const start = this.startOf({ at: from });
    const clip = this.parse<T>({ transform: { x: this.width / 2, y: this.height / 2 }, ...rest, id: this.id('clip'), name: o.name ?? o.kind, start, duration: this.lengthOf(start, { to, dur }, 1) });
    this.place(role, clip);
    return clip;
  }

  // ── words ──
  /**
   * The line that has to stop someone. Sized to fill its space, placed clear of the app's interface, held long enough to read.
   * At the very start it does not animate in: the first frame is also the cover, and what people see before they decide.
   */
  hook(text: string, o: TextOptions = {}): TextClip {
    return this.text(text, { at: 0, role: 'hook', ...o, spot: { ...this.layout.hook, ...o.spot }, minSize: o.minSize ?? 76, style: { ...this.look.type.hook, ...o.style }, animIn: o.animIn ?? (o.at ? this.look.motion.hookIn : undefined), animOut: o.animOut ?? this.look.motion.hookOut }, 'hook');
  }
  label(text: string, o: TextOptions = {}): TextClip {
    return this.text(text, { role: 'label', ...o, spot: { ...this.layout.label, ...o.spot }, style: { ...this.look.type.label, ...o.style }, animIn: o.animIn ?? this.look.motion.labelIn, animOut: o.animOut ?? this.look.motion.labelOut }, 'graphics');
  }
  /** A numbered step: the numeral carries the count, the words say what to do. */
  step(n: number, text: string, o: TextOptions = {}): { number: TextClip; text: TextClip } {
    const spot = this.layout.hook, k = this.layout.k, bleed = this.look.framing.layout === 'bleed';
    const left = Math.round(spot.align === 'center' ? spot.x - spot.maxWidth / 2 : spot.x), y = o.spot?.y ?? (bleed && spot.anchor[1] !== 0 ? this.layout.safe[1] + 44 * k : spot.y);
    const head = this.look.type.hook, numStyle = { ...this.look.type.number, size: Math.min(this.look.type.number.size, 230), align: 'left' as const };
    const pad = numStyle.box, numW = measureText(String(n), scaleStyle(numStyle, k), 1e6).width + (2 * (pad?.padX ?? 0) + (pad || head.box ? 18 : 40)) * k;
    const number = this.text(String(n), { ...o, role: 'label', emphasis: undefined, style: numStyle, spot: { x: left, y, anchor: [0, 0], align: 'left', maxWidth: Math.ceil(numW), maxHeight: 400 * k, maxLines: 1 }, animIn: this.look.motion.labelIn, animOut: this.look.motion.labelOut }, 'graphics');
    const words = this.text(text, {
      ...o, role: 'label', at: this.sec(number.start), to: undefined, dur: this.sec(number.duration), style: { ...head, size: Math.round(head.size * 0.72), align: 'left', ...o.style },
      spot: { x: Math.round(left + numW), y: Math.round(y + ((pad?.padY ?? 0) + (numStyle.size * numStyle.lineHeight) / 2) * k), anchor: [0, 0.5], align: 'left', maxWidth: Math.round(spot.maxWidth - numW), maxHeight: 280 * k, maxLines: 3 }, minSize: 56, animIn: this.look.motion.labelIn, animOut: this.look.motion.labelOut,
    }, 'graphics');
    number.duration = words.duration = Math.max(number.duration, words.duration);
    return { number, text: words };
  }
  /** A short note attached to something in the picture. `near` is in canvas pixels; use `locate` to turn page rectangles into it. */
  callout(text: string, o: TextOptions & { near?: Rect; side?: 'above' | 'below' } = {}): TextClip {
    const k = this.layout.k, style = { ...this.look.type.callout, ...o.style };
    const [sx, sy, sw, sh] = this.layout.stage, near = o.near ?? [sx + sw / 2, sy + sh / 2, 0, 0];
    const m = measureText(text, scaleStyle(style, k), sw * 0.8), padY = (style.box?.padY ?? 0) * k, padX = (style.box?.padX ?? 0) * k;
    const need = m.height + padY * 2 + 22 * k, half = m.width / 2 + padX + 12 * k;
    const above = o.side ? o.side === 'above' : near[1] - need > sy;
    const x = Math.min(sx + sw - half - 24 * k, Math.max(sx + half + 24 * k, near[0] + near[2] / 2));
    const y = above ? near[1] - 22 * k - padY : near[1] + near[3] + 22 * k + padY;
    return this.text(text, { role: 'callout', ...o, style: { ...style, align: 'center' }, spot: { x: Math.round(x), y: Math.round(y), anchor: [0.5, above ? 1 : 0], align: 'center', maxWidth: Math.ceil(m.width + 2 * padX + 4), maxHeight: 400 * k, maxLines: 3, ...o.spot }, animIn: o.animIn ?? this.look.motion.labelIn, animOut: o.animOut ?? this.look.motion.labelOut }, 'graphics');
  }
  /** Where a page rectangle sits on the canvas at a moment of the cut. */
  locate(clip: CaptureClip, rect: Rect, atSec: number): Rect { return captureRect(clip, { rect }, undefined, this.frame(atSec) - clip.start, this.fps.num / this.fps.den)!; }
  /** Asks subtitles to stay off part of the canvas for a while: a face, hands at work, a result. Highlights and evidence with a known place are kept clear already. */
  keepClear(rect: Rect, at: number, to: number): void { this.clear.push({ y0: rect[1], y1: rect[1] + rect[3], from: this.frame(at), to: this.frame(to) }); }

  text(text: string, o: TextOptions, role: Role = 'graphics'): TextClip {
    const words = typeset(text);
    if (!words) throw new BuildError('A text clip needs some words.');
    const k = this.layout.k;
    const base = scaleStyle(o.style && 'family' in o.style && 'size' in o.style ? (o.style as TextStyle) : { ...this.look.type.label, ...o.style }, k);
    const spot: TextSpot = { ...this.layout.hook, ...o.spot };
    const padX = base.box?.padX ?? 0, padY = base.box?.padY ?? 0;
    const fit = fitText(words, { ...base, align: spot.align }, { maxWidth: spot.maxWidth, maxHeight: spot.maxHeight, maxLines: spot.maxLines, min: Math.min(base.size, (o.minSize ?? 34) * k) });
    if (!fit.ok) this.warnings.push(`“${short(words)}” is too long for its space and will be hard to read. Shorten it.`);
    const start = this.startOf(o), animIn = o.animIn, animOut = o.animOut;
    const duration = this.lengthOf(start, o, readingSec(words) + this.sec((animIn?.frames ?? 0) / 2 + (animOut?.frames ?? 0)));
    const at = o.emphasis ? words.indexOf(typeset(o.emphasis)) : -1;
    const clip = this.parse<TextClip>({
      id: this.id('clip'), kind: 'text', name: short(words), start, duration, text: fit.text, style: fit.style, maxWidth: spot.maxWidth - padX * 2, maxLines: spot.maxLines, role: o.role ?? 'label',
      // Panels extend past the letters, so the letters move in to keep the panel inside the margin.
      transform: { x: spot.x + (spot.anchor[0] === 0 ? padX : spot.anchor[0] === 1 ? -padX : 0), y: spot.y + (spot.anchor[1] === 0 ? padY : spot.anchor[1] === 1 ? -padY : 0), anchor: spot.anchor },
      spans: at >= 0 ? [{ from: at, to: at + typeset(o.emphasis!).length, ...this.look.emphasis }] : [], animIn, animOut, evidenceId: o.evidenceId, beat: o.beat,
    });
    this.place(role, clip);
    return clip;
  }

  /** Subtitles from words timed in seconds of this cut. */
  captionsFromWords(words: TimedWord[], o: { preset?: CaptionPreset; cues?: Partial<CueOptions>; style?: Partial<TextStyle>; y?: number; evidenceId?: string; /** Seconds a subtitle never runs across. Defaults to every place where a piece of sound begins. */ cuts?: number[] } = {}): CaptionClip[] {
    const cues = { ...this.cueOptions(o.preset ?? this.recipe?.captionPreset ?? this.look.captions.preset), ...o.cues };
    const groups = groupWords(words.filter((w) => w.text.trim()).map((w) => ({ ...w, text: typeset(w.text) })), cues, o.cuts ?? this.soundCuts());
    return groups.map((g, i) => {
      const start = this.frame(g[0].t0), next = groups[i + 1] ? this.frame(groups[i + 1][0].t0) : Infinity, text = g.map((w) => w.text).join(' ');
      // Fast speech leaves short cues; the silence after them, if any, is used so they can be read.
      const natural = Math.max(this.frame(g[g.length - 1].t1), start + this.frame(cues.minSec), start + this.frame(text.length / 18));
      const end = Math.max(start + 1, next - natural < this.frame(0.25) ? next : natural);
      const clip = this.parse<CaptionClip>({
        id: this.id('cap'), kind: 'caption', name: '', start, duration: end - start, text: this.wrapCaption(text, o.style), speaker: g[0].speaker, style: this.fullCaption(o.style), y: o.y, evidenceId: o.evidenceId,
        words: g.map((w) => { const f0 = this.frame(w.t0) - start; return { text: w.text, f0, f1: Math.max(f0 + 1, this.frame(w.t1) - start) }; }),
      });
      this.place('captions', clip);
      return clip;
    });
  }
  private soundCuts(): number[] { return [...(this.lanes.get('voice') ?? []), ...(this.lanes.get('source') ?? [])].flat().map((c) => this.sec(c.start)); }
  /** Lines nobody speaks, for caption-led cuts. Each stays up for its reading time unless told otherwise. */
  captionLines(lines: { text: string; at: number; to?: number; evidenceId?: string }[], o: { style?: Partial<TextStyle>; y?: number } = {}): CaptionClip[] {
    return lines.map((l, i) => {
      const start = this.frame(l.at), next = lines[i + 1] ? this.frame(lines[i + 1].at) : Infinity;
      const end = Math.min(l.to === undefined ? start + this.frame(readingSec(l.text) + 0.25) : this.frame(l.to), next);
      const clip = this.parse<CaptionClip>({ id: this.id('cap'), kind: 'caption', name: '', start, duration: Math.max(1, end - start), text: this.wrapCaption(typeset(l.text), o.style), style: this.fullCaption(o.style), y: o.y, evidenceId: l.evidenceId });
      this.place('captions', clip);
      return clip;
    });
  }
  /** Transcript words that are heard in a clip, retimed to the cut. */
  wordsIn(clip: VideoClip | AudioClip, t: Transcript | string, o: { skip?: NonNullable<Transcript['words'][number]['flags']> } = {}): TimedWord[] {
    const tr = typeof t === 'string' ? this.project.transcripts[t] : t;
    if (!tr) throw new BuildError('That transcript is not in this project.');
    const from = clip.sourceIn, to = clip.sourceIn + this.sec(clip.duration) * clip.speed;
    return tr.words.filter((w) => (w.t0 + w.t1) / 2 >= from && (w.t0 + w.t1) / 2 < to && !w.flags?.some((f) => o.skip?.includes(f)))
      .map((w) => ({ text: w.text, speaker: w.speaker, t0: Math.max(0, this.sec(clip.start) + (w.t0 - from) / clip.speed), t1: Math.min(this.sec(clipEnd(clip)), this.sec(clip.start) + (w.t1 - from) / clip.speed) }));
  }
  /** A cue's own style is stored whole: the schema fills every field that is missing with a default, not with the track's value. */
  private fullCaption(style?: Partial<TextStyle>): TextStyle | undefined { return style && { ...scaleStyle(this.look.type.caption, this.layout.k), ...style }; }
  /** Left-aligned captions share a margin with the headline, so their lines are broken here where buttons cover the right side. */
  private wrapCaption(text: string, style?: Partial<TextStyle>): string {
    const { maxWidth, wrap } = this.layout.caption;
    const st = scaleStyle({ ...this.look.type.caption, ...style }, this.layout.k);
    // The panel, and the box around the word being said, both stick out past the letters.
    return wrap >= maxWidth ? text : breakText(text, st, wrap - (st.highlight?.mode === 'box' ? 4 : 2) * (st.box?.padX ?? 0) - 4);
  }
  private cueOptions(preset: CaptionPreset): CueOptions {
    const base = CUE_PRESETS[preset], st = scaleStyle(this.look.type.caption, this.layout.k);
    const line = charsPerLine(st, this.layout.caption.wrap - 2 * (st.box?.padX ?? 0));
    if (preset === 'punchy') return { ...base, maxChars: Math.min(22, Math.floor(line * 0.9)) };
    // Two comfortable lines: a phone cannot carry a television subtitle.
    return { ...base, maxChars: Math.min(base.maxChars, Math.floor(line * 1.75)), maxSec: Math.min(base.maxSec, 4.2) };
  }

  // ── sound ──
  /** Places spoken lines and their subtitles. Returns when each line is heard, so pictures can be cut to it. */
  narrate(result: NarrationResult, places: { id: string; at: number }[], o: { captions?: boolean; gain?: number; preset?: CaptionPreset } = {}): { id: string; from: number; to: number; clip: AudioClip }[] {
    this.addAsset(result.asset);
    const words: TimedWord[] = [];
    const out = places.map((p) => {
      const l = result.lines.find((x) => x.id === p.id);
      if (!l) throw new BuildError(`The narration has no line called “${p.id}”.`);
      const start = this.frame(p.at), pre = Math.min(this.frame(0.06), start, Math.floor(l.t0 * (this.fps.num / this.fps.den)));
      const len = this.frame(l.t1 - l.t0) + pre + this.frame(0.14);
      const clip = this.parse<AudioClip>({ id: this.id('clip'), kind: 'audio', name: short(l.text), start: start - pre, duration: Math.max(1, len), assetId: result.asset.id, sourceIn: Math.max(0, l.t0 - this.sec(pre)), gain: o.gain ?? 0, bus: 'voice', fadeIn: 1, fadeOut: 3 });
      this.place('voice', clip);
      for (const w of l.words) words.push({ text: w.text, t0: this.sec(start) + w.t0 - l.t0, t1: this.sec(start) + w.t1 - l.t0 });
      return { id: l.id, from: this.sec(start), to: this.sec(start) + (l.t1 - l.t0), clip };
    });
    if (o.captions !== false) this.captionsFromWords(words.sort((a, b) => a.t0 - b.t0), { preset: o.preset });
    return out;
  }
  addAsset(a: Asset): void { if (!this.project.assets[a.id] && !this.assets.some((x) => x.id === a.id)) this.assets.push(a); }

  /** One of CUT's own sounds. `hit` says which part of it lands on `at`: a riser should end there, a whoosh peaks there. */
  sfx(gen: SoundName, o: { at: number; dur?: number; gain?: number; pan?: number; params?: SynthClip['params']; hit?: 'start' | 'peak' | 'end'; name?: string }): SynthClip {
    const dur = this.frame(o.dur ?? SOUND_SEC[gen] ?? 0.5), hit = o.hit ?? (gen === 'riser' ? 'end' : gen in SWEEP_PEAK ? 'peak' : 'start');
    const start = Math.max(0, this.frame(o.at) - (hit === 'end' ? dur : hit === 'peak' ? Math.round(dur * (SWEEP_PEAK[gen] ?? 0.5)) : 0));
    const clip = this.parse<SynthClip>({ id: this.id('clip'), kind: 'synth', name: o.name ?? gen, start, duration: Math.max(1, dur), generator: gen, params: o.params ?? {}, seed: this.nextSeed(), gain: o.gain ?? 0, pan: o.pan ?? 0, bus: 'sfx' });
    this.place('sfx', clip);
    return clip;
  }
  /** The look's own sound for a moment: 'reveal', 'hook', 'move' or 'tap'. Does nothing if this look stays silent there. */
  accent(kind: 'reveal' | 'hook' | 'move' | 'tap', at: number): SynthClip | null {
    const h: Hit | null = this.look.sound[kind];
    return h ? this.sfx(h.gen, { at, gain: h.gain, params: h.params }) : null;
  }
  /** Chooses the bed now, so that shots can be cut to its beat with `snap` before the length is known. */
  useBeat(style: string | null = this.recipe ? this.recipe.bed : this.look.sound.beds[0] ?? null, params: SynthClip['params'] = {}): { bpm: number } | null {
    if (!style) return null;
    const grid = this.grid = bedGrid({ style, ...this.tempo(), ...params }, 600);
    return { bpm: grid.bpm };
  }
  private tempo(): { bpm?: number } { return this.look.sound.bpm ? { bpm: this.look.sound.bpm } : {}; }
  /** Nearest beat or bar line. Returns the time unchanged when there is no bed. */
  snap(sec: number, to: 'beat' | 'bar' = 'beat'): number {
    const points = to === 'bar' ? this.grid?.downbeats : this.grid?.beats;
    if (!points?.length) return this.sec(this.frame(sec));
    return this.sec(this.frame(points.reduce((a, b) => (Math.abs(b - sec) < Math.abs(a - sec) ? b : a))));
  }
  /** First bar line at or after a time. */
  nextBar(sec: number): number { const d = this.grid?.downbeats.find((x) => x >= sec - 0.02); return d === undefined ? sec : this.sec(this.frame(d)); }
  /** Music made by CUT, for the whole cut unless told otherwise. */
  bed(o: { style?: string | null; gain?: Anim<number>; /** The gain already makes room for voices, so the music does not dip a second time. */ level?: boolean; at?: number; to?: number; params?: SynthClip['params'] } = {}): SynthClip | null {
    const style = o.style === undefined ? (this.recipe ? this.recipe.bed : this.look.sound.beds[0] ?? null) : o.style;
    if (!style) return null;
    this.useBeat(style, o.params);
    const start = this.frame(o.at ?? 0), end = o.to === undefined ? start + 1 : this.frame(o.to);
    const clip = this.bedClip = this.parse<SynthClip>({ id: this.id('clip'), kind: 'synth', name: `Bed: ${style}`, start, duration: Math.max(1, end - start), generator: 'bed', params: { style, ...this.tempo(), ...o.params }, seed: this.nextSeed(), gain: o.gain ?? this.look.sound.bedGain, bus: 'music' });
    this.bedFills = o.to === undefined;
    this.bedLevel = !!o.level;
    this.place('music', clip);
    return clip;
  }
  /** A very quiet room so cuts between sources do not drop to digital silence. */
  room(gain = this.look.sound.room): SynthClip | null {
    if (gain === null) return null;
    const clip = this.parse<SynthClip>({ id: this.id('clip'), kind: 'synth', name: 'Room tone', start: 0, duration: 1, generator: 'room', seed: this.nextSeed(), gain, bus: 'source' });
    this.place('room', clip);
    return clip;
  }

  // ── structure ──
  mark(kind: Sequence['markers'][number]['kind'], label: string, at: number, data?: Record<string, unknown>): void { this.marks.push({ id: this.id('mark'), frame: this.frame(at), label, kind, ...(data && { data }) }); }
  beat(label: string, at = this.now, evidenceId?: string): void { this.mark('beat', label, at, evidenceId ? { evidenceId } : undefined); }
  /** Records the frame where the hook's promise is kept. */
  payoff(o: { at: number; text: string; evidenceId?: string }): void {
    this.paid = { frame: this.frame(o.at), text: o.text, evidenceId: o.evidenceId };
    this.mark('payoff', o.text, o.at, o.evidenceId ? { evidenceId: o.evidenceId } : undefined);
  }
  get promise(): { text: string; paidAtFrame: number; evidenceId?: string } | undefined { return this.paid ? { text: this.paid.text, paidAtFrame: this.paid.frame, ...(this.paid.evidenceId && { evidenceId: this.paid.evidenceId }) } : undefined; }
  /** Fixes the length. Without it a cut ends with its last picture. */
  endAt(sec: number): void { this.end = this.frame(sec); }
  /**
   * Holds the last picture so the music lands: a loop ends exactly on a bar line, any other ending just after the final
   * downbeat has rung out. Does nothing when that would stretch the picture by more than `maxStretch`. Returns the end in seconds.
   */
  endOnBar(maxStretch = 1.2): number {
    const now = this.now, ring = this.recipe?.ending === 'loop' ? 0 : 1.2, end = this.nextBar(now - ring) + ring;
    if (this.grid && end > now && end - now <= maxStretch) this.holdLast(this.frame(end) - this.frame(now));
    this.end = this.pictureEnd();
    return this.sec(this.end);
  }
  /** Keeps the last picture on screen for longer. */
  holdLast(frames: number): void {
    const last = (this.lanes.get('picture') ?? []).flat().sort((a, b) => clipEnd(b) - clipEnd(a))[0];
    if (last && frames > 0) this.extend(last, frames, true);
  }

  /** Reserves the start for interchangeable openings. Lay out the body after this; see `assembleOpenings`. */
  openingUntil(sec: number): SequenceClip {
    if (this.opening) throw new BuildError('This cut already has a place for its opening.');
    const clip = this.nest('opening', { at: 0, to: sec, name: 'Opening', transition: null });
    this.mark('handoff', 'Body starts', sec);
    return (this.opening = clip);
  }
  opening: SequenceClip | null = null;
  hasMusic(): boolean { return !!this.lanes.get('music')?.some((l) => l.length); }
  /** Spoken clips that would be cut off if this sequence ended at `sec`. */
  speechPast(sec: number): AudioClip[] { return (this.lanes.get('voice') ?? []).flat().filter((c): c is AudioClip => c.kind === 'audio' && clipEnd(c) > this.frame(sec) + this.frame(0.2)); }

  build(): { sequence: Sequence; warnings: string[] } {
    const duration = this.end ?? this.pictureEnd();
    if (duration < 1) throw new BuildError(`“${this.name}” has no pictures yet.`);
    this.fillGround(duration);
    if (this.bedClip && this.bedFills) {
      this.bedClip.duration = Math.max(1, duration - this.bedClip.start);
      const end = this.sec(this.bedClip.duration), seamless = this.recipe?.ending === 'loop' && this.grid?.downbeats.some((d) => d > 0 && Math.abs(d - end) < 0.019);
      // A bed either loops on a whole number of bars or resolves by itself; the short fade only catches the last of the ring.
      if (seamless) this.bedClip.params.loop = 1; else this.bedClip.fadeOut = Math.min(this.frame(0.4), this.bedClip.duration - 1);
    }
    for (const r of this.lanes.get('room')?.flat() ?? []) r.duration = duration;
    this.settleCaptions();
    const tracks: Track[] = [];
    for (const role of ROLE_ORDER) (this.lanes.get(role) ?? []).forEach((clips, i) => {
      const kept = this.trimTo(clips, duration);
      if (!kept.length) return;
      const d = ROLES[role];
      tracks.push({
        id: this.id('trk'), kind: d.kind, name: i ? `${d.name} ${i + 1}` : d.name, locked: false, hidden: false, muted: false, solo: false, height: d.kind === 'visual' ? 64 : 44, burnIn: true, clips: kept,
        ...(role === 'captions' && { lang: 'en', captionStyle: scaleStyle(this.look.type.caption, this.layout.k), captionY: this.layout.caption.y, captionMaxWidth: this.layout.caption.maxWidth }),
      });
    });
    const parsed = Sequence.safeParse({
      id: this.id('seq'), name: this.name, width: this.width, height: this.height, fps: this.fps, duration, background: this.look.palette.ground, tracks, buses: this.buses(),
      master: { lufs: -14, truePeak: -1, normalize: true }, markers: this.marks.filter((m) => m.frame <= duration).sort((a, b) => a.frame - b.frame), role: this.sequenceRole,
    });
    if (!parsed.success) { const i = parsed.error.issues[0]; throw new BuildError(`“${this.name}” could not be assembled: ${i.path.join('.')} ${i.message}`); }
    return { sequence: parsed.data, warnings: [...this.warnings, ...this.gaps(parsed.data)] };
  }

  // ── inside ──
  private parse<T extends Clip>(raw: Record<string, unknown>): T {
    const r = Clip.safeParse(JSON.parse(JSON.stringify(raw)));
    if (!r.success) { const i = r.error.issues[0]; throw new BuildError(`“${String(raw.name ?? raw.kind)}” is not a valid clip: ${i.path.join('.')} ${i.message}`); }
    return r.data as T;
  }
  private nextSeed(): number { this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0; return this.seed % 1_000_000; }
  private startOf(o: { at?: number }): number {
    const f = o.at === undefined ? this.pictureEnd() : this.frame(o.at);
    if (!(f >= 0)) throw new BuildError(`A clip cannot start at ${o.at} s.`);
    return f;
  }
  private lengthOf(start: number, o: Until, fallback: number): number {
    const n = o.to !== undefined ? this.frame(o.to) - start : this.frame(o.dur ?? fallback);
    if (n < 1) throw new BuildError(`A clip at ${this.sec(start).toFixed(2)} s would have no length (it ends at ${o.to ?? this.sec(start + n)} s).`);
    return n;
  }
  private keyed<T>(k: { t: number; v: T; ease?: Ease }[]): Anim<T> {
    const out: Key<T>[] = [];
    for (const x of k) { const f = this.frame(x.t), last = out[out.length - 1]; if (last && f <= last.f) out.pop(); out.push(x.ease ? { f: last && f < last.f ? last.f : f, v: x.v, ease: x.ease } : { f: last && f < last.f ? last.f : f, v: x.v }); }
    return out.length === 1 ? out[0].v : { keys: out };
  }
  private boxTransform([x, y, w, h]: Rect): Partial<Transform> { return { x: x + w / 2, y: y + h / 2, anchor: [0.5, 0.5], rotation: this.look.framing.rotate && this.isMain([x, y, w, h]) ? this.look.framing.rotate : 0 }; }
  private isMain(b: Rect): boolean { return b.every((v, i) => v === this.layout.picture[i]); }
  private effects(list: { type: Effect['type']; params: Effect['params'] }[]): Effect[] { return list.map((e) => ({ id: this.id('fx'), type: e.type, enabled: true, params: { ...e.params } })); }
  private rounding(o: PictureOptions): { type: Effect['type']; params: Effect['params'] }[] {
    const r = (o.radius ?? (o.box ? 0 : this.look.framing.radius)) * this.layout.k;
    return r > 0 ? [{ type: 'rounded', params: { radius: r } }] : [];
  }
  private checkSpan(s: SourceSpan, durationSec: number, what: string): SourceSpan {
    if (!(s.to > s.from)) throw new BuildError(`${what} ends (${s.to} s) before it starts (${s.from} s).`);
    if (s.from < -0.05 || s.to > durationSec + 0.1) throw new BuildError(`${what} uses ${s.from.toFixed(2)}–${s.to.toFixed(2)} s, but the source is only ${durationSec.toFixed(2)} s long.`);
    return { ...s, from: Math.max(0, s.from), to: Math.min(durationSec, s.to) };
  }
  private timeMapFor(spans: SourceSpan[], hold: number, durationSec: number, what: string): TimeMap {
    if (!spans.length) throw new BuildError(`${what} has no source range.`);
    const map: TimeMap = [];
    let f = 0;
    for (const raw of spans) {
      // A span of no length is a freeze and needs an explicit time on screen.
      const freeze = raw.from === raw.to && raw.dur !== undefined;
      const s = freeze ? raw : this.checkSpan(raw, durationSec, what);
      const n = Math.max(1, this.frame(s.dur ?? s.to - s.from));
      const last = map[map.length - 1];
      if (!last || Math.abs(last.s - s.from) > 1e-6) map.push({ f, s: s.from });
      map.push({ f: f + n, s: s.to });
      f += n;
    }
    if (hold > 0) map.push({ f: f + Math.max(1, this.frame(hold)), s: map[map.length - 1].s });
    return map;
  }
  private cropFor(o: { crop?: VideoShot['crop']; fit?: 'cover' | 'contain'; drift?: number }, size: { width: number; height: number }, box: Rect, duration: number, drift = o.drift ?? 0): Anim<Vec4> | undefined {
    if (Array.isArray(o.crop) && typeof o.crop[0] === 'object') return this.keyed((o.crop as { t: number; crop: Vec4; ease?: Ease }[]).map((k) => ({ t: k.t, v: k.crop, ease: k.ease })));
    const fixed = o.crop as Vec4 | undefined;
    if (!drift || o.fit === 'contain') return fixed;
    const base = fixed ?? coverCrop(size, [box[2], box[3]]);
    const [x, y, w, h] = base, d = drift / 2;
    return { keys: [{ f: 0, v: base, ease: 'linear' }, { f: duration, v: [x + w * d, y + h * d, w * (1 - drift), h * (1 - drift)] }] };
  }

  private placePicture(clip: VideoClip | ImageClip | CaptureClip | SequenceClip, o: PictureOptions): void {
    const role = o.role ?? 'picture';
    const t = o.transition === undefined || o.transition === 'cut' ? (role === 'picture' && this.takesCut(clip) ? this.look.motion.cut : null) : o.transition === 'accent' ? this.look.motion.accent : o.transition;
    if (role === 'picture' && t) {
      const prev = (this.lanes.get('picture') ?? []).flat().find((c) => clipEnd(c) === clip.start);
      // An opening ends exactly on the handoff, so the body always starts with a straight cut.
      if (prev && prev.kind !== 'sequence' && this.staysInside(t, prev, clip)) {
        const frames = Math.min(t.frames, Math.floor(clip.duration / 2), Math.floor(prev.duration / 2));
        if (frames > 0) { clip.in = { ...t, frames }; this.extend(prev, frames, false); }
      }
    }
    this.place(role, clip);
  }
  /** A zoom or a whip moves more than the picture: around a framed one it would spill over the words. Between frames of different size only a dissolve leaves nothing standing behind the next picture. Every other join is a straight cut. */
  private staysInside(t: Transition, prev: Clip, clip: Clip): boolean {
    if (!('box' in prev) || !('box' in clip) || !prev.box || !clip.box) return true;
    const same = prev.box[0] === clip.box[0] && prev.box[1] === clip.box[1] && prev.transform.y === clip.transform.y && prev.transform.x === clip.transform.x, fills = clip.box[0] >= this.width && clip.box[1] >= this.height;
    return same ? fills || (t.type !== 'zoom' && t.type !== 'whip') : t.type === 'dissolve';
  }
  /** A look that blends only some joins spreads them evenly instead of blending the first few. */
  private takesCut(clip: Clip): boolean {
    const share = this.look.motion.cutShare ?? 1;
    if (share >= 1 || !(this.lanes.get('picture') ?? []).flat().some((c) => clipEnd(c) === clip.start)) return true;
    this.joins++;
    return Math.floor(this.joins * share + 0.5) > Math.floor((this.joins - 1) * share + 0.5);
  }
  private joins = 0;
  /** Lengthens a clip: with more of its source when there is some, otherwise by holding its last frame. */
  private extend(c: Clip, frames: number, freeze: boolean): void {
    const old = c.duration;
    c.duration += frames;
    if (c.kind === 'capture') { const last = c.timeMap[c.timeMap.length - 1]; if (last.f < old + frames) c.timeMap.push({ f: old + frames, s: last.s }); for (const h of c.highlights) if (h.to === old) h.to = c.duration; return; }
    if (c.kind !== 'video') return;
    const end = c.sourceIn + this.sec(old) * c.speed;
    if (c.timeMap) { c.timeMap.push({ f: old + frames, s: c.timeMap[c.timeMap.length - 1].s }); return; }
    const spare = (this.asset(c.assetId).video?.durationSec ?? end) - end;
    if (freeze || spare < this.sec(frames) * c.speed) c.timeMap = [{ f: 0, s: c.sourceIn }, { f: old, s: end }, { f: old + frames, s: end }];
  }
  private place(role: Role, clip: Clip): void {
    const lanes = this.lanes.get(role) ?? [[]];
    this.lanes.set(role, lanes);
    const clash = (lane: Clip[]) => lane.find((c) => c.start < clipEnd(clip) && clipEnd(c) > clip.start && !this.inTransition(c, clip));
    let lane = lanes.find((l) => !clash(l));
    if (!lane) {
      if (ROLES[role].single) {
        const c = clash(lanes[0])!;
        throw new BuildError(`“${clip.name || clip.kind}” (${this.span(clip)}) overlaps “${c.name || c.kind}” (${this.span(c)}) on the ${ROLES[role].name.toLowerCase()} track.`);
      }
      lane = []; lanes.push(lane);
    }
    lane.push(clip);
    lane.sort((a, b) => a.start - b.start);
  }
  private inTransition(a: Clip, b: Clip): boolean {
    const [first, second] = a.start <= b.start ? [a, b] : [b, a];
    return 'in' in second && !!second.in && clipEnd(first) - second.start <= second.in.frames;
  }
  private span(c: Clip): string { return `${this.sec(c.start).toFixed(2)}–${this.sec(clipEnd(c)).toFixed(2)} s`; }

  private eventSounds(clip: CaptureClip, cap: Capture): void {
    const { tap, key } = this.look.sound;
    let lastFrame = -99;
    for (const e of cap.events) {
      const h = e.type === 'tap' || e.type === 'select' ? tap : e.type === 'key' || e.type === 'type' ? key : e.type === 'slide' ? { gen: 'tick' as const, gain: key.gain } : null;
      if (!h) continue;
      const f = playedAt(clip.timeMap, e.t);
      if (f === null || f >= clip.duration) continue;
      const frame = clip.start + firstFrame(f);
      if (frame - lastFrame < 2) continue;
      lastFrame = frame;
      const [px] = e.point ?? [cap.viewport.width / 2];
      this.sfx(h.gen, { at: this.sec(frame), gain: h.gain, params: h.params, pan: Math.round((px / cap.viewport.width - 0.5) * 40) / 100, name: e.label ? `${h.gen}: ${short(e.label)}` : h.gen });
    }
  }

  private fillGround(duration: number): void {
    const f = this.look.framing, p = this.look.palette, full: Rect = [0, 0, this.width, this.height];
    if (f.layout === 'bleed' || this.lanes.has('ground')) return;
    const base = { start: 0, duration, box: [this.width, this.height], transform: this.boxTransform(full) };
    const t = f.texture;
    this.place('ground', this.parse({ ...base, id: this.id('clip'), kind: 'texture', name: 'Background', texture: t?.texture ?? 'solid', colors: t?.colors ?? [p.ground], params: t?.params ?? {}, seed: this.nextSeed(), blend: t?.blend ?? 'normal' }));
    const b = this.layout.picture, uses = (this.lanes.get('picture') ?? []).flat().filter((c) => 'box' in c && c.box[0] === b[2] && c.box[1] === b[3] && c.kind !== 'sequence');
    if (!uses.length || (!f.shadow && !f.border)) return;
    const k = this.layout.k, w = (f.border?.width ?? 0) * k;
    // Only behind pictures that fill it: a smaller shot in between would show the frame as an empty block.
    const runs: [number, number][] = [];
    for (const c of [...uses].sort((x, y) => x.start - y.start)) { const last = runs.at(-1), end = Math.min(clipEnd(c), duration); if (last && c.start <= last[1] + 1) last[1] = Math.max(last[1], end); else if (end > c.start) runs.push([c.start, end]); }
    for (const [from, to] of runs) this.place('mount', this.parse({
      id: this.id('clip'), kind: 'shape', name: 'Frame', shape: 'rect', start: from, duration: to - from, box: [b[2] + w * 2, b[3] + w * 2], transform: this.boxTransform(b), radius: f.radius * k + w * 0.3,
      fill: f.border?.color ?? p.panel, effects: f.shadow ? this.effects([{ type: 'drop-shadow', params: { color: f.shadow.color, opacity: f.shadow.opacity, blur: f.shadow.blur * k, y: f.shadow.y * k, x: 0 } }]) : [],
    }));
  }

  /**
   * Moves subtitles that would cover a headline, a label, or the thing the picture is pointing at. Each cue takes the first free
   * place: where the last one was if the sentence goes on, the look's usual place, its second place, then just above or below.
   */
  private settleCaptions(): void {
    const { y, alt } = this.layout.caption, { panel, panelInk } = this.look.palette, k = this.layout.k, [, safeY, , safeH] = this.layout.safe;
    const st = scaleStyle(this.look.type.caption, k), gap = 14 * k;
    const busy = [...this.clear, ...this.textAreas(), ...this.subjectAreas()];
    let last: CaptionClip | null = null, lastY = y;
    for (const c of (this.lanes.get('captions') ?? []).flat()) {
      if (c.kind !== 'caption' || c.y !== undefined) continue;
      const style = { ...st, ...c.style }, half = (measureText(c.text, style, this.layout.caption.maxWidth).lines * style.size * style.lineHeight) / 2 + (style.box?.padY ?? 10 * k);
      const near = busy.filter((b) => b.from < clipEnd(c) && b.to > c.start);
      const cost = (v: number) => near.reduce((n, b) => n + Math.max(0, Math.min(b.y1, v + half) - Math.max(b.y0, v - half)), 0);
      const goesOn = last !== null && c.start - clipEnd(last) < this.frame(0.4) && !/[.!?…]["”’)]?$/.test(last.text);
      const places = [...(goesOn ? [lastY] : []), y, alt, ...near.flatMap((b) => [b.y1 + half + gap, b.y0 - half - gap])].filter((v) => v === y || (v - half >= safeY && v + half <= safeY + safeH));
      const best = places.reduce((a, b) => (cost(b) < cost(a) - 2 ? b : a));
      last = c; lastY = best;
      if (Math.abs(best - y) < 1) continue;
      c.y = Math.round(best);
      // Type that was set for the plain ground needs a panel once it sits on the picture.
      if (!style.box && !style.stroke) c.style = { ...style, color: panelInk, box: { color: panel, padX: 24 * k, padY: 10 * k, radius: this.look.framing.radius ? 16 * k : 0, mode: 'line' } };
      const margin = Math.max(48 * k, this.layout.safe[0]), right = rightLimit(this.destination, this.width, this.height, best - half, best + half, margin), now = { ...st, ...c.style, align: 'center' as const };
      if (st.align !== 'center') c.style = { ...style, ...c.style, align: 'center' };
      c.text = breakText(c.text.replace(/\s+/g, ' '), now, 2 * Math.min(right - this.width / 2, this.width / 2 - margin) - 2 * (now.box?.padX ?? 0));
    }
  }
  /** Subtitles and lines laid out so far, for a studio that places them itself. */
  get captions(): CaptionClip[] { return (this.lanes.get('captions') ?? []).flat().filter((c): c is CaptionClip => c.kind === 'caption'); }
  /** Where headlines, labels and steps are, in canvas pixels and seconds, for a studio that places its own subtitles. */
  get written(): { y0: number; y1: number; from: number; to: number }[] { return this.textAreas().map((a) => ({ ...a, from: this.sec(a.from), to: this.sec(a.to) })); }
  private textAreas(): Area[] {
    return [...(this.lanes.get('hook') ?? []), ...(this.lanes.get('graphics') ?? [])].flat().filter((c): c is TextClip => c.kind === 'text').map((c) => {
      const h = measureText(c.text, c.style, c.maxWidth, c.maxLines).height, pad = c.style.box?.padY ?? 0, top = (c.transform.y as number) - h * c.transform.anchor[1];
      return { y0: top - pad, y1: top + h + pad, from: c.start, to: clipEnd(c) };
    });
  }
  /** What captured shots point at: highlights, and evidence whose place on the page is known. */
  private subjectAreas(): Area[] {
    const fps = this.fps.num / this.fps.den, out: Area[] = [];
    for (const c of [...(this.lanes.get('picture') ?? []), ...(this.lanes.get('detail') ?? [])].flat()) {
      if (c.kind !== 'capture') continue;
      const cap = this.capture(c.captureId), ev = c.evidenceId ? this.project.evidence?.[c.evidenceId]?.source : undefined, seen = ev?.t0 === undefined ? null : playedAt(c.timeMap, ev.t0);
      const targets = [...c.highlights.map((h) => ({ h, from: h.from, to: h.to })), ...(ev?.rect && ev.captureId === c.captureId ? [{ h: { rect: ev.rect }, from: seen ?? 0, to: c.duration }] : [])];
      // The camera may be moving, so each target is followed in short steps.
      for (const { h, from, to } of targets) for (let f = Math.max(0, from); f < Math.min(to, c.duration); f += 6) {
        const r = captureRect(c, h, cap, f, fps);
        if (r) out.push({ y0: r[1], y1: r[1] + r[3], from: c.start + f, to: c.start + Math.min(f + 6, to, c.duration) });
      }
    }
    return out;
  }
  private trimTo(clips: Clip[], duration: number): Clip[] {
    return clips.filter((c) => c.start < duration).map((c) => {
      if (clipEnd(c) <= duration) return c;
      const d = duration - c.start;
      return c.kind === 'audio' || c.kind === 'synth' ? { ...c, duration: d, fadeOut: Math.min(Math.max(c.fadeOut, 3), Math.max(0, d - 1)) } : { ...c, duration: d };
    });
  }
  private buses(): Bus[] {
    const buses = structuredClone(DEFAULT_BUSES);
    const has = (r: Role) => (this.lanes.get(r) ?? []).some((l) => l.length > 0);
    const duck = this.look.framing.layout === 'bleed' ? -11 : -9;
    for (const b of buses) {
      if (b.id === 'music' && this.bedLevel) delete b.duck;
      else if (b.id === 'music') b.duck = { by: has('voice') || !has('source') ? 'voice' : 'source', amount: duck, attackMs: 60, releaseMs: 900, threshold: -38, holdMs: 1800 };
      if (b.id === 'source' && has('voice') && has('source')) b.duck = { by: 'voice', amount: -12, attackMs: 80, releaseMs: 300, threshold: -38, holdMs: 250 };
    }
    return buses;
  }
  private gaps(s: Sequence): string[] {
    const spans = s.tracks.filter((t) => t.kind === 'visual' && /^(Picture|Detail)/.test(t.name)).flatMap((t) => t.clips.map((c) => [c.start, clipEnd(c)] as const)).sort((a, b) => a[0] - b[0]);
    const out: string[] = [];
    let at = 0;
    for (const [a, b] of [...spans, [s.duration, s.duration] as const]) { if (a > at + 1) out.push(`Nothing is on the picture track from ${this.sec(at).toFixed(2)} to ${this.sec(a).toFixed(2)} s.`); at = Math.max(at, b); }
    return out;
  }
}

/** Clip frame at which a source moment plays, or null when the time map skips over it. (`unmapTime` would answer with the jump.) */
function playedAt(map: TimeMap, s: number): number | null {
  for (let i = 0; i < map.length - 1; i++) if (map[i + 1].f > map[i].f) { const f = unmapTime([map[i], map[i + 1]], s); if (f !== null) return f; }
  return null;
}
/** The first whole frame at which a moment has happened: a tap must never be heard before it is seen. */
const firstFrame = (f: number): number => Math.max(0, Math.ceil(f - 0.05));

/** Natural lengths of the synthesised sounds, in seconds. */
const SOUND_SEC: Partial<Record<SoundName, number>> = { tap: 0.15, click: 0.18, key: 0.2, tick: 0.1, pop: 0.22, whoosh: 0.6, riser: 1.6, impact: 1.6, success: 1, error: 0.5, 'sub-drop': 1.6, shimmer: 1.6 };
/** Sweeps are loudest partway through, at these fractions of their length. */
const SWEEP_PEAK: Partial<Record<SoundName, number>> = { whoosh: 0.55, shimmer: 0.35 };

/** The part of a source that fills a box, centred. Normalised [x, y, w, h]. */
export function coverCrop(size: { width: number; height: number }, box: [number, number], centre: [number, number] = [0.5, 0.5]): Vec4 {
  const sa = size.width / size.height, ba = box[0] / box[1];
  const w = sa > ba ? ba / sa : 1, h = sa > ba ? 1 : sa / ba;
  const place = (c: number, s: number) => Math.min(1 - s, Math.max(0, c - s / 2));
  return [place(centre[0], w), place(centre[1], h), w, h];
}
/** Curly quotes and apostrophes, single spaces, no dash tricks. */
export function typeset(s: string): string {
  return s.replace(/\s+/g, ' ').trim().replace(/(^|[\s(\[“])"/g, '$1“').replace(/"/g, '”').replace(/(\p{L}|\d)'/gu, '$1’').replace(/(^|\s)'(?=\d)/g, '$1’').replace(/(^|[\s(])'/g, '$1‘').replace(/'/g, '’').replace(/\.\.\./g, '…');
}
const short = (s: string) => (s.length > 44 ? `${s.slice(0, 42).trimEnd()}…` : s);
