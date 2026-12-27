/**
 * Draws positioned pieces of text. Every piece is rasterised once into a small cached bitmap (fill, outline and shadow
 * separately) and then moved around, so motion is smooth instead of snapping letter by letter to whole pixels, and
 * blurred shadows cost nothing after the first frame.
 */
import type { Rect, TextStyle } from '@cut/core';
import { gaussian } from './blur.ts';
import { asImage, context, type Bitmap } from './cache.ts';
import { fontString, type Face } from './fonts.ts';
import { apply, currentMatrix, isAxisAligned, matScale, mul, scaling, setMatrix, translate, rotation, type Mat } from './geometry.ts';
import { isJoinedScript, splitGraphemes, textWidth } from './text-layout.ts';
import type { Ctx2D, Env } from './types.ts';

export interface Motion {
  opacity: number; dx: number; dy: number; scale: number; rotation: number; blur: number;
  /** Point the scale and rotation turn around, in the same space as the glyph positions. */
  px: number; py: number;
  /** Only this area is visible (mask reveals). Not moved by the motion itself. */
  clip?: Rect;
}
export const still = (px = 0, py = 0): Motion => ({ opacity: 1, dx: 0, dy: 0, scale: 1, rotation: 0, blur: 0, px, py });
const isStill = (m: Motion): boolean => m.dx === 0 && m.dy === 0 && m.scale === 1 && m.rotation === 0 && m.blur === 0;

export interface Glyph { text: string; face: Face; size: number; color: string; tracking: number; /** Left edge and baseline. */ x: number; y: number; width: number; /** Drawn from right to left. */ rtl: boolean; motion: Motion }
export interface GlyphStyle { stroke?: TextStyle['stroke']; shadow?: TextStyle['shadow'] }

/** Letters are placed one at a time when tracking is set, because Safari has no canvas letter spacing. */
function paint(env: Env, c: Ctx2D, g: Glyph, stroke: boolean): void {
  const put = (s: string, x: number) => (stroke ? c.strokeText(s, x, 0) : c.fillText(s, x, 0));
  if (!g.tracking || g.rtl || isJoinedScript(g.text)) { put(g.text, 0); return; }
  let before = '';
  splitGraphemes(g.text).forEach((ch, i) => {
    // Width of the whole prefix, so kerning pairs survive the tracking.
    const x = textWidth(env, g.face, g.size, before + ch) - textWidth(env, g.face, g.size, ch);
    put(ch, x + i * g.tracking);
    before += ch;
  });
}

type Layer = 'fill' | 'stroke' | 'shadow';

/** Bitmap of one piece at `k` device pixels per unit. (fx, fy) is the sub-pixel part of its resting position. */
function raster(env: Env, g: Glyph, layer: Layer, st: GlyphStyle, k: number, fx: number, fy: number, blur: number): Bitmap {
  const color = layer === 'fill' ? g.color : layer === 'stroke' ? st.stroke!.color : st.shadow!.color;
  const strokeW = layer !== 'fill' && st.stroke ? st.stroke.width * 2 : 0;
  const sigma = (layer === 'shadow' ? st.shadow!.blur / 2 : 0) + blur;
  const key = `g|${layer}|${g.face.family}|${g.face.weight}|${g.face.italic}|${g.size.toFixed(3)}|${g.tracking.toFixed(3)}|${color}|${strokeW}|${sigma.toFixed(2)}|${k.toFixed(4)}|${fx.toFixed(2)}|${fy.toFixed(2)}|${g.rtl ? 'rtl' : ''}|${g.text}`;
  return env.cache.bitmap(key, () => {
    // Blurring adds its own margin, so only sharp bitmaps need the full allowance for swashes and slanted edges.
    const pad = Math.ceil((g.size * (sigma > 0 ? 0.14 : 0.35) + strokeW / 2) * k) + 2;
    const w = Math.ceil(g.width * k) + pad * 2, h = Math.ceil(g.size * 1.5 * k) + pad * 2;
    const oy = pad + Math.ceil(g.size * 1.08 * k);
    const s = env.cache.create(w, h), c = context(s);
    c.setTransform(k, 0, 0, k, pad + fx, oy + fy);
    c.font = fontString(g.face, g.size);
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    c.direction = g.rtl ? 'rtl' : 'ltr';
    if ('fontKerning' in c) c.fontKerning = 'normal';
    // Unhinted outlines and fractional advances: the same shapes in the browser and in Node.
    if ('textRendering' in c) c.textRendering = 'geometricPrecision';
    c.fillStyle = color;
    c.strokeStyle = color;
    if (strokeW) { c.lineWidth = strokeW; c.lineJoin = 'round'; c.lineCap = 'round'; paint(env, c, g, true); }
    if (layer !== 'stroke') paint(env, c, g, false);
    if (sigma * k < 0.25) return { surface: s, ox: pad, oy, density: 1 };
    const b = gaussian(env.cache, s, sigma * k);
    // Keep the reduced bitmap: it is smooth, so enlarging it while drawing loses nothing.
    const keep = env.cache.create(b.surface.width, b.surface.height);
    context(keep).drawImage(asImage(b.surface), 0, 0);
    env.cache.release(b.surface);
    return { surface: keep, ox: pad + b.pad / b.k, oy: oy + b.pad / b.k, density: 1 / b.k };
  });
}

/** Steps of a quarter octave: text that grows slowly keeps reusing one bitmap that is always slightly too large, never too small. */
const quantise = (k: number): number => 2 ** (Math.ceil(Math.log2(k) * 4 - 1e-6) / 4);

export function drawGlyphs(ctx: Ctx2D, env: Env, glyphs: Glyph[], st: GlyphStyle): void {
  const base = currentMatrix(ctx), exact = matScale(base);
  if (exact <= 0 || !glyphs.length) return;
  const snap = !env.moving && isAxisAligned(base) && base[0] > 0 && base[3] > 0;
  if (!snap || !glyphs.every((g) => isStill(g.motion) && g.motion.opacity === 1)) { drawPieces(ctx, env, glyphs, st, base, snap); return; }

  // Text at rest is flattened into one bitmap: most frames of most videos show text that is standing still.
  const pad = Math.ceil(((st.shadow ? st.shadow.blur * 1.7 + Math.max(Math.abs(st.shadow.x), Math.abs(st.shadow.y)) : 0) + (st.stroke?.width ?? 0) + Math.max(...glyphs.map((g) => g.size)) * 0.4) * exact) + 4;
  const at = glyphs.map((g) => apply(base, g.x, g.y)), h = (g: Glyph) => g.size * exact;
  const x0 = Math.floor(Math.min(...at.map((p) => p[0]))) - pad, y0 = Math.floor(Math.min(...glyphs.map((g, i) => at[i][1] - h(g)))) - pad;
  const x1 = Math.ceil(Math.max(...glyphs.map((g, i) => at[i][0] + g.width * exact))) + pad, y1 = Math.ceil(Math.max(...glyphs.map((g, i) => at[i][1] + h(g) * 0.35))) + pad;
  const fx = base[4] - Math.floor(base[4]), fy = base[5] - Math.floor(base[5]);
  const key = `text|${exact.toFixed(5)}|${fx.toFixed(3)}|${fy.toFixed(3)}|${JSON.stringify([st, glyphs.map((g) => [g.text, g.face, g.size, g.color, g.tracking, g.x, g.y, g.rtl])])}`;
  const b = env.cache.bitmap(key, () => {
    const s = env.cache.create(x1 - x0, y1 - y0), c = context(s), moved: Mat = [base[0], 0, 0, base[3], base[4] - x0, base[5] - y0];
    setMatrix(c, moved);
    drawPieces(c, env, glyphs, st, moved, true);
    return { surface: s, ox: Math.floor(base[4]) - x0, oy: Math.floor(base[5]) - y0, density: 1 };
  });
  ctx.save();
  setMatrix(ctx, [1, 0, 0, 1, 0, 0]);
  ctx.drawImage(asImage(b.surface), Math.floor(base[4]) - b.ox, Math.floor(base[5]) - b.oy);
  ctx.restore();
}

function drawPieces(ctx: Ctx2D, env: Env, glyphs: Glyph[], st: GlyphStyle, base: Mat, snap: boolean): void {
  const alpha = ctx.globalAlpha, exact = matScale(base);
  const pass = (layer: Layer) => {
    for (const g of glyphs) {
      const m = g.motion;
      if (m.opacity <= 0.002 || !g.text) continue;
      const resting = snap && isStill(m);
      // Any text that will come to rest uses the bitmap it will rest with, so the last step of the move is seamless.
      const k = snap && m.scale <= 1.0001 ? exact : quantise(exact * m.scale);
      // Resting position to the nearest eighth of a pixel; the fraction is baked into the bitmap.
      const [rx, ry] = apply(base, g.x, g.y).map((v) => Math.round(v * 8) / 8);
      const ix = Math.floor(rx), iy = Math.floor(ry), fx = snap ? rx - ix : 0, fy = snap ? ry - iy : 0;
      const b = raster(env, g, layer, st, k, fx, fy, m.blur);
      const sx = layer === 'shadow' ? st.shadow!.x : 0, sy = layer === 'shadow' ? st.shadow!.y : 0;
      const soft = layer === 'shadow' || m.blur > 0;
      ctx.save();
      ctx.globalAlpha = alpha * m.opacity;
      if (m.clip) { ctx.beginPath(); ctx.rect(...m.clip); ctx.clip(); }
      if (resting && !soft) {
        setMatrix(ctx, [1, 0, 0, 1, 0, 0]);
        ctx.drawImage(asImage(b.surface), ix - b.ox, iy - b.oy);
      } else {
        const turn: Mat = m.scale === 1 && !m.rotation ? translate(m.dx, m.dy) : mul(translate(m.dx + m.px, m.dy + m.py), mul(rotation(m.rotation), mul(scaling(m.scale), translate(-m.px, -m.py))));
        setMatrix(ctx, mul(base, mul(turn, translate(g.x + sx, g.y + sy))));
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = m.scale * exact < k * 0.6 ? 'medium' : 'low';
        const q = 1 / k; // bitmap pixels back to sequence units
        ctx.drawImage(asImage(b.surface), (-b.ox - fx) * q, (-b.oy - fy) * q, b.surface.width * b.density * q, b.surface.height * b.density * q);
      }
      ctx.restore();
    }
  };
  // Whole passes, so one letter's shadow or outline never lands on its neighbour's face.
  if (st.shadow) pass('shadow');
  if (st.stroke && st.stroke.width > 0) pass('stroke');
  pass('fill');
}
