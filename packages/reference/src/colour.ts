/**
 * Colour as it looks on screen: how bright, how much contrast, how colourful, how warm. The finished picture is all there is to
 * measure, so a warm room and a warm grade read the same; that is said wherever the numbers are shown.
 * `gradeTowards` turns the numbers back into settings by trying CUT's own grade on real pixels. No Node imports.
 */
import { gradePixels } from '@cut/renderer/grade.ts';
import { rng } from '@cut/core';
import { clamp, hex, lumaOf, quantile, rgbOf, round } from './stats.ts';

export interface Tone { brightness: number; contrast: number; saturation: number; warmth: number }
export type ColourParams = { exposure: number; contrast: number; saturation: number; temperature: number };

/** RGBA pixels in, numbers out. */
export function toneOf(px: Uint8ClampedArray | Uint8Array): Tone & { blacks: number; whites: number } {
  const n = px.length / 4, l = new Float32Array(n);
  let sum = 0, chroma = 0, warm = 0;
  for (let i = 0, k = 0; k < n; i += 4, k++) {
    const r = px[i], g = px[i + 1], b = px[i + 2], y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    l[k] = y; sum += y; chroma += Math.max(r, g, b) - Math.min(r, g, b); warm += r - b;
  }
  l.sort();
  const blacks = quantile(l, 0.03), whites = quantile(l, 0.97);
  return { brightness: sum / n, contrast: whites - blacks, saturation: chroma / n / 255, warmth: warm / n / 255, blacks, whites };
}

/** Part of the picture in which a channel is pushed to its end, where detail and hue are lost. */
function clipped(px: Uint8ClampedArray): number { let n = 0; for (let i = 0; i < px.length; i += 4) if (Math.max(px[i], px[i + 1], px[i + 2]) > 252 || (Math.min(px[i], px[i + 1], px[i + 2]) < 3 && Math.max(px[i], px[i + 1], px[i + 2]) > 60)) n++; return n / (px.length / 4 || 1); }

/** Light, medium and dark skin in plain light. A grade may warm, cool, lift or mute them, but people must keep looking like people. */
const SKIN: [number, number, number][] = [[232, 190, 160], [188, 130, 96], [122, 78, 54]];
function skinOff(p: ColourParams): number {
  const c = Uint8ClampedArray.from(SKIN.flatMap((v) => [...v, 255]));
  gradePixels(c, p);
  return SKIN.reduce((n, was, i) => {
    const now = [...c.subarray(i * 4, i * 4 + 3)], depth = (v: number[]) => (Math.max(...v) - Math.min(...v)) / Math.max(1, ...v), lit = Math.log2(Math.max(1, lumaOf(now[0], now[1], now[2]) * 255) / (lumaOf(...was) * 255));
    return n + Math.max(0, depth(now) - depth(was) - 0.05) ** 2 * 14 + Math.max(0, Math.abs(lit) - 0.3) ** 2 * 1.2;
  }, 0) / SKIN.length;
}

/** Settings of CUT's colour effect that bring these pixels as near to the wanted tone as reasonable limits allow. */
export function gradeTowards(px: Uint8ClampedArray, want: Tone, amount = 1): ColourParams {
  // Black and white is a choice, not a very weak colour. Everything else keeps enough colour for skin to look alive.
  const none = want.saturation < 0.025;
  // The rest of the difference is what the reference shows, not how it was graded. Going all the way would paint faces orange.
  const have = toneOf(px), near = (k: keyof Tone, most: number) => have[k] + clamp(want[k] - have[k], -most, most) * amount, goal: Tone = { brightness: near('brightness', 0.14), contrast: near('contrast', 0.18), saturation: near('saturation', 0.12), warmth: near('warmth', 0.07) }, burnt = clipped(px);
  const limits: Record<keyof ColourParams, [number, number]> = { exposure: [-0.6, 0.6], contrast: [-0.16, 0.4], saturation: none ? [0, 0.2] : [0.35, 1.5], temperature: [-0.3, 0.3] };
  const p: ColourParams = { exposure: 0, contrast: 0, saturation: none ? 1 - amount : 1, temperature: 0 };
  if (none) limits.saturation = [p.saturation, p.saturation];
  const tryIt = (q: ColourParams) => { const c = new Uint8ClampedArray(px); gradePixels(c, q); return { ...toneOf(c), burnt: Math.max(0, clipped(c) - burnt), skin: none ? 0 : skinOff(q) }; };
  const off = (t: Tone & { burnt: number; skin: number }) => t.burnt ** 2 * 6 + t.skin * 6 + (t.brightness - goal.brightness) ** 2 * 2 + (t.contrast - goal.contrast) ** 2 + (t.saturation - goal.saturation) ** 2 * 3 + (t.warmth - goal.warmth) ** 2 * 3;
  // One setting at a time, in smaller and smaller steps. Four settings and a few thousand pixels need nothing cleverer.
  const step: ColourParams = { exposure: 0.4, contrast: 0.2, saturation: 0.35, temperature: 0.25 };
  let best = off(tryIt(p));
  for (let round_ = 0; round_ < 22 && best > 1e-6; round_++) {
    let moved = false;
    for (const k of Object.keys(p) as (keyof ColourParams)[]) for (const dir of [1, -1]) {
      const q = { ...p, [k]: clamp(p[k] + dir * step[k], ...limits[k]) }, e = off(tryIt(q));
      if (e < best - 1e-9) { best = e; Object.assign(p, q); moved = true; break; }
    }
    if (!moved) for (const k of Object.keys(step) as (keyof ColourParams)[]) step[k] /= 2;
  }
  return { exposure: round(p.exposure, 3), contrast: round(p.contrast, 3), saturation: round(p.saturation, 3), temperature: round(p.temperature, 3) };
}
export const isNeutral = (p: ColourParams): boolean => Math.abs(p.exposure) < 0.03 && Math.abs(p.contrast) < 0.02 && Math.abs(p.saturation - 1) < 0.03 && Math.abs(p.temperature) < 0.02;

/** Stand-in for footage nobody has seen yet: evenly lit, moderately colourful. Real footage is measured instead when it is there. */
export const TYPICAL: Tone = { brightness: 0.44, contrast: 0.72, saturation: 0.19, warmth: 0.035 };
let typical: Uint8ClampedArray | null = null;
export function typicalPixels(): Uint8ClampedArray {
  if (typical) return typical;
  const r = rng(20), n = 700, px = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const y = 0.5 - Math.cos(Math.PI * (0.12 + 0.72 * r())) * 0.46, a = r() * Math.PI * 2, c = (0.08 + 0.5 * r()) * (0.4 + y);
    px[i * 4] = (y + c * Math.cos(a) * 0.6 + 0.017) * 255 * 0.92; px[i * 4 + 1] = (y - c * 0.1) * 255 * 0.92; px[i * 4 + 2] = (y + c * Math.sin(a) * 0.6 - 0.017) * 255 * 0.92; px[i * 4 + 3] = 255;
  }
  return (typical = px);
}

/** The colours that cover the most of the picture, nearest neighbours merged, largest first. */
export function paletteOf(rgb: number[][], k = 5): { hex: string; share: number }[] {
  if (!rgb.length) return [];
  const lab = rgb.map(toLab), centres: number[][] = [];
  const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Start from the middle, then always from the colour least like the ones already chosen: the same picture always gives the same palette.
  centres.push([0, 1, 2].map((i) => lab.reduce((s, c) => s + c[i], 0) / lab.length));
  while (centres.length < k + 2) { let far = lab[0], most = -1; for (const c of lab) { const d = Math.min(...centres.map((x) => d2(x, c))); if (d > most) { most = d; far = c; } } if (most < 1e-4) break; centres.push([...far]); }
  let own: number[] = [];
  for (let round_ = 0; round_ < 12; round_++) {
    own = lab.map((c) => { let b = 0; for (let j = 1; j < centres.length; j++) if (d2(centres[j], c) < d2(centres[b], c)) b = j; return b; });
    centres.forEach((c, j) => { const mine = lab.filter((_, i) => own[i] === j); if (mine.length) for (let q = 0; q < 3; q++) c[q] = mine.reduce((s, x) => s + x[q], 0) / mine.length; });
  }
  let out = centres.map((c, j) => ({ c, n: own.filter((o) => o === j).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) if (d2(out[i].c, out[j].c) < 0.0032) { out[i].n += out[j].n; out.splice(j, 1); }
  out = out.sort((a, b) => b.n - a.n).slice(0, k);
  return out.map((x) => ({ hex: hex(...fromLab(x.c)), share: round(x.n / rgb.length, 3) }));
}
/**
 * A colour to stand behind a picture, made from the colour a reference shows most: its hue, dark or light like the reference, and
 * calm enough for words. A reference with colour gives its main colour, one without gives a neutral.
 */
export function groundFrom(palette: { hex: string; share: number }[], bright: boolean): string | null {
  if (!palette.length) return null;
  const all = palette.map((c) => { const [, a, b] = toLab(rgbOf(c.hex)); return { a, b, share: c.share, c: Math.hypot(a, b) }; }).sort((x, y) => y.share - x.share), main = all.find((x) => x.c >= 0.035 && x.share >= all[0].share * 0.6) ?? all[0], k = Math.min(1, (bright ? 0.04 : 0.07) / Math.max(1e-6, main.c));
  return hex(...fromLab([bright ? 0.93 : 0.28, main.a * k, main.b * k]));
}
const lin = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const gam = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function toLab([r8, g8, b8]: number[]): number[] {
  const r = lin(r8), g = lin(g8), b = lin(b8), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]: number[]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
