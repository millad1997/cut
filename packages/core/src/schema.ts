/**
 * The versioned CUT project format.
 *
 * Rules that every package relies on:
 *  - Timeline positions are INTEGER FRAMES at `sequence.fps`. Source positions are SECONDS (float),
 *    so variable-frame-rate media and captures never depend on a nominal frame rate.
 *  - Sources are referenced, never modified. Everything here is plain JSON.
 *  - Positions inside a sequence are pixels in that sequence's own width × height.
 *  - Animated values are `Anim<T>`: a plain value, keyframes (frames relative to clip start), or a sandboxed expression.
 */
import { z } from 'zod';

export const FORMAT = 'cut' as const;
export const SCHEMA_VERSION = 1;

// ───────────────────────────── primitives ─────────────────────────────

export const Rational = z.object({ num: z.number().int().positive(), den: z.number().int().positive() });
export type Rational = z.infer<typeof Rational>;

export const EaseName = z.enum([
  'linear', 'hold', 'in', 'out', 'inOut', 'inCubic', 'outCubic', 'inOutCubic',
  'inExpo', 'outExpo', 'inOutExpo', 'inBack', 'outBack', 'inOutBack', 'outElastic', 'outBounce',
]);
export type EaseName = z.infer<typeof EaseName>;
export const Ease = z.union([
  EaseName,
  z.object({ bezier: z.tuple([z.number(), z.number(), z.number(), z.number()]) }),
  z.object({ spring: z.object({ stiffness: z.number().positive(), damping: z.number().nonnegative(), mass: z.number().positive().default(1) }) }),
]);
export type Ease = z.infer<typeof Ease>;

/** `ease` on a key describes the move FROM this key TO the next one. */
export type Key<T> = { f: number; v: T; ease?: Ease };
export type Anim<T> = T | { keys: Key<T>[] } | { expr: string; base?: T };
function anim<S extends z.ZodTypeAny>(value: S): z.ZodType<Anim<z.infer<S>>> {
  return z.union([
    value,
    z.object({ keys: z.array(z.object({ f: z.number(), v: value, ease: Ease.optional() })).min(1) }),
    z.object({ expr: z.string().max(800), base: value.optional() }),
  ]) as unknown as z.ZodType<Anim<z.infer<S>>>;
}
export const ANum = anim(z.number());
const v2 = z.tuple([z.number(), z.number()]);
const v3 = z.tuple([z.number(), z.number(), z.number()]);
const v4 = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export const AVec2 = anim(v2);
export const AVec3 = anim(v3);
export const AVec4 = anim(v4);
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
/** x, y, w, h */
export const Rect = v4;
export type Rect = Vec4;

export const Platform = z.enum(['tiktok', 'reels', 'shorts']);
export type Platform = z.infer<typeof Platform>;
export const Destination = z.enum(['tiktok', 'reels', 'shorts', 'web', 'other']);
export type Destination = z.infer<typeof Destination>;

// ───────────────────────────── rights ─────────────────────────────

export const Permission = z.enum(['yes', 'no', 'unknown']);
export const Rights = z.object({
  /** Where this came from, in words the user can check. */
  provenance: z.string(),
  owner: z.string().optional(),
  license: z.string().optional(),
  /** Rights never carry across destinations: each is recorded separately. */
  allowed: z.partialRecord(Destination, Permission).default({}),
  note: z.string().optional(),
});
export type Rights = z.infer<typeof Rights>;

// ───────────────────────────── assets ─────────────────────────────

export const FileRef = z.object({
  /** Absolute path for imported originals; path relative to the project folder for project-owned files. */
  path: z.string(),
  scope: z.enum(['original', 'project']),
  size: z.number().optional(),
  mtimeMs: z.number().optional(),
  /** Content fingerprint: sha256 over size + first/last 4 MiB. Used for relinking and cache keys. */
  hash: z.string().optional(),
});
export type FileRef = z.infer<typeof FileRef>;

export const VideoInfo = z.object({
  /** Display size, after rotation and sample aspect ratio. */
  width: z.number(), height: z.number(),
  rotation: z.number().default(0),
  durationSec: z.number(),
  /** Average frame rate; do not use it to convert times when `vfr` is true. */
  fps: z.number(), vfr: z.boolean().default(false),
  timebase: z.string().optional(),
  startSec: z.number().default(0),
  codec: z.string().optional(), pixFmt: z.string().optional(),
  colorPrimaries: z.string().optional(), colorTransfer: z.string().optional(), colorSpace: z.string().optional(), colorRange: z.string().optional(),
  hdr: z.boolean().default(false), alpha: z.boolean().default(false),
});
export type VideoInfo = z.infer<typeof VideoInfo>;
export const AudioInfo = z.object({
  streams: z.number().int(), channels: z.number().int(), sampleRate: z.number(), layout: z.string().optional(), codec: z.string().optional(), durationSec: z.number(), startSec: z.number().default(0),
});
export type AudioInfo = z.infer<typeof AudioInfo>;

export const Asset = z.object({
  id: z.string(),
  kind: z.enum(['video', 'audio', 'image']),
  name: z.string(),
  origin: z.enum(['import', 'capture', 'generated', 'narration', 'voiceover', 'synth', 'library', 'render']),
  file: FileRef,
  video: VideoInfo.optional(),
  audio: AudioInfo.optional(),
  image: z.object({ width: z.number(), height: z.number(), alpha: z.boolean().default(false) }).optional(),
  /** All project-relative. Each is optional: callers must cope while a proxy is still being generated. */
  derived: z.object({
    proxy: z.string().optional(),
    /** 48 kHz stereo 16-bit WAV of the default audio stream, time-aligned to the picture's t=0. */
    audio: z.string().optional(),
    /** Conservatively denoised alternative to `audio`, if made. */
    audioClean: z.string().optional(),
    waveform: z.string().optional(),
    thumbs: z.string().optional(),
    analysis: z.string().optional(),
  }).default({}),
  transcriptId: z.string().optional(),
  offline: z.boolean().default(false),
  /** Another file has been saved under this name since. Nothing final is made until a person says which one it should be. */
  changed: z.boolean().optional(),
  rights: Rights,
  tags: z.array(z.string()).default([]),
  /** True for generated fixtures so no UI or export can present them as real-world material. */
  testAsset: z.boolean().default(false),
  meta: z.record(z.string(), z.unknown()).default({}),
});
export type Asset = z.infer<typeof Asset>;

// ───────────────────────────── transcripts ─────────────────────────────

export const Word = z.object({
  t0: z.number(), t1: z.number(), text: z.string(),
  /** 0..1 */
  conf: z.number().optional(),
  speaker: z.string().optional(),
  flags: z.array(z.enum(['filler', 'repeat', 'false-start', 'uncertain', 'edited'])).optional(),
  /** The recogniser's text before a person corrected it. */
  original: z.string().optional(),
});
export type Word = z.infer<typeof Word>;
export const Sentence = z.object({
  id: z.string(),
  /** Word index range, end exclusive. */
  w0: z.number().int(), w1: z.number().int(), t0: z.number(), t1: z.number(), text: z.string(), speaker: z.string().optional(),
});
export type Sentence = z.infer<typeof Sentence>;
export const Transcript = z.object({
  id: z.string(), assetId: z.string(), lang: z.string(), engine: z.string(),
  words: z.array(Word), sentences: z.array(Sentence),
  speakers: z.record(z.string(), z.object({ label: z.string(), color: z.string().optional() })).default({}),
  imported: z.boolean().default(false),
});
export type Transcript = z.infer<typeof Transcript>;

// ───────────────────────────── website captures ─────────────────────────────

export const Target = z.object({
  selector: z.string(),
  role: z.string().optional(), name: z.string().optional(), text: z.string().optional(), nth: z.number().int().optional(),
});
export type Target = z.infer<typeof Target>;

export const ActionStep = z.object({
  id: z.string(),
  type: z.enum(['goto', 'tap', 'type', 'press', 'select', 'slide', 'scrollTo', 'hover', 'drag', 'wait', 'hold']),
  target: Target.optional(),
  value: z.string().optional(),
  label: z.string().default(''),
  /** Explicit UI-state wait; `stable` means no DOM mutation or running animation for that many ms. */
  waitFor: z.object({ selector: z.string().optional(), text: z.string().optional(), stableMs: z.number().optional(), timeoutMs: z.number().optional() }).optional(),
  /** Fails the shot instead of silently filming the wrong thing. */
  expect: z.object({ selector: z.string(), text: z.string().optional(), count: z.number().int().optional() }).optional(),
});
export type ActionStep = z.infer<typeof ActionStep>;

export const CaptureEvent = z.object({
  t: z.number(),
  type: z.enum(['tap', 'type', 'key', 'select', 'slide', 'scroll', 'navigate', 'change', 'settle']),
  stepId: z.string().optional(),
  /** CSS pixels in the capture viewport. */
  point: v2.optional(), rect: Rect.optional(), label: z.string().optional(), text: z.string().optional(),
});
export type CaptureEvent = z.infer<typeof CaptureEvent>;

/** A tracked element. Rect is in CSS px relative to the captured viewport; null while absent. */
export const Anchor = z.object({
  id: z.string(), target: Target, label: z.string(),
  track: z.array(z.object({ t: z.number(), rect: Rect.nullable() })),
  text: z.array(z.object({ t: z.number(), text: z.string() })).default([]),
});
export type Anchor = z.infer<typeof Anchor>;

export const DomLayer = z.object({
  id: z.string(), label: z.string(), target: Target, file: z.string(), rect: Rect, depth: z.number().int(),
  /** Pixel comparison of the reassembled layers against the real screenshot. Unfaithful layers must not be used. */
  verified: z.object({ ok: z.boolean(), diff: z.number() }),
});
export type DomLayer = z.infer<typeof DomLayer>;

export const Capture = z.object({
  id: z.string(), name: z.string(),
  url: z.string(), finalUrl: z.string(), pageTitle: z.string().default(''),
  capturedAt: z.string(),
  viewport: z.object({ width: z.number(), height: z.number(), dpr: z.number(), mobile: z.boolean() }),
  script: z.array(ActionStep),
  /** State sequence: frame i is on screen from t[i] until t[i+1]. Files are project-relative PNGs at viewport × dpr. */
  frames: z.array(z.object({ t: z.number(), file: z.string(), hash: z.string() })),
  durationSec: z.number(),
  events: z.array(CaptureEvent),
  anchors: z.array(Anchor),
  layers: z.array(DomLayer).default([]),
  /** Dependencies of this shot, for deciding what to reshoot when the site changes. */
  fingerprint: z.object({ text: z.string(), dom: z.string(), style: z.string(), resources: z.array(z.object({ url: z.string(), hash: z.string() })).default([]) }),
  status: z.enum(['ok', 'stale', 'missing-anchor', 'claim-changed', 'failed']).default('ok'),
  issues: z.array(z.string()).default([]),
});
export type Capture = z.infer<typeof Capture>;

// ───────────────────────────── evidence and stories ─────────────────────────────

/** Where in the user's own source something can be seen or heard. */
export const SourceLoc = z.object({
  assetId: z.string().optional(), captureId: z.string().optional(),
  t0: z.number().optional(), t1: z.number().optional(),
  url: z.string().optional(), selector: z.string().optional(), rect: Rect.optional(),
  quote: z.string().optional(),
});
export type SourceLoc = z.infer<typeof SourceLoc>;

export const Evidence = z.object({
  id: z.string(),
  studio: z.enum(['website', 'footage']),
  kind: z.enum(['interaction', 'state', 'copy', 'speech', 'visual', 'action', 'sound', 'reaction', 'comparison']),
  /** Narrative job this moment can do. */
  roles: z.array(z.enum(['hook', 'setup', 'problem', 'attempt', 'failure', 'correction', 'turn', 'proof', 'payoff', 'reaction', 'context', 'button'])).default([]),
  /** A plain statement that is true of the source. */
  claim: z.string(),
  /** observed: CUT saw or heard it. quoted: somebody says it. attributed: the site says it but CUT could not demonstrate it. */
  basis: z.enum(['observed', 'quoted', 'attributed']),
  source: SourceLoc,
  strength: z.number().min(0).max(1).default(0.5),
  /** Surrounding material needed to keep the meaning (corrections, negation, attribution). */
  context: z.array(SourceLoc).default([]),
  data: z.record(z.string(), z.unknown()).default({}),
});
export type Evidence = z.infer<typeof Evidence>;

export const Archetype = z.enum([
  'recognition', 'outcome-first', 'challenge', 'tutorial', 'discovery', 'comparison', 'founder', 'funny',
  'question-answer', 'disagreement', 'attempt-outcome', 'reaction', 'demonstration', 'anecdote', 'moment', 'evergreen',
]);
export type Archetype = z.infer<typeof Archetype>;

export const StoryIdea = z.object({
  id: z.string(),
  studio: z.enum(['website', 'footage', 'combined']),
  title: z.string(),
  archetype: Archetype,
  hook: z.string(),
  firstFrame: z.string(),
  viewer: z.string(),
  payoff: z.string(),
  /** The sentence the viewer might send to a friend with the clip. */
  shareLine: z.string(),
  whyWatch: z.string(),
  /** Human-readable source location, plus the evidence it rests on. */
  sourceNote: z.string(),
  evidence: z.array(z.string()),
  /** Beats in order. Every promise must link to the evidence that pays it off. */
  beats: z.array(z.object({ role: z.string(), evidenceId: z.string().optional(), line: z.string().default(''), note: z.string().default('') })),
  score: z.object({ total: z.number(), parts: z.record(z.string(), z.number()).default({}) }),
  /** Set when the idea is an honest variation because the source holds only one story. */
  variationOf: z.string().optional(),
  trendId: z.string().optional(),
  evergreen: z.boolean().default(true),
  status: z.enum(['proposed', 'selected', 'made', 'rejected']).default('proposed'),
  rejectedReason: z.string().optional(),
  writer: z.string().default('rules'),
});
export type StoryIdea = z.infer<typeof StoryIdea>;

// ───────────────────────────── composition ─────────────────────────────

export const TextStyle = z.object({
  family: z.string(), weight: z.number().default(700), italic: z.boolean().default(false),
  /** Pixels in sequence space. */
  size: z.number(), lineHeight: z.number().default(1.1), tracking: z.number().default(0),
  color: z.string().default('#ffffff'), align: z.enum(['left', 'center', 'right']).default('center'),
  uppercase: z.boolean().default(false),
  stroke: z.object({ color: z.string(), width: z.number() }).optional(),
  shadow: z.object({ color: z.string(), blur: z.number(), x: z.number().default(0), y: z.number().default(0) }).optional(),
  box: z.object({ color: z.string(), padX: z.number(), padY: z.number(), radius: z.number().default(0), mode: z.enum(['line', 'block', 'word']).default('line') }).optional(),
  /** How the currently spoken word is marked in captions. */
  highlight: z.object({ mode: z.enum(['none', 'color', 'box', 'weight', 'reveal']), color: z.string().optional(), textColor: z.string().optional() }).optional(),
});
export type TextStyle = z.infer<typeof TextStyle>;

export const TextAnim = z.object({
  type: z.enum(['none', 'fade', 'rise', 'drop', 'pop', 'slam', 'blur', 'mask', 'typewriter', 'track', 'slide-left', 'slide-right', 'wave', 'scramble']),
  frames: z.number().int().nonnegative(), stagger: z.number().nonnegative().default(0),
  by: z.enum(['block', 'line', 'word', 'char']).default('block'), ease: Ease.optional(),
});
export type TextAnim = z.infer<typeof TextAnim>;

export const Transform = z.object({
  /** Position of the anchor point in sequence pixels. */
  x: ANum, y: ANum, scale: ANum.default(1), rotation: ANum.default(0),
  /** 0..1 inside the clip's own box. */
  anchor: v2.default([0.5, 0.5]),
  opacity: ANum.default(1),
  /** Optional 3D tilt in degrees with perspective distance in pixels. */
  rotX: ANum.optional(), rotY: ANum.optional(), perspective: z.number().optional(),
  skewX: ANum.optional(),
});
export type Transform = z.infer<typeof Transform>;

export const EffectType = z.enum([
  'blur', 'color', 'lut', 'vignette', 'grain', 'glow', 'sharpen', 'chromatic', 'pixelate', 'shake', 'motion-blur',
  'drop-shadow', 'rounded', 'outline', 'halftone', 'scanlines', 'displace', 'tint', 'invert', 'letterbox',
]);
export const Effect = z.object({
  id: z.string(), type: EffectType, enabled: z.boolean().default(true),
  /** Numbers may be animated; strings are colours or asset ids. See renderer/effects.ts for the parameter table. */
  params: z.record(z.string(), z.union([z.string(), z.boolean(), ANum, z.array(z.number())])).default({}),
});
export type Effect = z.infer<typeof Effect>;

/** Optional compositing graph; when present it replaces the linear `effects` list. */
export const EffectGraph = z.object({
  nodes: z.array(z.object({ id: z.string(), type: z.union([EffectType, z.enum(['input', 'output', 'merge', 'mask', 'transform', 'solid', 'noise'])]), params: Effect.shape.params, x: z.number().default(0), y: z.number().default(0) })),
  edges: z.array(z.object({ from: z.string(), to: z.string(), port: z.string().default('in') })),
});
export type EffectGraph = z.infer<typeof EffectGraph>;

export const Mask = z.object({
  type: z.enum(['rect', 'ellipse', 'path', 'clip']),
  /** Normalised to the clip box. */
  rect: AVec4.optional(), radius: ANum.optional(), path: z.string().optional(),
  /** For `clip`: alpha or luma matte taken from another clip in the same sequence. */
  clipId: z.string().optional(), channel: z.enum(['alpha', 'luma']).default('alpha'),
  feather: ANum.default(0), invert: z.boolean().default(false),
});
export type Mask = z.infer<typeof Mask>;

export const BlendMode = z.enum(['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'add', 'difference', 'darken', 'lighten']);

export const Transition = z.object({
  type: z.enum(['dissolve', 'dip', 'whip', 'zoom', 'slide', 'wipe', 'blur', 'flash', 'match']),
  frames: z.number().int().positive(), dir: z.enum(['left', 'right', 'up', 'down', 'in', 'out']).optional(), color: z.string().optional(), ease: Ease.optional(),
});
export type Transition = z.infer<typeof Transition>;

/** Piecewise-linear map from clip-relative FRAMES to source SECONDS. Two or more points, f ascending. Equal s = freeze. */
export const TimeMap = z.array(z.object({ f: z.number(), s: z.number() })).min(2);
export type TimeMap = z.infer<typeof TimeMap>;

const clipBase = {
  id: z.string(), name: z.string().default(''),
  start: z.number().int().nonnegative(), duration: z.number().int().positive(),
  locked: z.boolean().default(false), enabled: z.boolean().default(true),
  /** Clips sharing a linkId move and trim together (picture and its sound). */
  linkId: z.string().optional(),
  /** What this clip proves or uses, for the source log and for payoff checks. */
  evidenceId: z.string().optional(),
  /** Story beat label, shown on the timeline. */
  beat: z.string().optional(),
  color: z.string().optional(),
};
const visualBase = {
  ...clipBase,
  transform: Transform,
  blend: BlendMode.default('normal'),
  effects: z.array(Effect).default([]),
  graph: EffectGraph.optional(),
  mask: Mask.optional(),
  in: Transition.optional(), out: Transition.optional(),
};

export const VideoClip = z.object({
  ...visualBase, kind: z.literal('video'), assetId: z.string(),
  /** Source seconds at the clip's first frame. Ignored when `timeMap` is present. */
  sourceIn: z.number(), speed: z.number().positive().default(1), timeMap: TimeMap.optional(),
  /** Destination box; the picture is fitted inside it. */
  box: v2,
  fit: z.enum(['cover', 'contain']).default('cover'),
  /** Normalised source rectangle [x,y,w,h]; animate it to reframe. Overrides `fit` cropping when present. */
  crop: AVec4.optional(),
  /** Which camera angle of a multicam group this came from. */
  angle: z.string().optional(),
});
export type VideoClip = z.infer<typeof VideoClip>;

export const ImageClip = z.object({
  ...visualBase, kind: z.literal('image'), assetId: z.string(), box: v2, fit: z.enum(['cover', 'contain']).default('cover'), crop: AVec4.optional(),
});
export type ImageClip = z.infer<typeof ImageClip>;

export const Pointer = z.object({
  style: z.enum(['none', 'touch', 'arrow']), color: z.string().default('#ffffff'), size: z.number().default(1),
  /** Frames the pointer takes to travel to the next event before it lands. */
  travel: z.number().int().default(12),
});
export type Pointer = z.infer<typeof Pointer>;
export const DeviceFrame = z.enum(['none', 'phone', 'browser', 'laptop', 'card']);

export const CaptureClip = z.object({
  ...visualBase, kind: z.literal('capture'), captureId: z.string(),
  timeMap: TimeMap,
  box: v2,
  /** Virtual camera over the page: [centreX, centreY, visibleWidth] in CSS px. Height follows the box aspect. */
  view: AVec3,
  pointer: Pointer.default({ style: 'touch', color: '#ffffff', size: 1, travel: 12 }),
  device: DeviceFrame.default('none'),
  radius: ANum.default(0),
  /** Colour used where the camera looks past the page edge. */
  matte: z.string().optional(),
  highlights: z.array(z.object({
    anchorId: z.string().optional(), rect: Rect.optional(),
    style: z.enum(['ring', 'spotlight', 'underline', 'box', 'arrow']), color: z.string(), from: z.number(), to: z.number(), pad: z.number().default(8), label: z.string().optional(),
  })).default([]),
});
export type CaptureClip = z.infer<typeof CaptureClip>;

export const TextClip = z.object({
  ...visualBase, kind: z.literal('text'),
  text: z.string(), style: TextStyle,
  /** Wrap width in px. */
  maxWidth: z.number(), maxLines: z.number().int().optional(),
  /** Inline emphasis: character ranges with overrides. */
  spans: z.array(z.object({ from: z.number().int(), to: z.number().int(), color: z.string().optional(), weight: z.number().optional(), italic: z.boolean().optional(), family: z.string().optional() })).default([]),
  animIn: TextAnim.optional(), animOut: TextAnim.optional(),
  role: z.enum(['hook', 'label', 'callout', 'title', 'cta', 'credit', 'body']).default('body'),
});
export type TextClip = z.infer<typeof TextClip>;

/** One subtitle cue. The track's `captionStyle` applies unless overridden. Word times are frames relative to clip start. */
export const CaptionClip = z.object({
  ...clipBase, kind: z.literal('caption'), text: z.string(),
  words: z.array(z.object({ f0: z.number(), f1: z.number(), text: z.string() })).default([]),
  speaker: z.string().optional(), style: TextStyle.partial().optional(),
  y: z.number().optional(),
});
export type CaptionClip = z.infer<typeof CaptionClip>;

export const ShapeClip = z.object({
  ...visualBase, kind: z.literal('shape'), shape: z.enum(['rect', 'ellipse', 'line', 'path', 'arrow']), box: v2,
  path: z.string().optional(), viewBox: v4.optional(),
  fill: z.string().optional(), stroke: z.object({ color: z.string(), width: z.number(), cap: z.enum(['butt', 'round', 'square']).default('round') }).optional(),
  radius: ANum.default(0),
  /** Draw-on: portion of the stroke that is visible, 0..1. */
  trim: AVec2.optional(),
});
export type ShapeClip = z.infer<typeof ShapeClip>;

export const TextureClip = z.object({
  ...visualBase, kind: z.literal('texture'), texture: z.enum(['solid', 'gradient', 'mesh', 'noise', 'paper', 'grid', 'dots', 'stripes', 'rays']), box: v2,
  colors: z.array(z.string()).min(1), seed: z.number().int().default(1), params: z.record(z.string(), ANum).default({}),
});
export type TextureClip = z.infer<typeof TextureClip>;

export const ParticlesClip = z.object({
  ...visualBase, kind: z.literal('particles'), box: v2, emitter: z.enum(['burst', 'rain', 'float', 'confetti', 'dust', 'sparks']),
  count: z.number().int(), colors: z.array(z.string()), seed: z.number().int().default(1), size: z.number().default(8), speed: z.number().default(1), gravity: z.number().default(0),
});
export type ParticlesClip = z.infer<typeof ParticlesClip>;

export const PlaneSource = z.discriminatedUnion('type', [
  z.object({ type: z.literal('asset'), assetId: z.string(), sourceIn: z.number().default(0) }),
  z.object({ type: z.literal('capture'), captureId: z.string(), timeMap: TimeMap, pointer: Pointer.optional() }),
  z.object({ type: z.literal('layer'), captureId: z.string(), layerId: z.string() }),
  z.object({ type: z.literal('sequence'), sequenceId: z.string() }),
  z.object({ type: z.literal('solid'), color: z.string() }),
]);
export type PlaneSource = z.infer<typeof PlaneSource>;
export const Scene3DClip = z.object({
  ...visualBase, kind: z.literal('scene3d'), box: v2,
  /** Right-handed world, y up, units = px of the plane source at scale 1. Camera looks from `pos` to `target`. */
  planes: z.array(z.object({
    id: z.string(), source: PlaneSource, size: v2, pos: AVec3, rot: AVec3.default([0, 0, 0]), opacity: ANum.default(1),
    radius: z.number().default(0), device: DeviceFrame.default('none'), castShadow: z.boolean().default(true), lit: z.boolean().default(true),
  })),
  camera: z.object({
    pos: AVec3, target: AVec3, fov: ANum.default(35), roll: ANum.default(0),
    /** World distance in focus and blur strength; aperture 0 = everything sharp. */
    focus: ANum.optional(), aperture: ANum.default(0),
    motionBlur: z.object({ samples: z.number().int().min(1).max(32), shutter: z.number().min(0).max(1) }).optional(),
  }),
  lights: z.array(z.object({ type: z.enum(['ambient', 'key', 'rim']), pos: v3.optional(), color: z.string().default('#ffffff'), intensity: z.number() })).default([]),
  floor: z.object({ y: z.number(), reflect: z.number().min(0).max(1), fade: z.number().default(600), color: z.string().optional() }).optional(),
  background: z.string().optional(),
});
export type Scene3DClip = z.infer<typeof Scene3DClip>;

export const SequenceClip = z.object({ ...visualBase, kind: z.literal('sequence'), sequenceId: z.string(), sourceIn: z.number().int().default(0), box: v2 });
export type SequenceClip = z.infer<typeof SequenceClip>;
/** Applies its effects to everything composited beneath it. */
export const AdjustmentClip = z.object({ ...visualBase, kind: z.literal('adjustment'), box: v2 });
export type AdjustmentClip = z.infer<typeof AdjustmentClip>;

const audioBase = {
  ...clipBase,
  /** Decibels. */
  gain: ANum.default(0), pan: ANum.default(0),
  /** Frames. */
  fadeIn: z.number().int().nonnegative().default(0), fadeOut: z.number().int().nonnegative().default(0),
  bus: z.string().default('voice'),
  fx: z.array(z.object({ type: z.enum(['eq', 'compressor', 'denoise', 'gate', 'reverb', 'delay', 'highpass', 'lowpass', 'deess', 'telephone', 'saturate']), params: z.record(z.string(), z.number()).default({}) })).default([]),
};
export const AudioClip = z.object({
  ...audioBase, kind: z.literal('audio'), assetId: z.string(), sourceIn: z.number(), speed: z.number().positive().default(1), timeMap: TimeMap.optional(),
  /** Use the denoised derivative when it exists. */
  clean: z.boolean().default(false),
  channel: z.enum(['both', 'left', 'right', 'mono']).default('both'),
});
export type AudioClip = z.infer<typeof AudioClip>;
/** Sound generated by CUT itself: always reproducible from generator + params + seed, and free of third-party rights. */
export const SynthClip = z.object({
  ...audioBase, kind: z.literal('synth'),
  generator: z.enum(['tap', 'click', 'key', 'tick', 'whoosh', 'riser', 'impact', 'pop', 'success', 'error', 'sub-drop', 'shimmer', 'room', 'bed']),
  params: z.record(z.string(), z.union([z.number(), z.string()])).default({}), seed: z.number().int().default(1),
});
export type SynthClip = z.infer<typeof SynthClip>;

export const VISUAL_KINDS = ['video', 'image', 'capture', 'text', 'shape', 'texture', 'particles', 'scene3d', 'sequence', 'adjustment'] as const;
export const VisualClip = z.discriminatedUnion('kind', [VideoClip, ImageClip, CaptureClip, TextClip, ShapeClip, TextureClip, ParticlesClip, Scene3DClip, SequenceClip, AdjustmentClip]);
export type VisualClip = z.infer<typeof VisualClip>;
export const Clip = z.discriminatedUnion('kind', [VideoClip, ImageClip, CaptureClip, TextClip, ShapeClip, TextureClip, ParticlesClip, Scene3DClip, SequenceClip, AdjustmentClip, CaptionClip, AudioClip, SynthClip]);
export type Clip = z.infer<typeof Clip>;
export type ClipKind = Clip['kind'];

export const Track = z.object({
  id: z.string(), kind: z.enum(['visual', 'caption', 'audio']), name: z.string(),
  locked: z.boolean().default(false), hidden: z.boolean().default(false), muted: z.boolean().default(false), solo: z.boolean().default(false),
  height: z.number().default(56),
  /** Caption tracks only. */
  lang: z.string().optional(), captionStyle: TextStyle.optional(), captionY: z.number().optional(), captionMaxWidth: z.number().optional(), burnIn: z.boolean().default(true),
  /** Sorted by start. Clips on one track never overlap except inside a declared transition. */
  clips: z.array(Clip),
});
export type Track = z.infer<typeof Track>;

export const Bus = z.object({
  id: z.string(), name: z.string(), gain: z.number().default(0), muted: z.boolean().default(false), solo: z.boolean().default(false),
  fx: audioBase.fx,
  /** Lower this bus while `by` is active. */
  duck: z.object({ by: z.string(), amount: z.number().default(-10), attackMs: z.number().default(60), releaseMs: z.number().default(900), threshold: z.number().default(-38),
    /** Stay down this long after the last sound, so the bed does not surge into every pause between sentences. */
    holdMs: z.number().default(1800) }).optional(),
});
export type Bus = z.infer<typeof Bus>;
export const DEFAULT_BUSES: Bus[] = [
  { id: 'voice', name: 'Voice', gain: 0, muted: false, solo: false, fx: [] },
  { id: 'source', name: 'Original sound', gain: 0, muted: false, solo: false, fx: [] },
  { id: 'sfx', name: 'Effects', gain: 0, muted: false, solo: false, fx: [] },
  { id: 'music', name: 'Music', gain: 0, muted: false, solo: false, fx: [], duck: { by: 'voice', amount: -10, attackMs: 60, releaseMs: 900, threshold: -38, holdMs: 1800 } },
];

export const Openings = z.object({
  /** First frame of the shared body. Every variant sequence is exactly this long. */
  handoff: z.number().int().positive(),
  /** The `sequence` clip on this sequence that plays the active variant. */
  clipId: z.string(),
  active: z.string(),
  variants: z.array(z.object({ id: z.string(), label: z.string(), hypothesis: z.string(), sequenceId: z.string() })).min(1),
});
export type Openings = z.infer<typeof Openings>;

export const Lock = z.object({
  id: z.string(), from: z.number().int(), to: z.number().int(),
  /** Empty = every track. */
  trackIds: z.array(z.string()).default([]),
  what: z.array(z.enum(['trims', 'captions', 'music', 'framing', 'all'])).default(['all']),
  reason: z.string().default(''),
});
export type Lock = z.infer<typeof Lock>;

export const Sequence = z.object({
  id: z.string(), name: z.string(),
  width: z.number().int(), height: z.number().int(), fps: Rational,
  duration: z.number().int().positive(),
  background: z.string().default('#000000'),
  /** Bottom to top for visual tracks. */
  tracks: z.array(Track),
  buses: z.array(Bus).default(DEFAULT_BUSES),
  master: z.object({ lufs: z.number().default(-14), truePeak: z.number().default(-1), normalize: z.boolean().default(true) }).default({ lufs: -14, truePeak: -1, normalize: true }),
  markers: z.array(z.object({ id: z.string(), frame: z.number().int(), label: z.string(), kind: z.enum(['beat', 'note', 'handoff', 'payoff', 'checkpoint', 'cue']).default('note'), data: z.record(z.string(), z.unknown()).optional() })).default([]),
  openings: Openings.optional(),
  locks: z.array(Lock).default([]),
  role: z.enum(['cut', 'opening', 'master', 'film', 'nested', 'live']).default('cut'),
  /** For excerpts linked back to a long-form master. */
  parent: z.object({ sequenceId: z.string(), from: z.number().int(), to: z.number().int() }).optional(),
});
export type Sequence = z.infer<typeof Sequence>;

// ───────────────────────────── cuts (deliverables) ─────────────────────────────

export const PostCopy = z.object({
  caption: z.string(), title: z.string().default(''),
  /** Only phrases with a stated reason; empty is a valid answer. */
  searchPhrases: z.array(z.object({ phrase: z.string(), why: z.string() })).default([]),
  hashtags: z.array(z.string()).default([]),
  /** Written by the person: an ad, a gift. A computer voice is never stored here; `disclosureOf` adds it for as long as one is heard. */
  disclosure: z.string().optional(),
});
export type PostCopy = z.infer<typeof PostCopy>;

export const Cut = z.object({
  id: z.string(), ideaId: z.string(), destination: Destination, sequenceId: z.string(), name: z.string(),
  look: z.string(),
  /** What was directed differently here and why; shown on the card. */
  direction: z.object({ opening: z.string(), shots: z.string(), sound: z.string(), text: z.string(), ending: z.string(), voice: z.enum(['captions', 'narration', 'voiceover', 'source']) }),
  post: PostCopy,
  covers: z.array(z.object({ frame: z.number().int(), label: z.string() })).default([]),
  testPlan: z.array(z.string()).default([]),
  promise: z.object({ text: z.string(), paidAtFrame: z.number().int(), evidenceId: z.string().optional() }).optional(),
  /** Things to look at when the cut was made. `editNotes` in @cut/director says which still hold. */
  warnings: z.array(z.string()).default([]),
  /** Everything the checks found when the cut was made. What is here but not under `warnings` was settled on purpose. */
  checks: z.array(z.string()).optional(),
  /** Facts this cut says that the site has stopped showing, by evidence id, in the words they had when it was made. */
  gone: z.record(z.string(), z.string()).optional(),
  approved: z.boolean().default(false),
  createdAt: z.string(),
  /** Set for one-change alternates made from insights or chat. */
  derivedFrom: z.object({ cutId: z.string(), change: z.string(), prediction: z.string() }).optional(),
});
export type Cut = z.infer<typeof Cut>;

// ───────────────────────────── brief, brand, site ─────────────────────────────

/** Every field is an editable assumption. `assumed` lists the ones CUT inferred. */
export const Brief = z.object({
  topic: z.string().default(''), audience: z.string().default(''), language: z.string().default('en'), market: z.string().default('broad'),
  goal: z.enum(['reach', 'sends', 'saves', 'visits', 'clicks', 'conversions']).default('reach'),
  platforms: z.array(Platform).default(['tiktok', 'reels', 'shorts']),
  voice: z.enum(['auto', 'captions', 'narration', 'voiceover', 'source']).default('auto'),
  narrator: z.string().optional(),
  tone: z.string().default(''),
  targetSec: z.tuple([z.number(), z.number()]).default([12, 30]),
  look: z.string().default('auto'),
  cleanup: z.enum(['none', 'light', 'tight']).default('light'),
  exclude: z.array(z.string()).default([]),
  confidential: z.boolean().default(false),
  notes: z.string().default(''),
  /** What silent recordings show and what should happen in them, in the owner's own words. CUT can see that something moves, not what it is for. */
  shows: z.string().max(600).optional(),
  assumed: z.array(z.string()).default([]),
});
export type Brief = z.infer<typeof Brief>;

export const BrandKit = z.object({
  name: z.string().default(''), colors: z.array(z.string()).default([]), fonts: z.array(z.string()).default([]),
  logoAssetId: z.string().optional(), avoid: z.array(z.string()).default([]),
});
export type BrandKit = z.infer<typeof BrandKit>;

export const SiteSummary = z.object({
  url: z.string(), title: z.string(), productName: z.string(), description: z.string().default(''),
  promise: z.string().default(''), audience: z.string().default(''), problem: z.string().default(''),
  colors: z.array(z.string()).default([]), fonts: z.array(z.string()).default([]),
  interactive: z.boolean(),
  pages: z.array(z.object({ url: z.string(), title: z.string(), fingerprint: z.string().default('') })).default([]),
  /** Things the site says that CUT has not seen happen. */
  claims: z.array(z.object({ text: z.string(), url: z.string(), verified: z.boolean().default(false) })).default([]),
  /** Project-relative JSON with the full model (controls, roles, component states, shot list). */
  modelFile: z.string().optional(),
  capturedAt: z.string(),
});
export type SiteSummary = z.infer<typeof SiteSummary>;

// ───────────────────────────── project ─────────────────────────────

export const Comment = z.object({ id: z.string(), sequenceId: z.string(), frame: z.number().int(), text: z.string(), createdAt: z.string(), resolved: z.boolean().default(false) });
export type Comment = z.infer<typeof Comment>;

export const Project = z.object({
  format: z.literal(FORMAT), schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string(), name: z.string(), createdAt: z.string(), updatedAt: z.string(),
  /** Drives every procedural choice so a cut can be reproduced. */
  seed: z.number().int(),
  brief: Brief, brand: BrandKit.default({ name: '', colors: [], fonts: [], avoid: [] }),
  sites: z.array(SiteSummary).default([]),
  assets: z.record(z.string(), Asset).default({}),
  transcripts: z.record(z.string(), Transcript).default({}),
  captures: z.record(z.string(), Capture).default({}),
  evidence: z.record(z.string(), Evidence).default({}),
  ideas: z.array(StoryIdea).default([]),
  sequences: z.record(z.string(), Sequence).default({}),
  cuts: z.array(Cut).default([]),
  /** Project-relative path of the research snapshot in force, normally `research.json`. */
  research: z.object({ file: z.string(), frozen: z.boolean().default(false), mode: z.string(), retrievedAt: z.string() }).optional(),
  /** Saved custom looks (for example, learned from reference videos). Built-in looks live in @cut/director. */
  looks: z.record(z.string(), z.unknown()).default({}),
  comments: z.array(Comment).default([]),
  settings: z.record(z.string(), z.unknown()).default({}),
});
export type Project = z.infer<typeof Project>;
