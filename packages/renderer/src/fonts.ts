/**
 * The typefaces CUT ships with. All are open source (SIL OFL) and installed as npm packages, so the same files draw
 * the preview in the browser and the export in Node.
 *
 * Registering: every file must be registered under `family` WITH its weight and style. In Node:
 *   GlobalFonts.registerFromPath(path, f.family, { weight: String(f.weight), style: f.italic ? 'italic' : 'normal' })
 * Without the descriptors @napi-rs/canvas draws every weight with whichever file was registered last.
 * `registerFonts` in ./node.ts does this. In the browser use `new FontFace(family, url, { weight, style })`.
 */
import type { RenderCache } from './cache.ts';
import type { Env } from './types.ts';
import { warn } from './types.ts';

export interface FontFile { family: string; weight: number; italic: boolean; pkg: string; file: string }

const NAMES: Record<number, string> = { 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
function family(name: string, slug: string, weights: number[], italics: number[] = [], flat = false): FontFile[] {
  const base = name.replace(/ /g, '');
  const entry = (weight: number, italic: boolean): FontFile => {
    const style = `${weight}${NAMES[weight]}${italic ? '_Italic' : ''}`;
    return { family: name, weight, italic, pkg: `@expo-google-fonts/${slug}`, file: `${flat ? '' : `${style}/`}${base}_${style}.ttf` };
  };
  return [...weights.map((w) => entry(w, false)), ...italics.map((w) => entry(w, true))];
}

export const FONTS: FontFile[] = [
  ...family('Inter', 'inter', [400, 500, 600, 700, 800, 900], [500, 700]),
  ...family('DM Sans', 'dm-sans', [400, 500, 600, 700, 800, 900], [500, 700]),
  ...family('Geist', 'geist', [400, 500, 600, 700, 800, 900]),
  ...family('Archivo', 'archivo', [500, 600, 700, 800, 900], [700, 900]),
  ...family('Archivo Black', 'archivo-black', [400]),
  ...family('Space Grotesk', 'space-grotesk', [400, 500, 600, 700]),
  ...family('Bricolage Grotesque', 'bricolage-grotesque', [400, 500, 600, 700, 800]),
  ...family('Anton', 'anton', [400]),
  ...family('Big Shoulders Display', 'big-shoulders-display', [600, 700, 800, 900], [], true),
  ...family('Fraunces', 'fraunces', [400, 500, 600, 700, 900], [400, 600]),
  ...family('Instrument Serif', 'instrument-serif', [400], [400]),
  ...family('Source Serif 4', 'source-serif-4', [400, 600, 700], [400, 600]),
  ...family('Caveat Brush', 'caveat-brush', [400]),
  ...family('Geist Mono', 'geist-mono', [400, 500, 700]),
  // Widest script coverage (Latin, Greek, Cyrillic, Devanagari): the last named fallback for every other family.
  ...family('Noto Sans', 'noto-sans', [400, 500, 600, 700, 800], [400, 700]),
];

export const FONT_FAMILIES: string[] = [...new Set(FONTS.map((f) => f.family))];
const SINGLE_WEIGHT_DISPLAY = new Set(['Anton', 'Archivo Black', 'Instrument Serif', 'Caveat Brush']);

export interface Face { family: string; weight: number; italic: boolean }

/** Families worth trying, in order, when the wanted one is not available. */
function substitutes(wanted: string): string[] {
  const w = wanted.toLowerCase();
  if (/mono|code|courier|consol/.test(w)) return ['Geist Mono', 'Inter', 'Noto Sans'];
  if (/serif|times|georgia|garamond|playfair|didot|roman/.test(w) && !/sans/.test(w)) return ['Source Serif 4', 'Fraunces', 'Noto Sans'];
  if (/impact|condensed|narrow|bebas|oswald|league/.test(w)) return ['Anton', 'Big Shoulders Display', 'Archivo', 'Noto Sans'];
  if (/script|hand|brush|marker/.test(w)) return ['Caveat Brush', 'Bricolage Grotesque', 'Noto Sans'];
  return ['Inter', 'DM Sans', 'Geist', 'Noto Sans'];
}

const PROBE = 'mmMWiilIj10@&';
/**
 * Whether the drawing engine really has this family. An unknown family falls through to the generic one after it,
 * so its width matches that generic exactly; two different generics rule out a coincidence.
 */
function installed(cache: RenderCache, name: string): boolean {
  const m = cache.measure();
  const width = (f: string) => { m.font = f; return m.measureText(PROBE).width; };
  return ['monospace', 'serif'].some((g) => Math.abs(width(`64px "${name}", ${g}`) - width(`64px ${g}`)) > 0.5);
}
const ready = new WeakMap<RenderCache, Set<string>>();
export function fontReady(cache: RenderCache, name: string): boolean {
  let known = ready.get(cache);
  if (!known) { known = new Set(); ready.set(cache, known); }
  if (known.has(name)) return true;
  // Only success is remembered: in the browser a font can finish loading between two frames.
  const ok = installed(cache, name);
  if (ok) known.add(name);
  return ok;
}

export function nearestFace(name: string, weight: number, italic: boolean): Face | null {
  const own = FONTS.filter((f) => f.family === name);
  if (!own.length) return null;
  const styled = own.filter((f) => f.italic === italic);
  const pool = styled.length ? styled : own.filter((f) => !f.italic);
  const best = pool.reduce((a, b) => (Math.abs(b.weight - weight) < Math.abs(a.weight - weight) ? b : a));
  return { family: best.family, weight: best.weight, italic: best.italic };
}

/** The face that will actually be drawn. Any substitution is reported, never silent. */
export function resolveFace(env: Env, name: string, weight: number, italic: boolean): Face {
  const own = nearestFace(name, weight, italic);
  if (own && fontReady(env.cache, own.family)) {
    if (italic && !own.italic) warn(env, `${name} has no italic, so it is shown upright.`);
    if (Math.abs(own.weight - weight) >= 200 && !SINGLE_WEIGHT_DISPLAY.has(own.family)) warn(env, `${name} has no weight ${weight}; ${own.weight} is used instead.`);
    return own;
  }
  for (const s of substitutes(name)) {
    if (s === name || !fontReady(env.cache, s)) continue;
    warn(env, own ? `The font ${name} did not load. ${s} is used instead, so line breaks may differ.` : `The font ${name} is not one CUT ships. ${s} is used instead.`);
    return nearestFace(s, weight, italic)!;
  }
  warn(env, `The font ${name} did not load and neither did its replacements. A system font is used, so line breaks may differ.`);
  return { family: 'sans-serif', weight, italic };
}

/** Weights and italics that exist for a family, for pickers. */
export const fontWeights = (name: string): { weight: number; italic: boolean }[] => FONTS.filter((f) => f.family === name).map(({ weight, italic }) => ({ weight, italic }));

export function fontString(face: Face, px: number): string {
  const own = face.family === 'sans-serif' ? '' : `"${face.family}", `;
  return `${face.italic ? 'italic ' : ''}${face.weight} ${px}px ${own}"Noto Sans", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
}
