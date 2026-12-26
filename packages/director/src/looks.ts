/**
 * Looks: complete art directions, not colour themes. Each one decides where the picture sits, how type behaves, how shots
 * change, what the captions are and what you hear. Sizes are pixels on a 1080-wide canvas;
 * `layoutFor` scales them. Tracking is a fraction of the type size.
 */
import type { BrandKit, CaptureClip, Ease, Effect, SynthClip, TextAnim, TextStyle, TextureClip, Transition } from '@cut/core';
import { contrast, luminance, parseHex, readableOn } from './color.ts';

export type CaptionPreset = 'punchy' | 'standard' | 'subtitle';
export type Pace = 'calm' | 'even' | 'quick';
export type HookPlacement = 'top' | 'centre' | 'lower';
export type SoundName = SynthClip['generator'];
/** Gains are relative: CUT's effects and beds already balance each other at 0 dB. */
export interface Hit { gen: SoundName; gain: number; params?: SynthClip['params'] }

export interface Palette {
  /** Behind everything, and where text sits when it is not over the picture. */
  ground: string;
  ink: string; muted: string;
  accent: string; accentInk: string;
  /** Text and panel colours for type that sits on the picture itself. */
  onPicture: string; panel: string; panelInk: string;
}
export interface Look {
  id: string; label: string; blurb: string;
  type: { hook: TextStyle; label: TextStyle; caption: TextStyle; callout: TextStyle; number: TextStyle };
  palette: Palette;
  /** How one word or phrase inside a headline is stressed. */
  emphasis: { color?: string; italic?: boolean; weight?: number };
  framing: {
    /** bleed: the picture is the canvas. page: picture above, words below. inset: words above a panel that runs off the bottom. card: a panel under a title row. print: a photograph lying on paper. */
    layout: 'bleed' | 'page' | 'inset' | 'card' | 'print';
    /** Page only: the part of the height the picture takes. */
    split?: number;
    radius: number; device: CaptureClip['device']; rotate: number;
    shadow: { color: string; opacity: number; blur: number; y: number } | null;
    border: { color: string; width: number } | null;
    texture: { texture: TextureClip['texture']; colors: string[]; params?: TextureClip['params']; blend?: TextureClip['blend']; opacity?: number } | null;
    /** Colour treatment for footage. Captured interfaces keep their own colours. */
    grade: { type: Effect['type']; params: Effect['params'] }[];
    hook: HookPlacement;
    /** Slow continuous push over a shot, as a fraction of its width. */
    drift: number;
  };
  motion: {
    hookIn: TextAnim; hookOut: TextAnim; labelIn: TextAnim; labelOut: TextAnim;
    /** Between ordinary shots. Null is a straight cut. */
    cut: Transition | null;
    /** Part of the ordinary joins that get `cut`, spread evenly; the rest are straight. Missing means all of them. */
    cutShare?: number;
    /** For the turn or the reveal, used once or twice. */
    accent: Transition;
    /** Seconds a normal camera move takes, and its curve. */
    camera: number; ease: Ease;
    /** Rough shot length in seconds for each pace. */
    shot: Record<Pace, number>;
  };
  /** headline: where the headline was, beside the picture. The others sit on the picture; all of them step aside for what matters in it. */
  captions: { preset: CaptionPreset; spot: 'headline' | 'mid' | 'low' | 'edge'; /** Exact place on full-frame pictures, 0..1 from the top, used where the app's own interface allows it. */ y?: number };
  sound: {
    /** Bed style ids from @cut/audio, best first. `underSource: false` leaves real recorded sound without music. */
    beds: string[]; underSource?: boolean; bedGain: number;
    /** Tempo to play the bed at instead of its own. */
    bpm?: number;
    tap: Hit; key: Hit; move: Hit | null; reveal: Hit | null; hook: Hit | null;
    /** Gain of a very quiet room under the whole piece. Null = none. */
    room: number | null;
  };
  /** Choices this look insists on, where a recipe would otherwise decide by destination. */
  prefers?: { captionPreset?: boolean };
}

const style = (s: Partial<TextStyle> & Pick<TextStyle, 'family' | 'size'>): TextStyle => ({ weight: 600, italic: false, lineHeight: 1.05, tracking: 0, color: '#000000', align: 'left', uppercase: false, ...s });
const anim = (type: TextAnim['type'], frames: number, by: TextAnim['by'] = 'block', stagger = 0, ease: Ease = 'outCubic'): TextAnim => ({ type, frames, by, stagger, ease });
const SETTLE: Ease = { bezier: [0.2, 0, 0, 1] };

const premium: Look = {
  id: 'premium-minimal', label: 'Premium minimal', blurb: 'Quiet ground, one thing on screen, slow confident moves. The words sit above the product and get out of its way.',
  emphasis: { color: '#0B5D4B' },
  palette: { ground: '#E9EBEC', ink: '#0E1113', muted: '#5C666C', accent: '#0B5D4B', accentInk: '#FFFFFF', onPicture: '#FFFFFF', panel: '#0E1113', panelInk: '#FFFFFF' },
  type: {
    hook: style({ family: 'Geist', weight: 600, size: 104, lineHeight: 1.02, tracking: -0.038, color: '#0E1113' }),
    label: style({ family: 'Geist', weight: 500, size: 40, lineHeight: 1.2, tracking: -0.01, color: '#5C666C' }),
    caption: style({ family: 'Geist', weight: 600, size: 66, lineHeight: 1.12, tracking: -0.024, color: '#0E1113', highlight: { mode: 'none' } }),
    callout: style({ family: 'Geist', weight: 600, size: 46, lineHeight: 1.15, tracking: -0.017, color: '#FFFFFF', box: { color: '#0E1113', padX: 28, padY: 18, radius: 40, mode: 'block' } }),
    number: style({ family: 'Geist', weight: 600, size: 300, lineHeight: 0.9, tracking: -0.053, color: '#0E1113' }),
  },
  framing: { layout: 'inset', radius: 44, device: 'none', rotate: 0, shadow: { color: '#0E1113', opacity: 0.18, blur: 60, y: 20 }, border: null, texture: null, grade: [{ type: 'color', params: { saturation: 0.94, contrast: 0.03 } }], hook: 'top', drift: 0.02 },
  motion: { hookIn: anim('mask', 16, 'line', 4, SETTLE), hookOut: anim('fade', 8), labelIn: anim('fade', 10), labelOut: anim('fade', 6), cut: { type: 'dissolve', frames: 8 }, accent: { type: 'match', frames: 14 }, camera: 1.0, ease: SETTLE, shot: { calm: 3.4, even: 2.6, quick: 1.9 } },
  captions: { preset: 'standard', spot: 'headline' },
  sound: { beds: ['clear', 'drift', 'circuit'], bedGain: -3, tap: { gen: 'tap', gain: 0 }, key: { gen: 'key', gain: -5 }, move: null, reveal: { gen: 'shimmer', gain: 1 }, hook: null, room: null },
};

const editorial: Look = {
  id: 'editorial', label: 'Editorial', blurb: 'A magazine page that moves. The picture takes the top, a large serif line carries the thought underneath.',
  emphasis: { italic: true },
  palette: { ground: '#3B0B16', ink: '#E4EDEE', muted: '#C0A6AB', accent: '#F2A65A', accentInk: '#3B0B16', onPicture: '#FFFFFF', panel: '#E4EDEE', panelInk: '#3B0B16' },
  type: {
    hook: style({ family: 'Instrument Serif', weight: 400, size: 138, lineHeight: 0.99, tracking: -0.022, color: '#E4EDEE' }),
    label: style({ family: 'Geist Mono', weight: 500, size: 32, lineHeight: 1.3, tracking: 0, color: '#C0A6AB' }),
    caption: style({ family: 'Source Serif 4', weight: 600, size: 70, lineHeight: 1.12, tracking: -0.013, color: '#E4EDEE', highlight: { mode: 'none' } }),
    callout: style({ family: 'Instrument Serif', weight: 400, italic: true, size: 62, lineHeight: 1.05, color: '#3B0B16', box: { color: '#E4EDEE', padX: 26, padY: 14, radius: 0, mode: 'block' } }),
    number: style({ family: 'Instrument Serif', weight: 400, size: 380, lineHeight: 0.8, tracking: -0.037, color: '#E4EDEE' }),
  },
  framing: { layout: 'page', radius: 0, device: 'none', rotate: 0, shadow: null, border: null, texture: { texture: 'paper', colors: ['#3B0B16', '#1D0408'] }, grade: [{ type: 'color', params: { saturation: 0.88, contrast: 0.06 } }], hook: 'lower', drift: 0.012 },
  motion: { hookIn: anim('rise', 14, 'word', 2, 'outExpo'), hookOut: anim('fade', 6), labelIn: anim('fade', 8), labelOut: anim('fade', 6), cut: null, accent: { type: 'wipe', frames: 12, dir: 'up' }, camera: 0.8, ease: 'inOutCubic', shot: { calm: 3, even: 2.3, quick: 1.6 } },
  captions: { preset: 'standard', spot: 'headline' },
  sound: { beds: ['drift', 'undercurrent', 'clear'], bedGain: -2, tap: { gen: 'click', gain: 0 }, key: { gen: 'key', gain: -4 }, move: null, reveal: null, hook: null, room: 0 },
};

const creator: Look = {
  id: 'creator', label: 'Creator', blurb: 'Feels filmed and posted by a person. Full-frame picture, plain labels, quick captions that follow the voice.',
  emphasis: { color: '#FFD23F' },
  palette: { ground: '#111214', ink: '#FFFFFF', muted: '#B9BDC2', accent: '#FFD23F', accentInk: '#111214', onPicture: '#FFFFFF', panel: '#111214', panelInk: '#FFFFFF' },
  type: {
    hook: style({ family: 'DM Sans', weight: 800, size: 92, lineHeight: 1.16, tracking: -0.03, color: '#FFFFFF', align: 'center', box: { color: '#111214', padX: 28, padY: 12, radius: 22, mode: 'line' } }),
    label: style({ family: 'DM Sans', weight: 700, size: 44, lineHeight: 1.2, tracking: -0.014, color: '#111214', align: 'center', box: { color: '#FFFFFF', padX: 22, padY: 12, radius: 16, mode: 'line' } }),
    caption: style({ family: 'DM Sans', weight: 900, size: 80, lineHeight: 1.06, tracking: -0.025, color: '#FFFFFF', align: 'center', stroke: { color: '#111214', width: 14 }, highlight: { mode: 'color', color: '#FFD23F' } }),
    callout: style({ family: 'DM Sans', weight: 800, size: 50, lineHeight: 1.1, tracking: -0.02, color: '#111214', align: 'center', box: { color: '#FFD23F', padX: 24, padY: 14, radius: 18, mode: 'block' } }),
    number: style({ family: 'DM Sans', weight: 900, size: 170, lineHeight: 1, tracking: -0.03, color: '#111214', align: 'center', box: { color: '#FFD23F', padX: 34, padY: 6, radius: 30, mode: 'block' } }),
  },
  framing: { layout: 'bleed', radius: 0, device: 'none', rotate: 0, shadow: null, border: null, texture: null, grade: [], hook: 'top', drift: 0 },
  motion: { hookIn: anim('pop', 8, 'block', 0, 'outBack'), hookOut: anim('none', 0), labelIn: anim('pop', 6, 'block', 0, 'outBack'), labelOut: anim('none', 0), cut: null, accent: { type: 'zoom', frames: 6, dir: 'in' }, camera: 0.45, ease: 'outCubic', shot: { calm: 2.6, even: 1.9, quick: 1.3 } },
  captions: { preset: 'punchy', spot: 'mid' },
  sound: { beds: ['pocket', 'sunline', 'skip'], bedGain: -4, tap: { gen: 'tap', gain: 3 }, key: { gen: 'key', gain: -1 }, move: null, reveal: { gen: 'pop', gain: 1 }, hook: { gen: 'pop', gain: 0 }, room: null },
};

const documentary: Look = {
  id: 'documentary', label: 'Documentary', blurb: 'The source leads. Long holds, original sound, small precise labels and complete subtitles.',
  emphasis: { italic: true },
  palette: { ground: '#0C0D0D', ink: '#F4F2EC', muted: '#B8B4A8', accent: '#E3A83B', accentInk: '#0C0D0D', onPicture: '#F4F2EC', panel: '#0C0D0D', panelInk: '#F4F2EC' },
  type: {
    hook: style({ family: 'Source Serif 4', weight: 600, size: 94, lineHeight: 1.2, tracking: -0.021, color: '#F4F2EC', box: { color: '#0C0D0D', padX: 24, padY: 12, radius: 0, mode: 'line' } }),
    label: style({ family: 'Geist Mono', weight: 500, size: 34, lineHeight: 1.25, tracking: 0, color: '#F4F2EC', box: { color: '#0C0D0DE6', padX: 16, padY: 10, radius: 0, mode: 'line' } }),
    caption: style({ family: 'Noto Sans', weight: 600, size: 58, lineHeight: 1.24, tracking: -0.007, color: '#F4F2EC', align: 'center', box: { color: '#0C0D0DD9', padX: 20, padY: 6, radius: 4, mode: 'line' }, highlight: { mode: 'none' } }),
    callout: style({ family: 'Geist Mono', weight: 700, size: 40, lineHeight: 1.2, color: '#0C0D0D', box: { color: '#E3A83B', padX: 20, padY: 12, radius: 0, mode: 'block' } }),
    number: style({ family: 'Source Serif 4', weight: 600, size: 190, lineHeight: 1, tracking: -0.033, color: '#0C0D0D', box: { color: '#E3A83B', padX: 26, padY: 0, radius: 0, mode: 'block' } }),
  },
  framing: { layout: 'bleed', radius: 0, device: 'none', rotate: 0, shadow: null, border: null, texture: null, grade: [{ type: 'color', params: { saturation: 0.82, contrast: 0.08 } }, { type: 'grain', params: { amount: 0.05 } }], hook: 'lower', drift: 0.03 },
  motion: { hookIn: anim('fade', 14, 'line', 5), hookOut: anim('fade', 12), labelIn: anim('typewriter', 14, 'char', 1, 'linear'), labelOut: anim('fade', 8), cut: null, accent: { type: 'dip', frames: 14, color: '#0C0D0D' }, camera: 1.3, ease: 'inOut', shot: { calm: 4.5, even: 3.2, quick: 2.2 } },
  captions: { preset: 'subtitle', spot: 'low' },
  sound: { beds: ['undercurrent', 'drift'], underSource: false, bedGain: -6, tap: { gen: 'click', gain: -1 }, key: { gen: 'key', gain: -4 }, move: null, reveal: null, hook: null, room: 6 },
};

const tutorial: Look = {
  id: 'fast-tutorial', label: 'Fast tutorial', blurb: 'Flat cobalt, numbered steps, tight crops of the control being used. Every beat teaches one move.',
  emphasis: { color: '#FFDF3D' },
  palette: { ground: '#1C33D6', ink: '#FFFFFF', muted: '#C9D1FF', accent: '#FFDF3D', accentInk: '#10154A', onPicture: '#FFFFFF', panel: '#10154A', panelInk: '#FFFFFF' },
  type: {
    hook: style({ family: 'Bricolage Grotesque', weight: 800, size: 108, lineHeight: 0.98, tracking: -0.037, color: '#FFFFFF' }),
    label: style({ family: 'Bricolage Grotesque', weight: 700, size: 58, lineHeight: 1.05, tracking: -0.024, color: '#FFFFFF' }),
    caption: style({ family: 'Bricolage Grotesque', weight: 700, size: 70, lineHeight: 1.12, tracking: -0.022, color: '#FFFFFF', highlight: { mode: 'color', color: '#FFDF3D' } }),
    callout: style({ family: 'Bricolage Grotesque', weight: 700, size: 48, lineHeight: 1.08, tracking: -0.017, color: '#10154A', box: { color: '#FFDF3D', padX: 24, padY: 14, radius: 14, mode: 'block' } }),
    number: style({ family: 'Bricolage Grotesque', weight: 800, size: 220, lineHeight: 0.8, tracking: -0.045, color: '#FFDF3D' }),
  },
  framing: { layout: 'card', radius: 30, device: 'none', rotate: 0, shadow: null, border: null, texture: null, grade: [], hook: 'top', drift: 0 },
  motion: { hookIn: anim('slide-left', 10, 'line', 2, 'outExpo'), hookOut: anim('slide-left', 6, 'line', 1, 'inCubic'), labelIn: anim('slide-left', 8, 'block', 0, 'outExpo'), labelOut: anim('none', 0), cut: { type: 'slide', frames: 7, dir: 'left' }, accent: { type: 'zoom', frames: 8, dir: 'in' }, camera: 0.5, ease: 'outCubic', shot: { calm: 2.6, even: 1.9, quick: 1.4 } },
  captions: { preset: 'standard', spot: 'headline' },
  sound: { beds: ['skip', 'runner', 'handmade'], bedGain: -3, tap: { gen: 'click', gain: 4 }, key: { gen: 'key', gain: 0 }, move: { gen: 'whoosh', gain: -7 }, reveal: { gen: 'success', gain: 0 }, hook: { gen: 'tick', gain: 2 }, room: null },
};

const experimental: Look = {
  id: 'experimental', label: 'Experimental', blurb: 'Poster-sized condensed type, hard cuts, one hot colour. The picture is material to be cropped and interrupted.',
  emphasis: { color: '#FFFFFF' },
  palette: { ground: '#C8C6C0', ink: '#0A0A0A', muted: '#4A4945', accent: '#FF3D14', accentInk: '#0A0A0A', onPicture: '#FF3D14', panel: '#FF3D14', panelInk: '#0A0A0A' },
  type: {
    hook: style({ family: 'Big Shoulders Display', weight: 900, size: 150, lineHeight: 0.86, tracking: -0.013, color: '#0A0A0A', uppercase: true, box: { color: '#FF3D14', padX: 18, padY: 2, radius: 0, mode: 'line' } }),
    label: style({ family: 'Geist Mono', weight: 700, size: 34, lineHeight: 1.2, tracking: 0, color: '#C8C6C0', uppercase: true, box: { color: '#0A0A0A', padX: 14, padY: 8, radius: 0, mode: 'line' } }),
    caption: style({ family: 'Big Shoulders Display', weight: 800, size: 84, lineHeight: 0.98, tracking: 0, color: '#0A0A0A', uppercase: true, box: { color: '#C8C6C0', padX: 16, padY: 2, radius: 0, mode: 'line' }, highlight: { mode: 'box', color: '#FF3D14', textColor: '#0A0A0A' } }),
    callout: style({ family: 'Big Shoulders Display', weight: 800, size: 74, lineHeight: 0.95, color: '#C8C6C0', uppercase: true, box: { color: '#0A0A0A', padX: 18, padY: 6, radius: 0, mode: 'block' } }),
    number: style({ family: 'Anton', weight: 400, size: 230, lineHeight: 1, tracking: -0.01, color: '#FF3D14', box: { color: '#0A0A0A', padX: 26, padY: 4, radius: 0, mode: 'block' } }),
  },
  framing: { layout: 'bleed', radius: 0, device: 'none', rotate: 0, shadow: null, border: null, texture: null, grade: [{ type: 'color', params: { saturation: 0, contrast: 0.28 } }], hook: 'centre', drift: 0.05 },
  motion: { hookIn: anim('slam', 5, 'line', 3, 'outExpo'), hookOut: anim('none', 0), labelIn: anim('scramble', 10, 'char', 1, 'linear'), labelOut: anim('none', 0), cut: null, accent: { type: 'flash', frames: 4, color: '#FF3D14' }, camera: 0.3, ease: 'outExpo', shot: { calm: 2.2, even: 1.4, quick: 0.9 } },
  captions: { preset: 'punchy', spot: 'edge' },
  sound: { beds: ['afterdark', 'circuit', 'runner'], bedGain: -1, tap: { gen: 'impact', gain: -9, params: { decay: 0.4 } }, key: { gen: 'tick', gain: 0 }, move: { gen: 'whoosh', gain: -3 }, reveal: { gen: 'sub-drop', gain: -2 }, hook: { gen: 'impact', gain: -3 }, room: null },
};

const handmade: Look = {
  id: 'handmade', label: 'Handmade', blurb: 'Brush lettering, paper and photo prints. Warm, slightly crooked and in no hurry to sell anything.',
  emphasis: { color: '#B92E1B' },
  palette: { ground: '#F3CF7A', ink: '#1D2B5B', muted: '#5B5130', accent: '#CC3722', accentInk: '#FFFFFF', onPicture: '#FFFFFF', panel: '#FFFDF6', panelInk: '#1D2B5B' },
  type: {
    hook: style({ family: 'Caveat Brush', weight: 400, size: 134, lineHeight: 0.92, tracking: -0.007, color: '#1D2B5B', align: 'center' }),
    label: style({ family: 'Caveat Brush', weight: 400, size: 62, lineHeight: 1, color: '#1D2B5B', align: 'center' }),
    caption: style({ family: 'Fraunces', weight: 600, size: 62, lineHeight: 1.14, tracking: -0.01, color: '#1D2B5B', align: 'center', box: { color: '#FFFDF6', padX: 24, padY: 8, radius: 6, mode: 'line' }, highlight: { mode: 'color', color: '#B92E1B' } }),
    callout: style({ family: 'Caveat Brush', weight: 400, size: 66, lineHeight: 1, color: '#FFFFFF', align: 'center', box: { color: '#CC3722', padX: 26, padY: 12, radius: 10, mode: 'block' } }),
    number: style({ family: 'Caveat Brush', weight: 400, size: 340, lineHeight: 0.8, color: '#CC3722', align: 'center' }),
  },
  framing: { layout: 'print', radius: 4, device: 'none', rotate: -1.6, shadow: { color: '#5B3A00', opacity: 0.42, blur: 34, y: 16 }, border: { color: '#FFFDF6', width: 26 }, texture: { texture: 'paper', colors: ['#F3CF7A', '#E8BF62'] }, grade: [{ type: 'color', params: { saturation: 1.04, temperature: 0.12 } }], hook: 'top', drift: 0 },
  motion: { hookIn: anim('mask', 14, 'word', 3, 'linear'), hookOut: anim('fade', 6), labelIn: anim('pop', 9, 'block', 0, 'outBack'), labelOut: anim('fade', 5), cut: { type: 'slide', frames: 9, dir: 'up', ease: 'outBack' }, accent: { type: 'wipe', frames: 12, dir: 'right' }, camera: 0.7, ease: 'inOut', shot: { calm: 3.2, even: 2.4, quick: 1.7 } },
  captions: { preset: 'standard', spot: 'headline' },
  sound: { beds: ['handmade', 'sunline', 'pocket'], bedGain: -2, tap: { gen: 'pop', gain: 1 }, key: { gen: 'key', gain: -2 }, move: null, reveal: { gen: 'pop', gain: 3 }, hook: null, room: 0 },
};

export const LOOKS: Record<string, Look> = Object.fromEntries([premium, editorial, creator, documentary, tutorial, experimental, handmade].map((l) => [l.id, l]));
export const LOOK_IDS = Object.keys(LOOKS);

/** Built-in look, or one the project saved (for example learned from a reference clip). Throws with the available names. */
export function getLook(id: string, saved: Record<string, unknown> = {}): Look {
  const own = saved[id];
  if (own && typeof own === 'object' && 'type' in own && 'framing' in own && 'motion' in own) return own as Look;
  if (LOOKS[id]) return LOOKS[id];
  throw new Error(`There is no look called “${id}”. Available: ${[...LOOK_IDS, ...Object.keys(saved)].join(', ')}.`);
}

/** Part of one colour in another. */
function blend(a: string, b: string, share: number): string {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return a;
  return `#${([['r', x.r, y.r], ['g', x.g, y.g], ['b', x.b, y.b]] as const).map(([, m, n]) => Math.round(m + (n - m) * share).toString(16).padStart(2, '0')).join('')}`;
}
/**
 * The same look on another ground, for words that stand next to someone's own page: type, texture and accents are redone so they
 * still read. The layout, faces, motion and sound stay what they were.
 */
export function withGround(look: Look, ground: string): Look {
  const old = look.palette, ink = contrast(old.ink, ground) >= 7 ? old.ink : readableOn(ground), muted = blend(ink, ground, 0.34), accent = contrast(old.accent, ground) >= 3 ? old.accent : ink;
  const swap: Record<string, string> = { [old.ground.toLowerCase()]: ground, [old.ink.toLowerCase()]: ink, [old.muted.toLowerCase()]: muted, [old.accent.toLowerCase()]: accent };
  const redo = <T>(v: T): T => (typeof v === 'string' ? ((swap[v.toLowerCase()] ?? v) as T) : Array.isArray(v) ? (v.map(redo) as T) : v && typeof v === 'object' ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redo(x)])) as T) : v);
  const texture = look.framing.texture && { ...look.framing.texture, colors: [ground, blend(ground, luminance(ground) > 0.4 ? '#ffffff' : '#000000', 0.35)] };
  return { ...look, type: redo(look.type), palette: { ...redo(old), accentInk: readableOn(accent) }, framing: { ...look.framing, texture } };
}

/** What a page names so that every computer finds something. Nobody chose these as a brand's type, so nobody misses them. */
const SYSTEM_FONTS = /^(system-ui|-apple-system|blinkmacsystemfont|segoe ui.*|sf (pro|mono|compact).*|roboto|helvetica( neue)?|arial|ui-[a-z-]+|sans-serif|serif|monospace|times( new roman)?|georgia|menlo|consolas|courier( new)?|cantarell|oxygen|ubuntu|noto sans)$/i;
/**
 * Applies a brand kit without letting it break legibility: a brand colour is only used where it still contrasts, and only
 * fonts CUT can draw are used. `notes` says what was and was not applied.
 */
export function withBrand(look: Look, brand: BrandKit, knownFamilies: string[]): { look: Look; notes: string[] } {
  const notes: string[] = [];
  const out = structuredClone(look);
  const colour = brand.colors.find((c) => contrast(c, look.palette.ground) >= 3);
  if (colour) {
    out.palette.accent = colour; out.palette.accentInk = readableOn(colour);
    for (const t of Object.values(out.type)) if (t.highlight?.color && t.highlight.color === look.palette.accent) t.highlight.color = colour;
    if (out.type.callout.box?.color === look.palette.accent) { out.type.callout.box.color = colour; out.type.callout.color = readableOn(colour); }
  } else if (brand.colors.length) notes.push(`None of the brand colours stands out against the ${look.label} background, so its own accent is kept.`);
  const font = brand.fonts.find((f) => knownFamilies.includes(f));
  if (font) { out.type.hook.family = font; out.type.label.family = out.type.label.family.includes('Mono') ? out.type.label.family : font; }
  else {
    const wanted = brand.fonts.filter((f) => !SYSTEM_FONTS.test(f.trim()));
    if (wanted.length) notes.push(`${wanted.join(', ')} ${wanted.length === 1 ? 'is' : 'are'} not installed in CUT, so the look's own type is used.`);
  }
  return { look: out, notes };
}
