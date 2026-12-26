/**
 * What CUT remembers about a reference video: numbers, and nothing you could rebuild the video from. Values are sorted, so
 * the order of the reference's own edit is not kept either. There is no field for a file name, a picture, words or sound.
 * This file has no Node imports, because the studio uses it too.
 */
import { z } from 'zod';

export const GROUPS = ['rhythm', 'captions', 'colour', 'camera', 'transitions', 'framing', 'sound'] as const;
export type GroupId = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<GroupId, string> = { rhythm: 'Rhythm', captions: 'Words on screen', colour: 'Colour', camera: 'Camera', transitions: 'Transitions', framing: 'Framing', sound: 'Sound' };

const num = z.number();
/** A measured distribution. `lo`–`hi` is the 90% range for the median, from the values themselves. */
export const Spread = z.object({ n: num, values: z.array(num).max(160), p10: num, p25: num, median: num, p75: num, p90: num, lo: num, hi: num });
export type Spread = z.infer<typeof Spread>;
/** A part of a whole, 0..1, with its 90% range. `n` is how many separate looks it rests on. */
export const Share = z.object({ value: num, lo: num, hi: num, n: num });
export type Share = z.infer<typeof Share>;

/** good: read it as a measurement. fair: the size of it is right. low: a hint. none: not measured. */
export const Certainty = z.enum(['good', 'fair', 'low', 'none']);
export type Certainty = z.infer<typeof Certainty>;
const group = <S extends z.ZodType>(data: S) => z.object({ certainty: Certainty, data: data.nullable(), /** Limits of this measurement, in sentences CUT wrote. */ notes: z.array(z.string().max(400)).max(12) });
export interface Group<T> { certainty: Certainty; data: T | null; notes: string[] }

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const Rhythm = z.object({
  /** Seconds. */
  shots: Spread, cutsPerMinute: num,
  /** Length of the first shot, seconds. */
  first: num,
  /** Cuts landing on a beat, and how many would by chance. */
  beats: z.object({ bpm: num, on: Share, chance: num }).nullable(),
  /** Cuts landing in a pause of the speech, and how many would by chance. */
  speech: z.object({ inPause: Share, chance: num }).nullable(),
});
export type Rhythm = z.infer<typeof Rhythm>;
export const Backing = z.enum(['box', 'outline', 'plain', 'bare']);
export type Backing = z.infer<typeof Backing>;
export const Words = z.object({
  /** Part of the time any words are on screen. */
  shown: num, cues: num,
  /** Type size in pixels, as if the short side of the picture were 1080. */
  size: Spread,
  /** Centre of the words from the top, 0..1. */
  y: Spread, align: z.enum(['left', 'center', 'right', 'mixed']),
  lineChars: Spread, words: Spread, lines: Spread,
  /** Seconds one caption stays. */
  hold: Spread, wordsPerSec: num,
  caps: Share,
  /** Stem width as a part of the type size, and the weight class that suggests. */
  stem: Spread.nullable(), weight: z.enum(['light', 'regular', 'bold', 'heavy']).nullable(),
  backing: z.record(Backing, num), color: Hex.nullable(), boxColor: Hex.nullable(),
  /** Bigger words that stay, such as a headline. */
  titles: z.object({ n: num, size: num, y: num, hold: num }).nullable(),
});
export type Words = z.infer<typeof Words>;
export const Camera = z.object({
  /** Parts of the screen time, adding up to 1. */
  still: num, push: num, pan: num, handheld: num, unclear: num, shots: num,
  /** Percent of the picture's size gained per second while pushing in; negative is pulling out. */
  pushRate: Spread.nullable(),
  /** Widths of the picture travelled per second while panning. */
  panRate: Spread.nullable(),
  /** Shake in thousandths of the picture's width. */
  shake: Spread,
});
export type Camera = z.infer<typeof Camera>;
export const Colour = z.object({
  /** Everything 0..1 on the finished picture, one value per shot. Warmth is red minus blue, −1..1. */
  brightness: Spread, contrast: Spread, saturation: Spread, warmth: Spread, blacks: num, whites: num,
  palette: z.array(z.object({ hex: Hex, share: num })).max(8),
});
export type Colour = z.infer<typeof Colour>;
export const JOINS = ['cut', 'dissolve', 'dip', 'whip', 'wipe', 'other'] as const;
export type Join = (typeof JOINS)[number];
export const Transitions = z.object({ n: num, counts: z.record(z.enum(JOINS), num), /** Seconds, straight cuts left out. */ seconds: Spread.nullable() });
export type Transitions = z.infer<typeof Transitions>;
export const Framing = z.object({
  basis: z.enum(['faces', 'movement']),
  /** Part of the looks in which a subject was found. */
  seen: Share,
  /** Height of the face, or of whatever moves, as a part of the picture's height. */
  size: Spread, x: Spread, y: Spread,
  /** Room between the top of the face and the top of the picture, as a part of its height. */
  headroom: Spread.nullable(), people: num,
});
export type Framing = z.infer<typeof Framing>;
export const Sound = z.object({
  lufs: num, /** Loudness range, LU. */ range: num, peak: num,
  /** Parts of the running time. */
  silence: num, speech: num.nullable(), music: num.nullable(),
  bpm: num.nullable(), /** 0..1, how steady the pulse is. */ pulse: num,
  /** Separate sounds a minute outside speech and off the beat. */
  effects: num.nullable(),
});
export type Sound = z.infer<typeof Sound>;

export const Measurement = z.object({
  version: z.literal(1), seconds: num, /** Seconds actually looked at. */ measured: num, width: num, height: num, fps: num,
  rhythm: group(Rhythm), captions: group(Words), camera: group(Camera), colour: group(Colour), transitions: group(Transitions), framing: group(Framing), sound: group(Sound),
});
export type Measurement = z.infer<typeof Measurement>;

/** What each group of the look aims for. Every number can be changed by hand; null means there is nothing to aim for. */
export const Targets = z.object({
  rhythm: z.object({ /** Seconds of a normal shot. */ shot: num.min(0.4).max(15), /** Shortest and longest normal shot, relative to it. */ quick: num.min(0.3).max(1), slow: num.min(1).max(3), /** Part of the cuts to put on a beat. */ onBeat: num.min(0).max(1) }).nullable(),
  captions: z.object({ size: num.min(28).max(220), weight: num.min(100).max(900), caps: z.boolean(), backing: z.enum(['box', 'outline', 'bare']), words: num.min(1).max(20), y: num.min(0.05).max(0.95), color: Hex, boxColor: Hex }).nullable(),
  colour: z.object({ brightness: num.min(0).max(1), contrast: num.min(0).max(1), saturation: num.min(0).max(1), warmth: num.min(-1).max(1), /** Behind website shots and beside pictures that do not fill the frame. Null keeps the look's own. */ ground: Hex.nullable().default(null) }).nullable(),
  camera: z.object({ /** Percent per second. */ push: num.min(-12).max(12), /** Part of the time spent pushing. */ share: num.min(0).max(1), /** Thousandths of the width. */ shake: num.min(0).max(20), /** Part of the time that is handheld. */ held: num.min(0).max(1) }).nullable(),
  transitions: z.object({ kind: z.enum(['cut', 'dissolve', 'dip', 'whip', 'slide']), share: num.min(0).max(1), seconds: num.min(0.05).max(2) }).nullable(),
  framing: z.object({ /** Height of a face as a part of the picture. */ size: num.min(0.04).max(0.9), headroom: num.min(0).max(0.6) }).nullable(),
  sound: z.object({ music: z.boolean(), bpm: num.min(50).max(200).nullable(), /** dB on top of the look's own level. */ level: num.min(-18).max(12), effects: num.min(0).max(120), /** Loudness range in LU. */ range: num.min(0).max(30) }).nullable(),
});
export type Targets = z.infer<typeof Targets>;

export const Mix = z.object({ on: z.boolean(), /** 0..100 */ amount: num.min(0).max(100) });
export type Mix = z.infer<typeof Mix>;
/** The part of a saved look that remembers where it came from. */
export const Learned = z.object({
  version: z.literal(1), base: z.string(), /** Why that look, in one sentence. */ baseWhy: z.string().max(400), createdAt: z.string(), updatedAt: z.string(),
  mix: z.object({ rhythm: Mix, captions: Mix, colour: Mix, camera: Mix, transitions: Mix, framing: Mix, sound: Mix }),
  targets: Targets,
  /** One to three. They are called Reference 1, 2 and 3, never by their file names. */
  references: z.array(Measurement).min(1).max(3),
});
export type Learned = z.infer<typeof Learned>;
