/** Contents of a project's research.json. Unknown is recorded as null, never as zero or a guess. */
import { z } from 'zod';
import { Platform } from './schema.ts';

export const Observation = z.object({
  id: z.string(), title: z.string(),
  /** The underlying idea, so reposts and variations group together. */
  idea: z.string(),
  platform: z.union([Platform, z.enum(['web', 'news', 'search', 'other'])]),
  market: z.string().nullable(), niche: z.string().nullable(), language: z.string().nullable().default(null),
  sourceId: z.string(), url: z.string().nullable(), creator: z.string().nullable().default(null),
  publishedAt: z.string().nullable(), retrievedAt: z.string(),
  /** The period the data describes, which can be much older than the retrieval date. */
  period: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** inspected: CUT or the user looked at the thing itself. reported: somebody else's description. */
  basis: z.enum(['inspected', 'reported']),
  sponsorship: z.enum(['organic', 'paid', 'unknown']).default('unknown'),
  attributes: z.object({
    firstFrame: z.string().optional(), premise: z.string().optional(), secondsToProof: z.number().optional(), beats: z.array(z.string()).optional(),
    rhythm: z.string().optional(), turn: z.string().optional(), sound: z.string().optional(), ending: z.string().optional(), shareReason: z.string().optional(),
  }).default({}),
  metrics: z.array(z.object({ name: z.string(), value: z.number(), unit: z.string().default('') })).default([]),
  quality: z.number().min(0).max(1), limitations: z.array(z.string()).default([]),
});
export type Observation = z.infer<typeof Observation>;

export const TrendWindow = z.object({ label: z.string(), from: z.string(), to: z.string(), value: z.number().nullable(), unit: z.string(), sample: z.number().nullable() });
export const Trend = z.object({
  id: z.string(), name: z.string(), idea: z.string(), platforms: z.array(z.string()), observationIds: z.array(z.string()),
  windows: z.array(TrendWindow).default([]),
  /** Only rising/fading/steady when two comparable windows exist. */
  direction: z.enum(['rising', 'fading', 'steady', 'unknown']),
  popularity: z.string().nullable(), growth: z.number().nullable(), creators: z.number().nullable(),
  quality: z.number().min(0).max(1), fit: z.number().min(0).max(1), fitWhy: z.string(),
  /** The edit this observation changed, or why it was turned down. */
  decision: z.enum(['applied', 'considered', 'rejected']), choice: z.string(),
});
export type Trend = z.infer<typeof Trend>;

export const ResearchSnapshot = z.object({
  id: z.string(), version: z.literal(1), retrievedAt: z.string(),
  /** What the UI must display. `cached`, `manual` and `evergreen` are never presented as current. */
  mode: z.enum(['live', 'mixed', 'cached', 'manual', 'evergreen']),
  frozen: z.boolean().default(false),
  /** Exactly what was sent to public sources. */
  query: z.object({ terms: z.array(z.string()), audience: z.string(), market: z.string(), platforms: z.array(z.string()) }),
  sources: z.array(z.object({ id: z.string(), name: z.string(), url: z.string().nullable(), status: z.enum(['ok', 'cached', 'empty', 'blocked', 'error', 'needs-key', 'manual', 'skipped']), note: z.string(), retrievedAt: z.string().nullable(), covers: z.string().nullable() })),
  observations: z.array(Observation), trends: z.array(Trend),
  searches: z.array(z.object({ phrase: z.string(), platform: z.string(), sourceId: z.string(), why: z.string() })).default([]),
  evergreen: z.array(z.object({ id: z.string(), principle: z.string(), basis: z.string(), url: z.string().nullable() })),
  why: z.array(z.object({ choice: z.string(), because: z.string(), trendId: z.string().optional(), evergreenId: z.string().optional() })).default([]),
  limitations: z.array(z.string()),
});
export type ResearchSnapshot = z.infer<typeof ResearchSnapshot>;
