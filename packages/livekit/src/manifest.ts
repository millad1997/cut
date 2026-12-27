/**
 * The CUT Live format: what a player needs to show a film that hands over to the real product. Runs in the browser and in Node.
 *
 * Two halves, on purpose:
 *  - `CheckpointData` is stored in the project, as the data of a `checkpoint` marker. It may name private addresses.
 *  - `LiveManifest` is written next to the player. It is meant to be shared, so it names an address only when the user gave a
 *    public one. On this computer the player asks CUT for a `LiveLink`, which holds the rest.
 */
import { z } from 'zod';
import { ActionStep, Rational, Rect } from '@cut/core/schema.ts';

export const LIVE_FORMAT = 'cut-live' as const;
export const LIVE_VERSION = 1;
/** Shown wherever the recording stands in for the product. */
export const GUIDED_LABEL = 'Guided recording, not the live product';

const Size = z.object({ width: z.number().positive(), height: z.number().positive() });

/** When the film goes on. The Continue button is always there; `state` also goes on by itself once the page shows something. */
export const Resume = z.discriminatedUnion('when', [
  z.object({ when: z.literal('button') }),
  z.object({ when: z.literal('state'), selector: z.string().min(1), text: z.string().optional() }),
]);
export type Resume = z.infer<typeof Resume>;

/** What the person making the film decides about a checkpoint. Everything else follows from the frame. */
export const CheckpointChoices = z.object({
  /** Has to fit two lines on a phone. */
  instructions: z.string().max(140).optional(),
  resume: Resume.optional(),
  /** guided: show the recording when the live demo cannot be shown. skip: let the film play on. */
  fallback: z.enum(['guided', 'skip']).optional(),
  /** Another address than the one that was filmed, for example a local copy. */
  url: z.string().max(4000).optional(),
  /** The person says this site is theirs. Addresses on this computer always count as theirs. */
  mine: z.boolean().optional(),
  /** Show the demo even though it asks browsers not to put it in a frame. Only ever honoured for the person's own site. */
  allowFraming: z.boolean().optional(),
});
export type CheckpointChoices = z.infer<typeof CheckpointChoices>;

/** An element the live page is held against before the swap. `rect` is in CSS px of the demo's window. */
export const Mark = z.object({ selector: z.string(), text: z.string(), rect: Rect });
export type Mark = z.infer<typeof Mark>;

const Point = z.tuple([z.number(), z.number()]);
/** Where the page sits in the picture: the visible part of the page (CSS px of the demo's window) and the box it fills (video px). */
export const Placement = z.object({
  view: Rect,
  box: z.object({ cx: z.number(), cy: z.number(), w: z.number().positive(), h: z.number().positive(), rotation: z.number(), radius: z.number() }),
  /** Corners of the view in the picture, clockwise from the top left, when a camera sees the page at an angle. `box` is then its size on average. */
  quad: z.tuple([Point, Point, Point, Point]).optional(),
});
export type Placement = z.infer<typeof Placement>;
/** The first moment at which the film itself shows, at rest, what a `state` resume waits for. Whoever has done it already goes on from here instead of watching it again. */
export const Done = z.object({ frame: z.number().int().nonnegative(), placement: Placement.nullable() });
export type Done = z.infer<typeof Done>;

export const CheckpointData = z.object({
  version: z.literal(LIVE_VERSION),
  clipId: z.string(), captureId: z.string(), captureTime: z.number(),
  url: z.string(),
  /** The demo's window, in CSS px. */
  window: Size, mobile: z.boolean(),
  /** Null when the page is fading or changing at this frame, so that the live page cannot take its exact place. */
  placement: Placement.nullable(),
  /** Steps that bring a freshly opened page to the filmed state. */
  steps: z.array(ActionStep), marks: z.array(Mark),
  instructions: z.string(), resume: Resume, done: Done.optional(), fallback: z.enum(['guided', 'skip']), mine: z.boolean(), allowFraming: z.boolean(),
  /** Which of these a person decided. The rest is worked out again when the edit changes. */
  chosen: z.array(z.string()).default([]),
  /** What stands in the way of a clean swap, in sentences for the person making the film. */
  notes: z.array(z.string()),
});
export type CheckpointData = z.infer<typeof CheckpointData>;

/**
 * matched: the live page is what was filmed. close: small differences. different: it is not, and nothing may say it is.
 * unchecked: no comparison was possible.
 */
export const MatchVerdict = z.enum(['matched', 'close', 'different', 'unchecked']);
export type MatchVerdict = z.infer<typeof MatchVerdict>;
export const Match = z.object({
  verdict: MatchVerdict,
  /** 0..1, how alike the live page and the filmed frame are where the camera looks. */
  score: z.number().nullable(),
  /** Share of the picture that visibly changes when the page takes over, titles and captions included. */
  swap: z.number().nullable(),
  /** Parts of the demo's window that differ, CSS px. */
  differs: z.array(Rect), note: z.string(), checkedAt: z.string().nullable(),
});
export type Match = z.infer<typeof Match>;

/** One recorded action the viewer repeats. Times are seconds in the capture; `states` holds the pictures. */
export const GuidedStep = z.object({
  kind: z.enum(['tap', 'type', 'select', 'slide', 'key', 'scroll']), label: z.string(),
  /** Where to act; null for steps that play by themselves, such as scrolling. */
  rect: Rect.nullable(), point: z.tuple([z.number(), z.number()]).nullable(),
  from: z.number(), to: z.number(),
});
export const Guided = z.object({
  window: Size,
  /** Picture i is on screen from t[i] until the next. Paths are relative to the manifest. */
  states: z.array(z.object({ t: z.number(), src: z.string() })).min(1),
  start: z.number(), end: z.number(), steps: z.array(GuidedStep),
  /** False when no action was filmed after the checkpoint, so the recording begins elsewhere than on the frame it replaces. */
  exact: z.boolean(),
});
export type Guided = z.infer<typeof Guided>;
export type GuidedStep = z.infer<typeof GuidedStep>;

/** How to reach a live demo: an origin that serves only the demo and answers CUT's messages. */
export const LiveLink = z.object({
  origin: z.string(), path: z.string(), host: z.string(), window: Size, mobile: z.boolean(),
  steps: z.array(ActionStep), marks: z.array(Mark),
  /** Everything that is not passed through exactly as the site sent it. */
  changes: z.array(z.string()),
});
export type LiveLink = z.infer<typeof LiveLink>;

export const LiveCheckpoint = z.object({
  id: z.string(), frame: z.number().int().nonnegative(), label: z.string(), instructions: z.string(),
  resume: Resume, done: Done.optional(), placement: Placement.nullable(), window: Size, match: Match,
  /** Present when a public demo was configured. */
  link: LiveLink.nullable(), whyNotLive: z.string().nullable(),
  guided: Guided.nullable(),
});
export type LiveCheckpoint = z.infer<typeof LiveCheckpoint>;

export const LiveManifest = z.object({
  format: z.literal(LIVE_FORMAT), version: z.literal(LIVE_VERSION),
  id: z.string(), title: z.string(), createdAt: z.string(),
  /** `width` and `height` are the film's own units, which placements use. The file may hold more or fewer pixels. */
  video: z.object({ src: z.string(), type: z.string(), width: z.number().int(), height: z.number().int(), fps: Rational, frames: z.number().int().positive(), poster: z.string(), sound: z.boolean() }),
  /** Subtitles the player can switch on. Empty when they are part of the picture. */
  captions: z.array(z.object({ lang: z.string(), label: z.string(), src: z.string() })),
  chapters: z.array(z.object({ frame: z.number().int().nonnegative(), label: z.string() })),
  checkpoints: z.array(LiveCheckpoint),
});
export type LiveManifest = z.infer<typeof LiveManifest>;

/** What CUT answers when its own player asks how to reach the demos. */
export const LiveSession = z.object({ checkpoints: z.record(z.string(), z.union([z.object({ link: LiveLink }), z.object({ whyNot: z.string() })])) });
export type LiveSession = z.infer<typeof LiveSession>;

/** Reads a manifest and says plainly what is wrong with one that cannot be played. */
export function readManifest(raw: unknown): LiveManifest {
  const r = raw as { format?: unknown; version?: unknown } | null;
  if (!r || typeof r !== 'object' || r.format !== LIVE_FORMAT) throw new Error('This is not a CUT Live file.');
  if (typeof r.version === 'number' && r.version > LIVE_VERSION) throw new Error('This was made with a newer version of CUT Live. Update CUT, then make it again.');
  const p = LiveManifest.safeParse(raw);
  if (!p.success) throw new Error(`The CUT Live file is damaged at ${p.error.issues[0].path.join('.') || 'its start'}.`);
  return p.data;
}
