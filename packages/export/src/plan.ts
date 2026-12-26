import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { clipEnd, collectDeps, fpsNumber, getSequence, hashJson, stableStringify, walk, type Anim, type Asset, type Clip, type Project, type Rational, type RenderSettings, type SequenceClip, type VideoClip } from '@cut/core';
import { fingerprintFile, MediaError, REPLACED, resolveFile, wasReplaced } from '@cut/media';
import { RENDERER_VERSION } from '@cut/renderer';
import { canvasVersion, codeStamp } from './engine.ts';
import type { Format } from './formats.ts';

const CHUNK_SEC = 1.5;

export interface Chunk { index: number; /** Output frames, end exclusive. */ from: number; to: number; key: string }
export interface SourceFile { path: string; width: number; height: number }
export interface RenderPlan {
  sequenceId: string; width: number; height: number; scale: number; fps: Rational;
  /** First sequence frame, and sequence frames per output frame. */
  start: number; step: number;
  /** Output frames. */
  frames: number;
  captions: RenderSettings['captions']; transparent: boolean;
  chunks: Chunk[];
  /** Video files to decode, with the size they are needed at. */
  sources: Record<string, SourceFile>;
}

/** Sequence frame (possibly between two frames, when exporting at a higher rate) shown by output frame `n`. */
export const sequenceFrame = (p: Pick<RenderPlan, 'start' | 'step'>, n: number): number => {
  const f = p.start + n * p.step, r = Math.round(f);
  return Math.abs(f - r) < 1e-6 ? r : f;
};

export function outputFps(seqFps: Rational, wanted: number | undefined): Rational {
  if (!wanted || Math.abs(wanted - fpsNumber(seqFps)) < 0.001) return seqFps;
  if (!(wanted >= 1 && wanted <= 120)) throw new MediaError(`${wanted} frames per second is not possible. Choose between 1 and 120.`);
  for (const nominal of [24, 30, 60, 120]) if (Math.abs(wanted - (nominal * 1000) / 1001) < 0.005) return { num: nominal * 1000, den: 1001 };
  return Number.isInteger(wanted) ? { num: wanted, den: 1 } : { num: Math.round(wanted * 1000), den: 1000 };
}

/** Splits `frames` so that every `marks` value is a boundary. Counting restarts at each mark, so changing the length only moves the last boundary. */
export function splitFrames(frames: number, size: number, marks: number[] = []): [number, number][] {
  const out: [number, number][] = [];
  const stops = [...new Set(marks.filter((m) => m > 0 && m < frames))].sort((a, b) => a - b).concat(frames);
  let at = 0;
  for (const stop of stops) {
    while (at < stop) {
      let end = Math.min(stop, at + size);
      // A tiny leftover would waste an encoder start; add it to the chunk before.
      if (stop - end < size / 4) end = stop;
      out.push([at, end]);
      at = end;
    }
  }
  return out;
}

const NATIVE_STEPS = [1, 0.75, 0.5, 0.375, 0.25, 0.1875, 0.125];
const isKeyed = (a: unknown): a is { keys: { v: number | number[] }[] } => typeof a === 'object' && a !== null && !Array.isArray(a) && 'keys' in a;
/** Largest (or smallest) value an animated number can take; null when it is an expression. */
function extreme(a: Anim<any> | undefined, pick: (v: any) => number, how: (...n: number[]) => number, fallback: number): number | null {
  if (a === undefined) return fallback;
  if (isKeyed(a)) return how(...a.keys.map((k) => pick(k.v)));
  if (typeof a === 'object' && !Array.isArray(a)) return null;
  return pick(a);
}

/**
 * The size each video has to be decoded at: big enough for its closest zoom anywhere in this sequence (and in every opening),
 * never more than native. Sizes come in steps so that a small zoom change does not invalidate finished chunks.
 */
export function decodeScales(p: Project, seqId: string, scale: number): Record<string, number> {
  const need: Record<string, number> = {};
  const raise = (id: string, k: number) => { need[id] = Math.max(need[id] ?? 0, k); };
  const visit = (id: string, zoom: number, depth: number) => {
    const seq = getSequence(p, id);
    if (depth > 8) return;
    for (const t of seq.tracks) for (const c of t.clips) {
      if (!c.enabled) continue;
      const grow = 'transform' in c ? extreme(c.transform.scale, (v) => Math.abs(v), Math.max, 1) : 1;
      if (c.kind === 'video') raise(c.assetId, grow === null ? 1 : zoom * grow * pictureScale(p.assets[c.assetId], c));
      else if (c.kind === 'sequence') { const n = p.sequences[c.sequenceId]; if (n) visit(c.sequenceId, (grow ?? 2) * zoom * Math.max(c.box[0] / n.width, c.box[1] / n.height), depth + 1); }
      else if (c.kind === 'scene3d') for (const pl of c.planes) {
        if (pl.source.type === 'asset') raise(pl.source.assetId, 1);
        if (pl.source.type === 'sequence') visit(pl.source.sequenceId, Math.max(1, zoom), depth + 1);
      }
    }
    seq.openings?.variants.forEach((v) => { if (p.sequences[v.sequenceId]) visit(v.sequenceId, zoom, depth + 1); });
  };
  visit(seqId, scale, 0);
  for (const id of Object.keys(need)) need[id] = [...NATIVE_STEPS].reverse().find((s) => s >= need[id] * 0.98) ?? 1;
  return need;
}
function pictureScale(a: Asset | undefined, c: VideoClip): number {
  if (!a?.video) return 1;
  const cw = extreme(c.crop, (v: number[]) => v[2], Math.min, 1), ch = extreme(c.crop, (v: number[]) => v[3], Math.min, 1);
  if (cw === null || ch === null) return 1;
  const kx = c.box[0] / (Math.max(0.01, cw) * a.video.width), ky = c.box[1] / (Math.max(0.01, ch) * a.video.height);
  return c.fit === 'contain' ? Math.min(kx, ky) : Math.max(kx, ky);
}

/**
 * The same timeline without its backdrop, for a see-through export: the plain colour or pattern that fills the frame behind everything
 * else. Nested timelines that fill the frame, such as openings, bring one of their own.
 */
export function seeThrough(p: Project, seqId: string): Project {
  const sequences = { ...p.sequences }, still = (v: unknown): v is number => typeof v === 'number';
  const visit = (id: string, depth: number) => {
    const s = p.sequences[id];
    if (!s || depth > 8) return;
    const fills = (c: Clip): boolean => {
      if (!('box' in c) || !('transform' in c)) return false;
      const { x, y, scale, rotation, anchor } = c.transform, [w, h] = c.box;
      if (!still(x) || !still(y) || !still(scale) || rotation !== 0) return false;
      const left = x - anchor[0] * w * scale, top = y - anchor[1] * h * scale;
      return left <= 0.5 && top <= 0.5 && left + w * scale >= s.width - 0.5 && top + h * scale >= s.height - 0.5;
    };
    const lowest = s.tracks.find((t) => t.kind === 'visual' && !t.hidden && t.clips.length);
    sequences[id] = { ...s, background: 'transparent', tracks: s.tracks.map((t) => (t === lowest ? { ...t, clips: t.clips.filter((c) => c.kind !== 'texture' || !fills(c)) } : t)) };
    for (const t of s.tracks) for (const c of t.clips) if (c.kind === 'sequence' && fills(c)) visit(c.sequenceId, depth + 1);
  };
  visit(seqId, 0);
  return { ...p, sequences };
}

const overlaps = (c: Clip, from: number, to: number) => c.start < to && clipEnd(c) > from;

/** Everything in a sequence that can affect the picture between two frames, as plain data. */
function describe(p: Project, seqId: string, from: number, to: number, assets: Set<string>, captures: Set<string>, depth = 0): unknown {
  if (depth > 8) return null;
  const seq = p.sequences[seqId];
  if (!seq) return null;
  const nested: unknown[] = [];
  const all = seq.tracks.flatMap((t) => t.clips);
  const tracks = seq.tracks.filter((t) => t.kind !== 'audio').map((t) => {
    const seen = t.clips.filter((c) => overlaps(c, from, to));
    const mattes = seen.flatMap((c) => ('mask' in c && c.mask?.clipId ? all.filter((m) => m.id === c.mask!.clipId) : []));
    for (const c of [...seen, ...mattes]) {
      if ('assetId' in c) assets.add(c.assetId);
      if (c.kind === 'capture') captures.add(c.captureId);
      if ('effects' in c) for (const e of [...c.effects, ...(c.graph?.nodes ?? [])]) if (typeof e.params.assetId === 'string') assets.add(e.params.assetId);
      const a = Math.max(from, c.start) - c.start, b = Math.min(to, clipEnd(c)) - c.start;
      if (c.kind === 'sequence') nested.push(describe(p, (c as SequenceClip).sequenceId, c.sourceIn + a, c.sourceIn + b, assets, captures, depth + 1));
      if (c.kind === 'scene3d') for (const pl of c.planes) {
        if (pl.source.type === 'asset') assets.add(pl.source.assetId);
        if (pl.source.type === 'capture' || pl.source.type === 'layer') captures.add(pl.source.captureId);
        if (pl.source.type === 'sequence') nested.push(describe(p, pl.source.sequenceId, a, b, assets, captures, depth + 1));
      }
    }
    const { id: _id, name: _name, clips: _clips, locked: _l, height: _h, muted: _m, solo: _s, ...look } = t;
    // How a clip leaves depends on what overlaps it later, even when that clip is outside this range.
    const partners = t.clips.filter((c) => !seen.includes(c) && seen.some((v) => overlaps(c, v.start, clipEnd(v)))).map((c) => ({ start: c.start, duration: c.duration, enabled: c.enabled, in: 'in' in c ? c.in : undefined, out: 'out' in c ? c.out : undefined }));
    // Names, notes and locks do not change pixels.
    return { ...look, partners, clips: [...seen, ...mattes].map(({ name: _n, locked: _k, linkId: _i, evidenceId: _e, beat: _b, color: _c, ...rest }) => rest) };
  });
  return { width: seq.width, height: seq.height, fps: seq.fps, background: seq.background, ends: Math.min(seq.duration, to), tracks, nested };
}

/**
 * Checks that every needed file is there and is the one the project was made from. The sound comes from a working copy, so a file that
 * was replaced since would put a new picture on an old sound: that is refused. `glance` is for a single picture on screen, which
 * shows the working copy then.
 */
export async function sourceHashes(p: Project, projectDir: string, ids: Iterable<string>, useProxy: boolean, glance = false): Promise<Record<string, { path: string; hash: string }>> {
  const out: Record<string, { path: string; hash: string }> = {}, missing: string[] = [], replaced: string[] = [];
  for (const id of ids) {
    const a = p.assets[id];
    if (!a) { missing.push(`an item that is no longer in the project (${id})`); continue; }
    const proxy = a.derived.proxy ? join(projectDir, a.derived.proxy) : null, other = !(useProxy && (proxy || a.kind === 'audio')) && await wasReplaced(a.file);
    if (other && !glance) replaced.push(`“${a.name}”`);
    if (a.kind === 'audio') continue;
    const original = resolveFile(a.file, projectDir);
    const path = (useProxy || a.kind === 'image' || other ? proxy : null) ?? original;
    const s = await stat(path).catch(() => null);
    if (!s) { missing.push(`“${a.name}” (${original})`); continue; }
    const unchanged = path === original && a.file.hash && a.file.size === s.size && a.file.mtimeMs === s.mtimeMs;
    out[id] = { path, hash: unchanged ? a.file.hash! : await fingerprintFile(path) };
  }
  if (missing.length) throw new MediaError(`This cut needs ${missing.length === 1 ? 'a file' : `${missing.length} files`} CUT cannot find: ${missing.join(', ')}.`, { hint: 'Reconnect the disk or relink the file, then render again.' });
  if (replaced.length) throw new MediaError(`${replaced.length === 1 ? 'Another file has' : 'Other files have'} been saved under the name of ${replaced.join(', ')} since ${replaced.length === 1 ? 'it was' : 'they were'} added, so picture and sound would come from different versions.`, REPLACED);
  return out;
}

export async function planRender(o: { project: Project; projectDir: string; sequenceId: string; settings: RenderSettings }, format: Format): Promise<RenderPlan> {
  const { project: p, settings: s } = o, seq = getSequence(p, o.sequenceId);
  const fps = outputFps(seq.fps, s.fps);
  const [start, stop] = s.range ?? [0, seq.duration];
  if (!(start >= 0 && stop > start && stop <= seq.duration)) throw new MediaError(`The range ${start}–${stop} is outside this cut, which has ${seq.duration} frames.`);
  if (!(s.scale > 0 && s.scale <= 4)) throw new MediaError(`A size factor of ${s.scale} is not possible. Choose between 0.1 and 4.`);
  const even = (n: number) => Math.max(2, Math.round((n * s.scale) / 2) * 2);
  const width = even(seq.width), height = even(seq.height);
  if (Math.max(width, height) > 8192) throw new MediaError(`${width}×${height} is too large. The longest side can be up to 8192 pixels.`);
  const step = fpsNumber(seq.fps) / fpsNumber(fps);
  const frames = Math.max(1, Math.round((stop - start) / step));

  const deps = collectDeps(p, o.sequenceId);
  const captureHash = new Map<string, string>();
  for (const id of deps.captures) {
    const c = p.captures[id];
    if (!c) throw new MediaError(`This cut uses a website shot that is no longer in the project (${id}).`, { hint: 'Film the site again, or remove that clip.' });
    captureHash.set(id, hashJson({ viewport: c.viewport, frames: c.frames, anchors: c.anchors, events: c.events, layers: c.layers }));
  }
  const files = await sourceHashes(p, o.projectDir, deps.assets, s.quality === 'draft');
  const scales = decodeScales(p, o.sequenceId, s.scale);
  const sources: Record<string, SourceFile> = {};
  for (const [id, f] of Object.entries(files)) {
    const a = p.assets[id];
    const k = scales[id] ?? 1;
    sources[id] = { path: f.path, width: a.video ? Math.max(2, Math.round(a.video.width * k)) : 0, height: a.video ? Math.max(2, Math.round(a.video.height * k)) : 0 };
  }

  // The body must not change when another opening is chosen, so the handoff is always a boundary.
  const marks = seq.openings ? [Math.ceil((seq.openings.handoff - start) / step - 1e-6)] : [];
  const look = { engine: [codeStamp(['@cut/renderer', '@cut/export']), canvasVersion()], width, height, fps, step, captions: s.captions, alpha: s.alpha, encode: [format.chunkExt, format.pixelFormat, ...format.chunkArgs], seed: p.seed };
  const chunks = splitFrames(frames, Math.max(8, Math.round(fpsNumber(fps) * CHUNK_SEC)), marks).map(([from, to], index): Chunk => {
    const assets = new Set<string>(), captures = new Set<string>();
    const a = start + from * step, b = start + to * step;
    const content = describe(p, o.sequenceId, Math.floor(a), Math.ceil(b), assets, captures);
    const used = [...assets].sort().map((id) => ({ id, kind: p.assets[id]?.kind, video: p.assets[id]?.video, image: p.assets[id]?.image, hash: files[id]?.hash, size: sources[id] && [sources[id].width, sources[id].height] }));
    const key = createHash('sha256').update(stableStringify({ look, at: a, count: to - from, content, used, shots: [...captures].sort().map((id) => captureHash.get(id)) })).digest('hex').slice(0, 40);
    return { index, from, to, key };
  });
  return { sequenceId: o.sequenceId, width, height, scale: s.scale, fps, start, step, frames, captions: s.captions, transparent: s.alpha, chunks, sources };
}

/**
 * Changes whenever anything that affects this sequence's picture or sound changes. Uses only the project file, so it is
 * cheap enough to compare against `ExportRecord.contentHash` every time a list of exports is shown.
 */
export function contentHash(p: Project, seqId: string): string {
  const d = collectDeps(p, seqId);
  const sequences = [...d.sequences].sort().map((id) => {
    const { name: _n, markers: _m, locks: _l, ...rest } = getSequence(p, id);
    return rest;
  });
  return hashJson({
    engine: RENDERER_VERSION, sequences,
    assets: [...d.assets].sort().map((id) => ({ id, hash: p.assets[id]?.file.hash ?? p.assets[id]?.file.mtimeMs, clean: p.assets[id]?.derived.audioClean })),
    captures: [...d.captures].sort().map((id) => p.captures[id]?.frames.map((f) => f.hash)),
  });
}

/** True when the sequence contains anything that makes sound. */
export function hasSound(p: Project, seqId: string): boolean {
  let any = false;
  walk(p, seqId, (c, t) => { if ((c.kind === 'audio' || c.kind === 'synth') && !t.muted) any = true; });
  return any;
}
