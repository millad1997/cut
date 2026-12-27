/** Reading what people type, and colours as projects store them. */
import { fpsNumber, type Sequence } from '@cut/core';

/** Accepts 1:04:12 (minutes, seconds, frames), 4:12 (seconds, frames), 4.5 (seconds) and 130f. */
export function parseTime(text: string, seq: Pick<Sequence, 'fps'>): number | null {
  const t = text.trim(), fps = fpsNumber(seq.fps);
  if (!t) return null;
  if (/^\d+f$/i.test(t)) return parseInt(t, 10);
  if (/^\d+(\.\d+)?s?$/.test(t)) return Math.round(parseFloat(t) * fps);
  const parts = t.split(/[:.;]/).map(Number);
  if (!parts.length || parts.length > 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [f = 0, s = 0, m = 0, h = 0] = parts.reverse();
  return Math.round((h * 3600 + m * 60 + s) * Math.round(fps) + f);
}

export function parseColor(c: string): { hex: string; alpha: number } {
  const h = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (h) { let v = h[1]; if (v.length <= 4) v = [...v].map((x) => x + x).join(''); return { hex: `#${v.slice(0, 6).toLowerCase()}`, alpha: v.length === 8 ? parseInt(v.slice(6), 16) / 255 : 1 }; }
  const m = /^rgba?\(([^)]+)\)$/i.exec(c.trim());
  if (m) { const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x))); return { hex: `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`, alpha: a }; }
  return { hex: '#ffffff', alpha: 1 };
}
/** Plain hex while solid, rgba() once see-through: the forms the rest of CUT writes. */
export const joinColor = (hex: string, alpha: number): string => { if (alpha >= 0.999) return hex; const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Number(alpha.toFixed(2))})`; };
