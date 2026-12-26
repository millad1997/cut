/**
 * Film looks: a set, its lamps, its type and its sound. Each starts from one of CUT's looks and takes its colours from the
 * page being filmed (or the brand kit), so the room always belongs to the product in it.
 */
import { withBrand, contrast, getLook, luminance, parseHex, LOOKS, type Look } from '@cut/director';
import type { Project, Scene3DClip, TextStyle } from '@cut/core';
import { FONT_FAMILIES } from '@cut/renderer';

export interface FilmLook {
  id: string; label: string; base: Look;
  /** The room is brighter than it is dark. */
  day: boolean;
  background: string; floor: { color: string; reflect: number; fade: number };
  lights: Scene3DClip['lights'];
  ink: string; muted: string; accent: string;
  display: TextStyle; label2: TextStyle;
  /** Beds that suit the room, best first. The film takes the first one with a clear breath before its turn. */
  beds: string[]; bedGain: number;
  /** Light through a window, thrown on the wall behind everything. */
  window: string | null;
  /** Lens width used for close shots. */
  lens: number;
  notes: string[];
}

type Rgb = [number, number, number];
const rgb = (c: string): Rgb => { const p = parseHex(c); return p ? [p.r, p.g, p.b] : [128, 128, 128]; };
const hex = (c: Rgb): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const blend = (a: string, b: string, t: number): string => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as Rgb); };
const saturation = (c: string): number => { const [r, g, b] = rgb(c), hi = Math.max(r, g, b), lo = Math.min(r, g, b); return hi ? (hi - lo) / hi : 0; };
/** Same hue at a chosen brightness (0–255 for the strongest channel). */
const at = (c: string, level: number): string => { const v = rgb(c), hi = Math.max(...v, 1); return hex(v.map((x) => (x / hi) * level) as Rgb); };

const SERIF = /serif|georgia|times|garamond|baskerville|palatino|didot|caslon|bodoni|playfair|lora|merriweather|fraunces|newsreader|tiempos|charter|cambria/i;
/** The site's strongest colour that is not its paper or its ink. */
function accentOf(colors: string[]): string | null {
  const strong = colors.filter((c) => saturation(c) > 0.35 && luminance(c) > 0.02 && luminance(c) < 0.85);
  return strong.sort((a, b) => saturation(b) * Math.sqrt(luminance(b)) - saturation(a) * Math.sqrt(luminance(a)))[0] ?? null;
}

export function filmLook(p: Project, wanted?: string): FilmLook {
  const look = choose(p, wanted), brand = p.brand.colors.find((c) => parseHex(c) && saturation(c) > 0.3);
  if (!brand) return look;
  // A brand colour lights the set from behind and marks the small type, where it can still be read.
  look.lights = look.lights.map((l) => (l.type === 'rim' ? { ...l, color: blend(at(brand, 235), '#ffffff', look.day ? 0.4 : 0.1) } : l));
  if (contrast(brand, look.background) >= 4.5) look.label2 = { ...look.label2, color: brand };
  else look.notes.push(`The brand colour ${brand} is too close to the background to be read as type, so it only lights the scene.`);
  return look;
}
function choose(p: Project, wanted?: string): FilmLook {
  const site = p.sites[0], colors = [...p.brand.colors, ...(site?.colors ?? [])].filter((c) => parseHex(c)), asked = wanted ?? (p.brief.look !== 'auto' ? p.brief.look : ''), notes: string[] = [];
  const serif = site?.fonts.length ? SERIF.test(site.fonts[0]) && !/sans/i.test(site.fonts[0]) : false;
  const id = asked && (LOOKS[asked] || p.looks[asked]) ? asked : serif ? 'editorial' : 'premium-minimal';
  // Colours are weighed against the film's own set, in filmLook; here the brand only brings its typefaces.
  const { look: base, notes: said } = withBrand(getLook(id, p.looks), { ...p.brand, colors: [] }, FONT_FAMILIES);
  notes.push(...said);
  const paper = colors.find((c) => luminance(c) > 0.7) ?? '#f1f0ec', dark = [...colors].filter((c) => luminance(c) < 0.12).sort((a, b) => saturation(b) - saturation(a))[0] ?? '#15181c', accent = p.brand.colors.find((c) => saturation(c) > 0.3) ?? accentOf(site?.colors ?? []) ?? base.palette.accent;
  const type = (o: Partial<TextStyle>): TextStyle => ({ ...base.type.hook, align: 'left', uppercase: base.type.hook.uppercase, box: undefined, stroke: undefined, shadow: undefined, highlight: undefined, ...o });

  // A dark page belongs in a dark room, whatever its type.
  const night = luminance(site?.colors[0] ?? '#ffffff') < 0.18;
  if ((id === 'editorial' && !night) || id === 'handmade') {
    // Morning: a pale room in the page's own paper, one large window, long soft shadows.
    const room = id === 'handmade' ? base.palette.ground : blend(paper, '#d9d2c6', 0.42), ink = [...colors, '#1c1a20'].sort((a, b) => luminance(a) - luminance(b))[0];
    return {
      id, label: 'Daylight', base, day: true, background: room, floor: { color: blend(room, '#ffffff', 0.12), reflect: 0.1, fade: 260 },
      lights: [{ type: 'ambient', color: '#ffffff', intensity: 0.62 }, { type: 'key', pos: [-1500, 1500, 1250], color: '#fff3e2', intensity: 0.62 }, { type: 'rim', pos: [1500, 1200, 300], color: '#dfe6ff', intensity: 0.12 }],
      ink, muted: blend(ink, room, 0.42), accent: contrast(accent, room) >= 3 ? accent : blend(accent, '#000000', 0.35),
      display: type({ family: base.type.hook.family, color: ink, lineHeight: 1 }), label2: { ...base.type.label, align: 'left', uppercase: false, box: undefined, color: blend(ink, room, 0.35) },
      beds: base.sound.beds, bedGain: 0, window: blend(room, '#ffffff', 0.75), lens: 26, notes,
    };
  }
  // Evening: a deep room in the page's darkest colour. The interface is the brightest thing in it.
  const flat = id === 'fast-tutorial' || id === 'experimental', hue = flat ? base.palette.ground : saturation(dark) > 0.12 ? dark : blend(dark, accent, 0.18);
  const room = flat ? base.palette.ground : at(hue, night ? 66 : 30), light = blend(paper, '#ffffff', 0.35), ink = flat ? base.palette.ink : light, spark = contrast(accent, room) >= 3 ? accent : blend(accent, '#ffffff', 0.45), pale = luminance(room) > 0.4;
  return {
    id, label: flat ? base.label : 'Evening', base, day: false, background: room, floor: { color: flat ? blend(room, '#000000', 0.08) : at(hue, night ? 58 : 36), reflect: flat ? 0.12 : 0.34, fade: 420 },
    lights: [{ type: 'ambient', color: '#ffffff', intensity: 0.5 }, { type: 'key', pos: [-1500, 1700, 1500], color: '#fff0dc', intensity: pale ? 0.5 : 0.85 }, { type: 'rim', pos: [1500, 620, -1500], color: at(blend(hue, night ? accent : paper, night ? 0.7 : 0.35), 235), intensity: pale ? 0.2 : night ? 0.95 : 0.8 }],
    ink, muted: blend(ink, room, 0.45), accent: spark,
    display: type({ color: ink }), label2: { ...base.type.label, align: 'left', uppercase: false, box: undefined, color: blend(ink, room, 0.35) },
    beds: id === 'premium-minimal' ? ['circuit', ...base.sound.beds] : base.sound.beds, bedGain: 0, window: null, lens: 34, notes,
  };
}
