/** Looks at the user's own footage where a cut uses it, so colour and framing start from what is really there. */
import { join } from 'node:path';
import { evalKeys, sourceTimeAt, unmapTime, type Asset, type Cut, type Key, type Project, type Rational, type Rect, type Sequence, type Vec4, type VideoClip } from '@cut/core';
import { coverCrop } from '@cut/director';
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
      if (o.faces) {
        const known = (await savedFaces(a, projectDir)) ?? (await facesIn(file, a.video.durationSec, o.signal).catch((e) => { if (o.signal?.aborted) throw e; out.blind = true; out.problems.push(`CUT could not look for faces in “${a.name}” this time, so its shots keep their framing. Style the copy again to retry.`); return [] as Seen; }));
        uses.forEach(({ c, s }) => { const f = faceShown(known, c, a.video!, s.fps); if (f) out.faces![c.id] = f; });
      }
    } catch (e) { if (o.signal?.aborted) throw e; out.problems.push(`“${a.name}” could not be looked at, so its shots keep the general settings.`); }
    o.onProgress?.(++done / byAsset.size);
  }
  return out;
}
export type Seen = { t: number; faces: { box: Rect; score: number }[] }[];
/** Faces the footage studio already found. */
async function savedFaces(a: Asset, dir: string): Promise<Seen | null> {
  if (!a.derived.analysis) return null;
  const raw = await readFile(join(dir, a.derived.analysis), 'utf8').then((x) => JSON.parse(x) as { faces?: { faces?: Seen; skipped?: string } }).catch(() => null);
  return raw?.faces?.faces?.length && !raw.faces.skipped ? raw.faces.faces : null;
}
async function facesIn(file: string, seconds: number, signal?: AbortSignal): Promise<Seen> { const r = await findFaces(file, seconds, { signal, perSecond: seconds > 300 ? 0.5 : 1 }); if (r.skipped) throw new Error(r.skipped); return r.faces as Seen; }
/**
 * The face a clip shows: the largest one whose middle is inside the clip's own framing at that moment, and its usual place while the
 * clip lasts. In a wide shot of two people, the other person must not be mistaken for the one this shot is about.
 */
export function faceShown(seen: Seen, c: VideoClip, size: { width: number; height: number }, fps: Rational): Rect | null {
  const whole = c.crop === undefined ? (c.fit === 'cover' ? coverCrop(size, c.box) : ([0, 0, 1, 1] as Rect)) : null, keys = (c.crop as { keys?: Key<Vec4>[] } | undefined)?.keys, rate = fps.num / fps.den;
  const shown = (t: number): Rect | null => {
    if (whole) return whole;
    if (Array.isArray(c.crop)) return c.crop as Rect;
    if (!keys) return null;
    const f = c.timeMap ? (unmapTime(c.timeMap, t) ?? 0) : ((t - c.sourceIn) / c.speed) * rate;
    return evalKeys(keys, Math.min(c.duration, Math.max(0, f)), rate);
  };
  const [a, b] = [sourceTimeAt(c, 0, fps), sourceTimeAt(c, c.duration - 1, fps)].sort((x, y) => x - y), boxes: Rect[] = [];
  for (const s of seen) {
    if (s.t < a - 0.3 || s.t > b + 0.3) continue;
    const q = shown(s.t), inside = q && s.faces.filter(({ box, score }) => score > 0.55 && box[0] + box[2] / 2 > q[0] && box[0] + box[2] / 2 < q[0] + q[2] && box[1] + box[3] / 2 > q[1] && box[1] + box[3] / 2 < q[1] + q[3]).sort((x, y) => y.box[3] - x.box[3])[0];
    if (inside) boxes.push(inside.box);
  }
  if (!boxes.length) return null;
  const mid = (i: number) => boxes.map((q) => q[i]).sort((x, y) => x - y)[Math.floor(boxes.length / 2)];
  return [mid(0), mid(1), mid(2), mid(3)];
}
function sequencesOf(p: Project, cut: Cut): Sequence[] { const main = p.sequences[cut.sequenceId], ids = new Set<string>(), visit = (s?: Sequence) => { if (!s || ids.has(s.id)) return; ids.add(s.id); for (const v of s.openings?.variants ?? []) visit(p.sequences[v.sequenceId]); for (const t of s.tracks) for (const c of t.clips) if (c.kind === 'sequence') visit(p.sequences[c.sequenceId]); }; visit(main); return [...ids].map((i) => p.sequences[i]); }
const spread = <T,>(v: T[], n: number): T[] => (v.length <= n ? v : Array.from({ length: n }, (_, i) => v[Math.floor((i * v.length) / n)]));
/** One even sample out of several, so a long clip does not drown a short one. */
function thinned(list: Uint8ClampedArray[], most: number): Uint8ClampedArray { const out: number[] = [], each = Math.floor(most / Math.max(1, list.length)); for (const px of list) { const n = px.length / 4, step = Math.max(1, n / each); for (let i = 0; i < n; i += step) { const k = Math.floor(i) * 4; out.push(px[k], px[k + 1], px[k + 2], 255); } } return Uint8ClampedArray.from(out); }
