/** Small colour helpers. Hex and rgb() are read here; names, hsl() and the rest are left to the canvas, which knows them all. */
export type Rgba = [number, number, number, number];
let canvas: (() => CanvasRenderingContext2D) | null = null;
export function readColoursWith(c: () => CanvasRenderingContext2D): void { canvas ??= c; }
const named = new Map<string, Rgba>([['transparent', [0, 0, 0, 0]], ['black', [0, 0, 0, 1]], ['white', [255, 255, 255, 1]]]);

export function parseColour(c: string): Rgba {
  const s = c.trim().toLowerCase();
  const known = named.get(s);
  if (known) return [...known];
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((h) => h + h).join('') : hex;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(s)?.[1];
  if (fn) {
    const [r, g, b, a = 1] = fn.split(/[\s,/]+/).filter(Boolean).map((v, i) => (v.endsWith('%') ? (parseFloat(v) / 100) * (i < 3 ? 255 : 1) : parseFloat(v)));
    if ([r, g, b, a].every(Number.isFinite)) return [r, g, b, a];
  }
  if (!canvas) return [0, 0, 0, 1];
  const ctx = canvas();
  ctx.fillStyle = '#000000';
  ctx.fillStyle = s; // Ignored when it is not a colour, which leaves black.
  const read = String(ctx.fillStyle), out: Rgba = /^(#|rgb)/.test(read) && read !== s ? parseColour(read) : [0, 0, 0, 1];
  named.set(s, out);
  return [...out];
}
export const css = ([r, g, b, a]: Rgba): string => (a >= 1 ? `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})` : `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.max(0, a).toFixed(4)})`);
export const fade = (c: string, a: number): string => { const p = parseColour(c); return css([p[0], p[1], p[2], p[3] * a]); };
export function blendColour(a: string, b: string, t: number): string {
  const x = parseColour(a), y = parseColour(b);
  return css([0, 1, 2, 3].map((i) => x[i] + (y[i] - x[i]) * t) as Rgba);
}
/** Perceived lightness, 0 dark to 1 light. */
export function lightness(c: string): number { const [r, g, b] = parseColour(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }
/** Black or white, whichever reads better on this colour. */
export const readableOn = (c: string): string => (lightness(c) > 0.55 ? '#111111' : '#ffffff');
