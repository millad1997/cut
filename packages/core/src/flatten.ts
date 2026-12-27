import type { AudioClip, CaptionClip, Clip, Project, Sequence, SequenceClip, SynthClip, Track } from './schema.ts';

export const clipEnd = (c: { start: number; duration: number }): number => c.start + c.duration;
export const isAudible = (c: Clip): c is AudioClip | SynthClip => c.kind === 'audio' || c.kind === 'synth';

export function getSequence(p: Project, id: string): Sequence {
  const s = p.sequences[id];
  if (!s) throw new Error(`Sequence ${id} is missing from the project.`);
  return s;
}
export function findClip(seq: Sequence, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of seq.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, clip: track.clips[index], index };
  }
  return null;
}
export function mustFindClip(seq: Sequence, clipId: string) {
  const r = findClip(seq, clipId);
  if (!r) throw new Error(`Clip ${clipId} is not on this timeline.`);
  return r;
}

/** Walks a sequence and everything nested in it. `offset` converts nested frames to root frames; [from,to) is the visible root range. */
export function walk(p: Project, seqId: string, visit: (c: Clip, track: Track, seq: Sequence, offset: number, from: number, to: number) => void, offset = 0, from = 0, to = Infinity, depth = 0): void {
  if (depth > 8) throw new Error('Sequences are nested too deeply (or contain themselves).');
  const seq = getSequence(p, seqId);
  const end = Math.min(to, offset + seq.duration);
  for (const track of seq.tracks) for (const c of track.clips) {
    if (!c.enabled) continue;
    const a = Math.max(from, offset + c.start), b = Math.min(end, offset + clipEnd(c));
    if (b <= a) continue;
    visit(c, track, seq, offset, a, b);
    if (c.kind === 'sequence') {
      const sc = c as SequenceClip;
      walk(p, sc.sequenceId, visit, offset + sc.start - sc.sourceIn, a, b, depth + 1);
    }
  }
}

export interface FlatAudio { clip: AudioClip | SynthClip; /** Root frame of clip-relative frame 0. */ origin: number; from: number; to: number; bus: string }
/** Every audible clip in root frames, with mute/solo applied per sequence. */
export function flattenAudio(p: Project, seqId: string): FlatAudio[] {
  const out: FlatAudio[] = [];
  walk(p, seqId, (c, track, seq, offset, from, to) => {
    if (!isAudible(c) || track.muted) return;
    if (seq.tracks.some((t) => t.solo && t.kind === 'audio') && !track.solo) return;
    out.push({ clip: c, origin: offset + c.start, from, to, bus: c.bus });
  });
  return out;
}

export interface FlatCaption { clip: CaptionClip; track: Track; from: number; to: number; origin: number }
export function flattenCaptions(p: Project, seqId: string, lang?: string): FlatCaption[] {
  const out: FlatCaption[] = [];
  walk(p, seqId, (c, track, _s, offset, from, to) => {
    if (c.kind === 'caption' && !track.hidden && (!lang || (track.lang ?? 'en') === lang)) out.push({ clip: c, track, from, to, origin: offset + c.start });
  });
  return out.sort((a, b) => a.from - b.from);
}

/** What any clip of these timelines refers to, switched off or not: everything that may not be taken out of the project. */
export function sourcesInUse(sequences: Iterable<Sequence>): { assets: Set<string>; captures: Set<string>; evidence: Set<string> } {
  const out = { assets: new Set<string>(), captures: new Set<string>(), evidence: new Set<string>() };
  for (const s of sequences) for (const t of s.tracks) for (const c of t.clips) {
    if (c.evidenceId) out.evidence.add(c.evidenceId);
    if ('assetId' in c) out.assets.add(c.assetId);
    if (c.kind === 'capture') out.captures.add(c.captureId);
    if (c.kind === 'scene3d') for (const { source } of c.planes) { if (source.type === 'asset') out.assets.add(source.assetId); if (source.type === 'capture' || source.type === 'layer') out.captures.add(source.captureId); }
    if ('effects' in c) for (const e of [...c.effects, ...(c.graph?.nodes ?? [])]) if (typeof e.params.assetId === 'string') out.assets.add(e.params.assetId);
  }
  return out;
}

export interface Deps { assets: Set<string>; captures: Set<string>; sequences: Set<string> }
/** Everything a sequence needs in order to render. */
export function collectDeps(p: Project, seqId: string): Deps {
  const d: Deps = { assets: new Set(), captures: new Set(), sequences: new Set([seqId]) };
  walk(p, seqId, (c) => {
    if ('assetId' in c) d.assets.add(c.assetId);
    if (c.kind === 'capture') d.captures.add(c.captureId);
    if (c.kind === 'sequence') d.sequences.add(c.sequenceId);
    if (c.kind === 'scene3d') for (const pl of c.planes) {
      if (pl.source.type === 'asset') d.assets.add(pl.source.assetId);
      if (pl.source.type === 'capture' || pl.source.type === 'layer') d.captures.add(pl.source.captureId);
      if (pl.source.type === 'sequence') { d.sequences.add(pl.source.sequenceId); const n = collectDeps(p, pl.source.sequenceId); n.assets.forEach((x) => d.assets.add(x)); n.captures.forEach((x) => d.captures.add(x)); n.sequences.forEach((x) => d.sequences.add(x)); }
    }
    if ('effects' in c) for (const e of c.effects) if (typeof e.params.assetId === 'string') d.assets.add(e.params.assetId);
  });
  return d;
}
