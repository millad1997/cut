/** New clips with sensible defaults for the sequence they go into. */
import { captionClips, framesToSec, mustFindClip, newId, secToFrames, type Asset, type Capture, type Clip, type ImageClip, type Project, type Sequence, type SynthClip, type TextStyle, type Transform } from '@cut/core';
import { freeTrack, place } from './timeline.ts';
import { sourceClips } from './words.ts';

const centre = (s: Sequence): Transform => ({ x: s.width / 2, y: s.height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 });
const visual = (s: Sequence, name: string, start: number, duration: number) => ({ id: newId('clip'), name, start, duration, locked: false, enabled: true, transform: centre(s), blend: 'normal' as const, effects: [] });
const secs = (s: Sequence, n: number): number => Math.max(1, secToFrames(n, s.fps));

/** Type that matches what is already on screen: the look of the cut's own text, or a plain bold line. */
export function textStyleFor(p: Project, s: Sequence): TextStyle {
  const near = [s, ...Object.values(p.sequences)].flatMap((x) => x.tracks).flatMap((t) => t.clips).find((c) => c.kind === 'text');
  if (near?.kind === 'text') return JSON.parse(JSON.stringify(near.style)) as TextStyle;
  return { family: 'Inter', weight: 800, italic: false, size: Math.round(Math.min(s.width, s.height) * 0.085), lineHeight: 1.08, tracking: -0.02, color: '#ffffff', align: 'center', uppercase: false };
}
export function insertText(p: Project, s: Sequence, at: number): string {
  const d = secs(s, 2), clip: Clip = { ...visual(s, '', at, d), kind: 'text', text: 'Your text', style: textStyleFor(p, s), maxWidth: Math.round(s.width * 0.82), spans: [], role: 'body', transform: { ...centre(s), y: Math.round(s.height * 0.3) } };
  place(s, [{ trackId: freeTrack(s, 'visual', 'Text', at, at + d).id, clip }], 'overwrite');
  return clip.id;
}
export function insertShape(s: Sequence, at: number, shape: 'rect' | 'ellipse' | 'arrow' | 'line'): string {
  const d = secs(s, 2), w = Math.round(s.width * 0.5), line = shape === 'arrow' || shape === 'line';
  const clip: Clip = { ...visual(s, '', at, d), kind: 'shape', shape, box: [w, line ? Math.round(w * 0.3) : Math.round(w * 0.5)], radius: 0, ...(line ? { stroke: { color: '#ffffff', width: Math.round(s.width * 0.012), cap: 'round' as const } } : { fill: '#ffffff' }) };
  place(s, [{ trackId: freeTrack(s, 'visual', 'Shapes', at, at + d).id, clip }], 'overwrite');
  return clip.id;
}
export function insertAdjustment(s: Sequence, at: number): string {
  const d = secs(s, 2), clip: Clip = { ...visual(s, 'Adjustment', at, d), kind: 'adjustment', box: [s.width, s.height], effects: [{ id: newId('fx'), type: 'color', enabled: true, params: {} }] };
  place(s, [{ trackId: freeTrack(s, 'visual', 'Adjustment', at, at + d).id, clip }], 'overwrite');
  return clip.id;
}
/** Pushing everything aside means the new clip belongs in line with the main shots, on the track that holds most of them. */
function trackFor(s: Sequence, kind: 'visual' | 'audio', name: string, from: number, to: number, mode: 'overwrite' | 'ripple'): string {
  const shots = (t: Sequence['tracks'][number]) => t.clips.filter((c) => c.kind === 'video' || c.kind === 'capture' || c.kind === 'audio').length;
  const main = mode === 'ripple' && s.tracks.filter((t) => t.kind === kind && !t.locked && shots(t)).sort((a, b) => shots(b) - shots(a))[0];
  return main ? main.id : freeTrack(s, kind, name, from, to).id;
}
export function insertAsset(p: Project, s: Sequence, asset: Asset, at: number, mode: 'overwrite' | 'ripple', sourceIn = 0): string {
  if (asset.kind === 'image') {
    const d = secs(s, 3), clip: ImageClip = { ...visual(s, asset.name, at, d), kind: 'image', assetId: asset.id, box: [s.width, s.height], fit: 'cover' };
    place(s, [{ trackId: trackFor(s, 'visual', asset.name, at, at + d, mode), clip }], mode);
    return clip.id;
  }
  const whole = asset.video?.durationSec ?? asset.audio?.durationSec ?? 0, d = Math.max(1, Math.floor(Math.max(0, whole - sourceIn) * (s.fps.num / s.fps.den) + 1e-6));
  const items = sourceClips(p, s, asset.id, at, sourceIn, d, (kind) => trackFor(s, kind, asset.name, at, at + d, mode));
  place(s, items, mode);
  return items[0].clip.id;
}
export function insertCapture(s: Sequence, cap: Capture, at: number, mode: 'overwrite' | 'ripple'): string {
  const d = secs(s, Math.max(1, cap.durationSec)), phone = cap.viewport.mobile, tall = s.height > s.width;
  const width = phone ? Math.round(tall ? s.width * 0.7 : (s.height * 0.86 * cap.viewport.width) / cap.viewport.height) : Math.round(s.width * 0.9);
  const box: [number, number] = [width, Math.round((width * cap.viewport.height) / cap.viewport.width)];
  const clip: Clip = {
    ...visual(s, cap.name, at, d), kind: 'capture', captureId: cap.id, box, timeMap: [{ f: 0, s: 0 }, { f: d, s: framesToSec(d, s.fps) }],
    view: [cap.viewport.width / 2, cap.viewport.height / 2, cap.viewport.width], pointer: { style: phone ? 'touch' : 'arrow', color: '#ffffff', size: 1, travel: 12 }, device: phone ? 'phone' : 'browser', radius: 0, highlights: [],
  };
  place(s, [{ trackId: trackFor(s, 'visual', 'Website', at, at + d, mode), clip }], mode);
  return clip.id;
}
/** Effects land on the playhead; a bed fills the cut, or what follows the point it was dropped on. */
export function insertSound(s: Sequence, at: number, generator: SynthClip['generator'], name: string, params: SynthClip['params'] = {}, dropped = false): string {
  const long = generator === 'bed' || generator === 'room', start = long && !(dropped && at < s.duration - 1) ? 0 : at;
  const d = long ? s.duration - start : secs(s, { whoosh: 0.6, riser: 1.5, impact: 1.2, shimmer: 1.4, success: 0.8, error: 0.6, 'sub-drop': 1.2 }[generator as string] ?? 0.25);
  const bus = generator === 'bed' ? 'music' : 'sfx';
  const clip: SynthClip = { id: newId('clip'), kind: 'synth', name, start, duration: d, locked: false, enabled: true, gain: generator === 'bed' ? -8 : 0, pan: 0, fadeIn: 0, fadeOut: generator === 'bed' ? secs(s, 0.6) : 0, bus, fx: [], generator, params, seed: 1 + (at % 97) };
  const alike = (t: Sequence['tracks'][number]) => t.clips.length > 0 && t.clips.every((c) => 'bus' in c && c.bus === bus);
  place(s, [{ trackId: freeTrack(s, 'audio', long ? (generator === 'bed' ? 'Music' : 'Room tone') : 'Effects', start, start + d, alike).id, clip }], 'overwrite');
  return clip.id;
}
export function insertCaption(s: Sequence, at: number): string {
  const [clip] = captionClips([{ t0: framesToSec(at, s.fps), t1: framesToSec(at, s.fps) + 1.5, text: 'New subtitle' }], s.fps);
  clip.start = at;
  place(s, [{ trackId: freeTrack(s, 'caption', 'Captions', at, at + clip.duration).id, clip }], 'overwrite');
  return clip.id;
}
/** Puts what `make` adds on the track it was dropped on, when that track can hold it. Its sound still finds a place of its own. */
export function onLane(s: Sequence, lane: string | null, make: () => string): string {
  const before = new Set(s.tracks.map((t) => t.id)), id = make(), { track, clip } = mustFindClip(s, id), dest = s.tracks.find((t) => t.id === lane);
  if (!dest || dest === track || dest.kind !== track.kind) return id;
  track.clips.splice(track.clips.indexOf(clip), 1);
  if (!track.clips.length && !before.has(track.id)) s.tracks.splice(s.tracks.indexOf(track), 1);
  place(s, [{ trackId: dest.id, clip }], 'overwrite');
  return id;
}
