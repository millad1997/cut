import { createProject, makeSequence, makeTrack, TextStyle, type Asset, type AudioClip, type CaptionClip, type CaptureClip, type Clip, type Project, type SequenceClip, type ShapeClip, type SynthClip, type TextClip, type VideoClip } from '@cut/core';

let n = 0;
const id = (p: string) => `${p}_t${(n++).toString(36)}`;
const base = (start: number, duration: number) => ({ id: id('clip'), name: '', start, duration, locked: false, enabled: true });
const visual = (w: number, h: number) => ({ transform: { x: w / 2, y: h / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1 }, blend: 'normal' as const, effects: [] });

export const video = (assetId: string, start: number, duration: number, w: number, h: number, o: Partial<VideoClip> = {}): VideoClip => ({ ...base(start, duration), ...visual(w, h), kind: 'video', assetId, sourceIn: 0, speed: 1, box: [w, h], fit: 'cover', ...o });
export const sound = (assetId: string, start: number, duration: number, o: Partial<AudioClip> = {}): AudioClip => ({ ...base(start, duration), kind: 'audio', assetId, sourceIn: 0, speed: 1, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'source', fx: [], clean: false, channel: 'both', ...o });
export const synth = (generator: SynthClip['generator'], start: number, duration: number, o: Partial<SynthClip> = {}): SynthClip => ({ ...base(start, duration), kind: 'synth', generator, params: {}, seed: 1, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'sfx', fx: [], ...o });
export const shape = (start: number, duration: number, w: number, h: number, fill: string, o: Partial<ShapeClip> = {}): ShapeClip => ({ ...base(start, duration), ...visual(w, h), kind: 'shape', shape: 'rect', box: [w, h], fill, radius: 0, ...o });
export const text = (value: string, start: number, duration: number, w: number, h: number, o: Partial<TextClip> = {}): TextClip => ({ ...base(start, duration), ...visual(w, h), kind: 'text', text: value, style: TextStyle.parse({ family: 'Inter', size: Math.round(w / 9), weight: 800 }), maxWidth: w * 0.85, spans: [], role: 'hook', ...o });
export const caption = (value: string, start: number, duration: number): CaptionClip => ({ ...base(start, duration), kind: 'caption', text: value, words: [] });
export const nested = (sequenceId: string, start: number, duration: number, w: number, h: number): SequenceClip => ({ ...base(start, duration), ...visual(w, h), kind: 'sequence', sequenceId, sourceIn: 0, box: [w, h] });

/** One sequence `main` from visual, caption and audio clips. */
export function project(o: { width: number; height: number; duration: number; fps?: { num: number; den: number }; assets?: Asset[]; visual?: Clip[][]; captions?: Clip[]; audio?: Clip[][] }): Project {
  const p = createProject('Test', {}, 'prj_test');
  for (const a of o.assets ?? []) p.assets[a.id] = a;
  const captionStyle = TextStyle.parse({ family: 'Inter', size: Math.round(o.width / 16), weight: 700, stroke: { color: '#000000', width: 6 } });
  p.sequences.main = makeSequence({
    id: 'main', name: 'Main', width: o.width, height: o.height, duration: o.duration, fps: o.fps, background: '#101418',
    tracks: [...(o.visual ?? []).map((c, i) => makeTrack('visual', `V${i + 1}`, c)), ...(o.captions ? [makeTrack('caption', 'Captions', o.captions, { captionStyle, captionY: Math.round(o.height * 0.75), lang: 'en' })] : []), ...(o.audio ?? []).map((c, i) => makeTrack('audio', `A${i + 1}`, c))],
  });
  return p;
}

export const captured = (captureId: string, start: number, duration: number, w: number, h: number, o: Partial<CaptureClip> = {}): CaptureClip => ({ ...base(start, duration), ...visual(w, h), kind: 'capture', captureId, timeMap: [{ f: 0, s: 0 }, { f: duration, s: duration / 30 }], box: [w, h], view: [195, 422, 390], pointer: { style: 'none', color: '#ffffff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [], ...o });
