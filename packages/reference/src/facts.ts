/** Looks at the user's own footage where a cut uses it, so colour and framing start from what is really there. */
import { join } from 'node:path';
import { sourceTimeAt, type Asset, type Cut, type Project, type Rect, type Sequence, type VideoClip } from '@cut/core';
import { findFaces, resolveFile } from '@cut/media';
import { readFile } from 'node:fs/promises';
import type { Facts } from './apply.ts';
import { tonePixels } from './measure.ts';

/** `cut` may be one that is not in the project yet, as long as its timelines are. */
export async function gatherFacts(p: Project, projectDir: string, cut: Cut | undefined, o: { colour: boolean; faces: boolean; signal?: AbortSignal; onProgress?(done: number): void }): Promise<Facts & { problems: string[] }> {
  const out: Facts & { problems: string[] } = { pixels: {}, faces: {}, problems: [] };
  if (!cut) return out;
  const clips = sequencesOf(p, cut).flatMap((s) => s.tracks.flatMap((t) => t.clips.filter((c): c is VideoClip => c.kind === 'video').map((c) => ({ c, s })))), byAsset = new Map<string, typeof clips>();
  for (const x of clips) byAsset.set(x.c.assetId, [...(byAsset.get(x.c.assetId) ?? []), x]);
  let done = 0;
  for (const [id, uses] of byAsset) {
    o.signal?.throwIfAborted();
    const a = p.assets[id];
    if (!a?.video) continue;
    const file = a.derived.proxy ? join(projectDir, a.derived.proxy) : resolveFile(a.file, projectDir), spans = uses.map(({ c, s }) => [sourceTimeAt(c, 0, s.fps), sourceTimeAt(c, c.duration - 1, s.fps)] as [number, number]).map(([x, y]): [number, number] => [Math.min(x, y), Math.max(x, y)]);
    try {
      if (o.colour) { const px: Uint8ClampedArray[] = []; for (const sp of spread(spans, 5)) px.push(await tonePixels(file, sp, { w: a.video.width, h: a.video.height, signal: o.signal })); out.pixels![id] = thinned(px, 900); }
      if (o.faces) { const known = (await savedFaces(a, projectDir)) ?? (await facesIn(file, a.video.durationSec, o.signal)); uses.forEach(({ c }, i) => { const f = faceDuring(known, spans[i]); if (f) out.faces![c.id] = f; }); }
    } catch (e) { if (o.signal?.aborted) throw e; out.problems.push(`“${a.name}” could not be looked at, so its shots keep the general settings.`); }
    o.onProgress?.(++done / byAsset.size);
  }
  return out;
}
type Seen = { t: number; faces: { box: Rect; score: number }[] }[];
/** Faces the footage studio already found. */
async function savedFaces(a: Asset, dir: string): Promise<Seen | null> {
  if (!a.derived.analysis) return null;
  const raw = await readFile(join(dir, a.derived.analysis), 'utf8').then((x) => JSON.parse(x) as { faces?: { faces?: Seen; skipped?: string } }).catch(() => null);
  return raw?.faces?.faces?.length && !raw.faces.skipped ? raw.faces.faces : null;
}
async function facesIn(file: string, seconds: number, signal?: AbortSignal): Promise<Seen> { const r = await findFaces(file, seconds, { signal, perSecond: seconds > 300 ? 0.5 : 1 }); return r.faces as Seen; }
/** The middle of the largest face's boxes while a clip is on screen. */
function faceDuring(seen: Seen, [a, b]: [number, number]): Rect | null {
  const boxes = seen.filter((s) => s.t >= a - 0.3 && s.t <= b + 0.3).map((s) => s.faces.filter((f) => f.score > 0.55).sort((x, y) => y.box[3] - x.box[3])[0]?.box).filter((x): x is Rect => !!x);
  if (!boxes.length) return null;
  const mid = (i: number) => boxes.map((q) => q[i]).sort((x, y) => x - y)[Math.floor(boxes.length / 2)];
  return [mid(0), mid(1), mid(2), mid(3)];
}
function sequencesOf(p: Project, cut: Cut): Sequence[] { const main = p.sequences[cut.sequenceId], ids = new Set<string>(), visit = (s?: Sequence) => { if (!s || ids.has(s.id)) return; ids.add(s.id); for (const v of s.openings?.variants ?? []) visit(p.sequences[v.sequenceId]); for (const t of s.tracks) for (const c of t.clips) if (c.kind === 'sequence') visit(p.sequences[c.sequenceId]); }; visit(main); return [...ids].map((i) => p.sequences[i]); }
const spread = <T,>(v: T[], n: number): T[] => (v.length <= n ? v : Array.from({ length: n }, (_, i) => v[Math.floor((i * v.length) / n)]));
/** One even sample out of several, so a long clip does not drown a short one. */
function thinned(list: Uint8ClampedArray[], most: number): Uint8ClampedArray { const out: number[] = [], each = Math.floor(most / Math.max(1, list.length)); for (const px of list) { const n = px.length / 4, step = Math.max(1, n / each); for (let i = 0; i < n; i += step) { const k = Math.floor(i) * 4; out.push(px[k], px[k + 1], px[k + 2], 255); } } return Uint8ClampedArray.from(out); }
