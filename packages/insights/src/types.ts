/** Records kept after a post goes out. A value nobody reported is null, never zero. */
import { z } from 'zod';
import { Platform } from '@cut/core';

export const Sponsorship = z.enum(['organic', 'paid', 'unknown']);
export type Sponsorship = z.infer<typeof Sponsorship>;
export const Bucket = z.enum(['early', '24h', '7d', 'other']);
export type Bucket = z.infer<typeof Bucket>;
export const Unit = z.enum(['count', 'seconds', 'percent', 'money', 'other']);
export type Unit = z.infer<typeof Unit>;
/** `day`: only the date is known, so ages worked out from it are half a day out either way. */
export const Precision = z.enum(['time', 'day']);

export const CreativeVersion = z.object({
  sequenceId: z.string(),
  /** Everything the viewer saw and heard. */
  hash: z.string(),
  /** The same, with the opening left out: two posts that share it differ only in how they start. */
  bodyHash: z.string(),
  openingVariantId: z.string().nullable(), openingLabel: z.string().nullable(),
  /** Where that exact edit is kept, so its frames can still be shown after the project has moved on. */
  kept: z.object({ kind: z.enum(['version', 'export']), id: z.string() }).optional(),
});
export type CreativeVersion = z.infer<typeof CreativeVersion>;

export const Post = z.object({
  id: z.string(), platform: Platform,
  url: z.string().nullable(), externalId: z.string().nullable(), title: z.string().nullable(),
  projectId: z.string().nullable(), brand: z.string().nullable(), cutId: z.string().nullable(), creative: CreativeVersion.nullable(),
  durationSec: z.number().positive().nullable(), audience: z.string().nullable(),
  sponsorship: Sponsorship,
  /** Posted as an Instagram Trial Reel (shown to non-followers first). Null = nobody said. */
  trial: z.boolean().nullable(),
  uploadedAt: z.string().nullable(), uploadedPrecision: Precision.nullable(),
  createdAt: z.string(),
});
export type Post = z.infer<typeof Post>;

export const Metric = z.object({
  name: z.string(), value: z.number().nullable(), unit: Unit,
  definition: z.string(),
  /** What a percentage or average is taken over. Null for plain counts. */
  denominator: z.string().nullable(),
  /** Where the number came from: a file name, "typed in", an account. */
  source: z.string(), asReportedName: z.string(),
});
export type Metric = z.infer<typeof Metric>;

export const Snapshot = z.object({
  id: z.string(), postId: z.string(),
  takenAt: z.string().nullable(), takenPrecision: Precision.nullable(),
  hoursSincePosting: z.number().nullable(), bucket: Bucket,
  metrics: z.array(Metric),
});
export type Snapshot = z.infer<typeof Snapshot>;

export const RetentionCurve = z.object({
  id: z.string(), postId: z.string().nullable(), takenAt: z.string().nullable(),
  durationSec: z.number().positive(),
  /** Seconds into the video, and the percentage of viewers watching then. Replays can push it past 100. */
  points: z.array(z.object({ t: z.number(), pct: z.number() })).min(5),
  /** Typical gap between measured points; a drop cannot be placed more precisely than this. */
  spacingSec: z.number(),
  /** Smallest step in the reported percentages (1 when they were rounded to whole numbers). */
  resolutionPct: z.number(),
  views: z.number().nullable(),
  source: z.string(), /** The heading it came under. Empty when there was none. */ asReportedName: z.string(), notes: z.array(z.string()),
});
export type RetentionCurve = z.infer<typeof RetentionCurve>;

/** A testable claim about one change: the share of viewers still watching, read at the same point of the story in both versions. */
export const Prediction = z.object({
  metric: z.literal('retention'), direction: z.literal('up'),
  before: z.object({ sec: z.number(), pct: z.number().nullable() }), after: z.object({ sec: z.number() }),
  /** Percentage points. Smaller gaps than this should not be believed. */
  minimumDifference: z.number(),
  /** Viewers each version needs for that gap to mean something. */
  viewersPerVersion: z.number(),
  text: z.string(), reverseIf: z.string(), caveat: z.string(),
});
export type Prediction = z.infer<typeof Prediction>;

export interface PostRecord { post: Post; snapshots: Snapshot[]; curves: RetentionCurve[] }
export interface Problem { level: 'error' | 'warn' | 'info'; message: string; row?: number; column?: string }

/** Review windows in hours. They are wide enough for a review done around the right time, and for dates without a clock time at seven days. */
export const BUCKETS: Record<Exclude<Bucket, 'other'>, { from: number; to: number; ideal: number; label: string }> = {
  early: { from: 0, to: 12, ideal: 3, label: 'early (first 12 hours)' },
  '24h': { from: 18, to: 36, ideal: 24, label: '24 hours' },
  '7d': { from: 144, to: 216, ideal: 168, label: 'seven days' },
};

/** Age of a reading, and which review point it belongs to. A date without a time is taken as midday, give or take 12 hours. */
export function ageOf(uploadedAt: string | null, uploaded: 'time' | 'day' | null, takenAt: string | null, taken: 'time' | 'day' | null): { hours: number | null; bucket: Bucket } {
  if (!uploadedAt || !takenAt) return { hours: null, bucket: 'other' };
  const hours = (Date.parse(takenAt) - Date.parse(uploadedAt)) / 3_600_000;
  const give = (uploaded === 'day' ? 12 : 0) + (taken === 'day' ? 12 : 0);
  if (!Number.isFinite(hours) || hours + give < 0) return { hours: null, bucket: 'other' };
  const hit = (Object.entries(BUCKETS) as [Exclude<Bucket, 'other'>, { from: number; to: number }][]).find(([, b]) => hours - give >= b.from && hours + give <= b.to);
  return { hours: Math.max(0, Math.round(hours * 10) / 10), bucket: hit ? hit[0] : 'other' };
}

export const valueOf = (s: Snapshot | undefined, name: string): number | null => s?.metrics.find((m) => m.name === name)?.value ?? null;

/** The reading for a review point: the one nearest its ideal time, or for `other` the latest. */
export function snapshotFor(r: PostRecord, bucket: Bucket): Snapshot | undefined {
  const list = r.snapshots.filter((s) => s.bucket === bucket);
  if (bucket === 'other') return list.sort((a, b) => (b.hoursSincePosting ?? -1) - (a.hoursSincePosting ?? -1))[0];
  const ideal = BUCKETS[bucket].ideal;
  return list.sort((a, b) => Math.abs((a.hoursSincePosting ?? 0) - ideal) - Math.abs((b.hoursSincePosting ?? 0) - ideal))[0];
}
