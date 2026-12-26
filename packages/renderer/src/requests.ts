import { framesToSec, mapTime, sourceTimeAt, type Capture, type Clip, type PlaneSource, type Project, type VideoClip, type Rational } from '@cut/core';
import type { FrameRequest } from './types.ts';

export function requestKey(r: FrameRequest): string {
  switch (r.type) {
    case 'video': return `v:${r.assetId}:${r.sec.toFixed(4)}`;
    case 'image': return `i:${r.assetId}`;
    case 'capture': return `c:${r.captureId}:${r.frame}`;
    case 'layer': return `l:${r.captureId}:${r.layerId}`;
  }
}

/** Index of the captured state on screen at source second `t`. */
export function captureFrameAt(c: Capture, t: number): number {
  let lo = 0, hi = c.frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    // A small tolerance keeps a state that begins exactly on a video frame from slipping to the next one.
    if (c.frames[mid].t <= t + 1e-4) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The source second a video clip shows, kept inside the file so a clip trimmed to the very end still has a picture. */
export function videoSecond(p: Project, clip: VideoClip, f: number, fps: Rational): number {
  const sec = sourceTimeAt(clip, f, fps);
  const info = p.assets[clip.assetId]?.video;
  if (!info) return Math.max(0, sec);
  return Math.min(Math.max(0, info.durationSec - 0.5 / Math.max(1, info.fps)), Math.max(0, sec));
}

const isPicture = (p: Project, id: string): boolean => p.assets[id]?.kind === 'image';

export function planeRequest(p: Project, s: PlaneSource, f: number, fps: Rational): FrameRequest | null {
  switch (s.type) {
    case 'asset': return isPicture(p, s.assetId) ? { type: 'image', assetId: s.assetId } : { type: 'video', assetId: s.assetId, sec: Math.max(0, s.sourceIn + framesToSec(f, fps)) };
    case 'capture': { const c = p.captures[s.captureId]; return c?.frames.length ? { type: 'capture', captureId: s.captureId, frame: captureFrameAt(c, mapTime(s.timeMap, f)) } : null; }
    case 'layer': return { type: 'layer', captureId: s.captureId, layerId: s.layerId };
    default: return null;
  }
}

/** Clip matte sources are drawn even when the clip itself is switched off, so they are needed too. */
function matteSources(clips: Clip[]): Set<string> {
  const ids = new Set<string>();
  for (const c of clips) if ('mask' in c && c.mask?.type === 'clip' && c.mask.clipId) ids.add(c.mask.clipId);
  return ids;
}

/** Every picture `renderFrame` will ask the host for at this frame, without duplicates. */
export function collectRequests(p: Project, seqId: string, frame: number): FrameRequest[] {
  const out = new Map<string, FrameRequest>();
  const add = (r: FrameRequest | null) => { if (r) out.set(requestKey(r), r); };
  const visit = (id: string, at: number, depth: number) => {
    const seq = p.sequences[id];
    if (!seq || depth > 8 || at < 0 || at >= seq.duration) return;
    const visual = seq.tracks.filter((t) => t.kind === 'visual');
    const active = visual.flatMap((t) => t.clips).filter((c) => at >= c.start && at < c.start + c.duration);
    const mattes = matteSources(active);
    for (const t of visual) for (const c of t.clips) {
      if (at < c.start || at >= c.start + c.duration) continue;
      if ((t.hidden || !c.enabled) && !mattes.has(c.id)) continue;
      const f = at - c.start;
      if ('effects' in c) for (const e of [...c.effects, ...(c.graph?.nodes ?? [])]) if (typeof e.params.assetId === 'string' && isPicture(p, e.params.assetId)) add({ type: 'image', assetId: e.params.assetId });
      switch (c.kind) {
        case 'video': add(isPicture(p, c.assetId) ? { type: 'image', assetId: c.assetId } : { type: 'video', assetId: c.assetId, sec: videoSecond(p, c, f, seq.fps) }); break;
        case 'image': add({ type: 'image', assetId: c.assetId }); break;
        case 'capture': { const cap = p.captures[c.captureId]; if (cap?.frames.length) add({ type: 'capture', captureId: c.captureId, frame: captureFrameAt(cap, mapTime(c.timeMap, f)) }); break; }
        case 'sequence': visit(c.sequenceId, c.sourceIn + f, depth + 1); break;
        case 'scene3d': for (const pl of c.planes) { add(planeRequest(p, pl.source, f, seq.fps)); if (pl.source.type === 'sequence') visit(pl.source.sequenceId, f, depth + 1); } break;
        default: break;
      }
    }
  };
  visit(seqId, frame, 0);
  return [...out.values()];
}
