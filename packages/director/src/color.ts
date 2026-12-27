/** Contrast maths (WCAG relative luminance) for the colours that looks, brands and checks deal in. */
export interface Rgba { r: number; g: number; b: number; a: number }

export function parseHex(c: string): Rgba | null {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(c.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length < 6) h = [...h].map((x) => x + x).join('');
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}
const linear = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const relativeLuminance = (r: number, g: number, b: number): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
export function luminance(c: string): number { const p = parseHex(c); return p ? relativeLuminance(p.r, p.g, p.b) : 0; }
export const contrastOf = (l1: number, l2: number): number => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
export const contrast = (a: string, b: string): number => contrastOf(luminance(a), luminance(b));
/** Whichever of the two inks reads better on `bg`. */
export const readableOn = (bg: string, light = '#FFFFFF', dark = '#111214'): string => (contrast(bg, light) >= contrast(bg, dark) ? light : dark);
