import { collectDeps, hashJson, type Project, type Sequence } from '@cut/core';
import type { CreativeVersion } from './types.ts';

/** Bookkeeping that changes nothing the viewer sees or hears. */
export const NOT_CONTENT = new Set(['id', 'name', 'locked', 'linkId', 'evidenceId', 'beat', 'height']);

const strip = (o: unknown, swap: (id: string) => string): unknown => {
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map((x) => strip(x, swap));
  return Object.fromEntries(Object.entries(o).filter(([k]) => !NOT_CONTENT.has(k)).map(([k, v]) => [k, k === 'sequenceId' ? swap(v as string) : strip(v, swap)]));
};

/** Hash of what a sequence shows and plays, independent of ids and names. Nested sequences count by their content. */
export function contentHash(p: Project, seqId: string, o: { withoutOpening?: boolean } = {}, depth = 0): string {
  const s: Sequence | undefined = p.sequences[seqId];
  if (!s || depth > 8) return 'missing';
  const opening = o.withoutOpening ? s.openings?.clipId : undefined;
  const clips = (t: Sequence['tracks'][number]) => t.clips.map((c) => (c.id === opening ? { kind: 'opening', start: c.start, duration: c.duration } : strip({ ...c, color: undefined }, (id) => contentHash(p, id, {}, depth + 1))));
  return hashJson({ w: s.width, h: s.height, fps: s.fps, d: s.duration, bg: s.background, buses: s.buses, master: s.master, tracks: s.tracks.map((t) => ({ ...(strip({ ...t, clips: undefined, locked: undefined }, String) as object), clips: clips(t) })) });
}

/** Identifies exactly what was posted, so results stay attached to the right edit after the project moves on. */
export function creativeVersion(p: Project, seqId: string): CreativeVersion {
  const s = p.sequences[seqId];
  if (!s) throw new Error('That cut’s timeline is missing from the project.');
  const deps = collectDeps(p, seqId);
  // A recaptured page or relinked file is a different picture even when the timeline is unchanged.
  const sources = [[...deps.assets].sort().map((a) => p.assets[a]?.file.hash ?? a), [...deps.captures].sort().map((c) => p.captures[c]?.frames.map((f) => f.hash) ?? c)];
  const active = s.openings?.variants.find((v) => v.id === s.openings!.active) ?? null;
  return { sequenceId: seqId, hash: hashJson([contentHash(p, seqId), sources]), bodyHash: contentHash(p, seqId, { withoutOpening: true }), openingVariantId: active?.id ?? null, openingLabel: active?.label ?? null };
}
