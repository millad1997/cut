import { noise1, rand, type AnimContext, type TextureClip } from '@cut/core';
import { asImage, context, drawHeld, type Bitmap } from './cache.ts';
import { blendColour, fade, parseColour, type Rgba } from './colour.ts';
import { currentMatrix, matScale, val } from './geometry.ts';
import type { Ctx2D, Env } from './types.ts';

export interface TextureParam { key: string; label: string; min: number; max: number; step: number; default: number }
const P = (key: string, label: string, min: number, max: number, step: number, def: number): TextureParam => ({ key, label, min, max, step, default: def });
export const TEXTURE_PARAMS: Record<TextureClip['texture'], TextureParam[]> = {
  solid: [],
  gradient: [P('angle', 'Angle', 0, 360, 1, 180), P('radial', 'Radial', 0, 1, 1, 0), P('grain', 'Grain', 0, 1, 0.01, 0.12)],
  mesh: [P('speed', 'Movement', 0, 4, 0.05, 1), P('softness', 'Softness', 0.3, 1.5, 0.05, 0.85), P('grain', 'Grain', 0, 1, 0.01, 0.15)],
  noise: [P('amount', 'Amount', 0, 1, 0.01, 0.25), P('size', 'Grain size', 1, 12, 0.5, 2), P('fps', 'Changes per second', 0, 30, 1, 12)],
  paper: [P('amount', 'Texture', 0, 1, 0.01, 0.5), P('size', 'Fibre size', 1, 8, 0.5, 2)],
  grid: [P('size', 'Cell size', 8, 400, 1, 90), P('width', 'Line width', 0.5, 20, 0.5, 2), P('offsetX', 'Shift across', -400, 400, 1, 0), P('offsetY', 'Shift down', -400, 400, 1, 0)],
  dots: [P('size', 'Spacing', 8, 400, 1, 54), P('radius', 'Dot radius', 0.5, 100, 0.5, 4), P('offsetX', 'Shift across', -400, 400, 1, 0), P('offsetY', 'Shift down', -400, 400, 1, 0)],
  stripes: [P('size', 'Stripe width', 4, 600, 1, 80), P('angle', 'Angle', 0, 180, 1, 45), P('offset', 'Shift', -600, 600, 1, 0)],
  rays: [P('count', 'Rays', 4, 60, 1, 18), P('spin', 'Turns per second', -1, 1, 0.01, 0.02), P('x', 'Centre across', 0, 1, 0.01, 0.5), P('y', 'Centre down', 0, 1, 0.01, 0.5)],
};

/** Grey noise tile centred on mid grey, alpha encodes strength. Tiles without visible seams because it is pure noise. */
export function noiseTile(env: Env, seed: number, size = 256, soft = false): Bitmap {
  return env.cache.bitmap(`noise|${seed}|${size}|${soft}`, () => {
    const s = env.cache.create(size, size), c = context(s), img = c.createImageData(size, size), d = img.data;
    const v = new Float32Array(size * size);
    for (let i = 0; i < v.length; i++) v[i] = rand(seed, i) + rand(seed + 9, i) - 1;
    const at = (x: number, y: number) => v[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // Paper fibres: noise stretched along two directions.
      const n = soft ? (at(x, y) + at(x + 1, y) + at(x + 2, y) + at(x + 3, y) + at(x, y + 1) + at(x, y + 2) + at(x + 1, y + 1)) / 3.4 : at(x, y);
      d[i] = d[i + 1] = d[i + 2] = n > 0 ? 255 : 0;
      d[i + 3] = Math.min(255, Math.abs(n) * 255);
    }
    c.putImageData(img, 0, 0);
    return { surface: s, ox: 0, oy: 0, density: 1 };
  });
}
/** Film-like grain over a rectangle. `px` is the size of one grain in local units. */
export function drawGrain(ctx: Ctx2D, env: Env, w: number, h: number, amount: number, px: number, seed: number, soft = false): void {
  if (amount <= 0) return;
  const tile = noiseTile(env, soft ? 77 : 1 + (seed % 6), 256, soft), side = 256 * px, alpha = ctx.globalAlpha;
  const ox = -rand(seed, 1) * side, oy = -rand(seed, 2) * side;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
  ctx.globalAlpha = alpha * Math.min(1, amount);
  ctx.imageSmoothingEnabled = px !== 1; ctx.imageSmoothingQuality = 'low';
  const pat = ctx.createPattern(asImage(tile.surface), 'repeat');
  if (pat) { ctx.translate(ox, oy); ctx.scale(px, px); ctx.fillStyle = pat; ctx.fillRect(-ox / px, -oy / px, w / px, h / px); }
  ctx.restore();
}

function stops(g: CanvasGradient, colors: string[]): CanvasGradient {
  if (colors.length === 1) { g.addColorStop(0, colors[0]); g.addColorStop(1, colors[0]); }
  else colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  return g;
}

export function drawTexture(ctx: Ctx2D, env: Env, c: TextureClip, f: number, a: AnimContext): void {
  const params = TEXTURE_PARAMS[c.texture].map((d) => val(env, c.params[d.key], f, a, d.default));
  const moves = c.texture === 'mesh' || c.texture === 'rays' || c.texture === 'noise' || c.texture === 'solid';
  if (moves || env.moving || c.colors.some((x) => parseColour(x)[3] < 1)) paint(ctx, env, c, f, a);
  else drawHeld(ctx, env.cache, `tex|${c.texture}|${c.seed}|${c.colors.join()}|${params.join()}`, [0, 0, c.box[0], c.box[1]], (x) => paint(x, env, c, f, a));
}
function paint(ctx: Ctx2D, env: Env, c: TextureClip, f: number, a: AnimContext): void {
  const [w, h] = c.box, col = c.colors, sec = f / env.fps;
  const p = (key: string) => { const d = TEXTURE_PARAMS[c.texture].find((x) => x.key === key)!; return val(env, c.params[key], f, a, d.default); };
  const k = matScale(currentMatrix(ctx)) || 1;
  switch (c.texture) {
    case 'solid': ctx.fillStyle = col[0]; ctx.fillRect(0, 0, w, h); break;
    case 'gradient': {
      let g: CanvasGradient;
      if (p('radial') >= 0.5) g = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h / 2, Math.hypot(w, h) * 0.55);
      else { const r = ((p('angle') - 90) * Math.PI) / 180, l = (Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r))) / 2; g = ctx.createLinearGradient(w / 2 - Math.cos(r) * l, h / 2 - Math.sin(r) * l, w / 2 + Math.cos(r) * l, h / 2 + Math.sin(r) * l); }
      ctx.fillStyle = stops(g, col); ctx.fillRect(0, 0, w, h);
      // A trace of noise hides the banding H.264 would otherwise add to a smooth ramp.
      drawGrain(ctx, env, w, h, p('grain') * 0.16, 1 / k, c.seed);
      break;
    }
    case 'mesh': mesh(ctx, env, c, w, h, sec * p('speed'), p('softness')); drawGrain(ctx, env, w, h, p('grain') * 0.16, 1 / k, c.seed); break;
    case 'noise': {
      ctx.fillStyle = col[0]; ctx.fillRect(0, 0, w, h);
      const rate = p('fps');
      drawGrain(ctx, env, w, h, p('amount'), p('size') * 0.5, c.seed * 131 + (rate > 0 ? Math.floor(sec * rate) : 0));
      break;
    }
    case 'paper': {
      ctx.fillStyle = col[0]; ctx.fillRect(0, 0, w, h);
      const amount = p('amount'), size = p('size');
      drawGrain(ctx, env, w, h, amount * 0.1, size * 0.8, c.seed * 7, true);
      drawGrain(ctx, env, w, h, amount * 0.05, size * 0.5, c.seed * 7 + 3);
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.62);
      const edge = col[1] ?? '#000000';
      g.addColorStop(0, fade(edge, 0)); g.addColorStop(1, fade(edge, 0.1 * amount));
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'grid': case 'dots': {
      ctx.fillStyle = col[0]; ctx.fillRect(0, 0, w, h);
      const s = Math.max(4, p('size')), ink = col[1] ?? blendColour(col[0], '#808080', 0.35), mod = (v: number) => ((v % s) + s) % s;
      const ox = mod(w / 2 + p('offsetX')), oy = mod(h / 2 + p('offsetY'));
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      ctx.fillStyle = ink;
      ctx.beginPath();
      if (c.texture === 'grid') { const t = p('width'); for (let x = ox - s; x <= w + s; x += s) ctx.rect(x - t / 2, 0, t, h); for (let y = oy - s; y <= h + s; y += s) ctx.rect(0, y - t / 2, w, t); ctx.fill('nonzero'); }
      else { const r = p('radius'); for (let y = oy - s; y <= h + s; y += s) for (let x = ox - s; x <= w + s; x += s) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); } ctx.fill(); }
      ctx.restore();
      break;
    }
    case 'stripes': {
      const s = Math.max(2, p('size')), n = Math.max(2, col.length), ang = (p('angle') * Math.PI) / 180, reach = Math.hypot(w, h) / 2 + s * n;
      const colours = col.length > 1 ? col : [col[0], blendColour(col[0], '#808080', 0.2)];
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      ctx.fillStyle = colours[0]; ctx.fillRect(0, 0, w, h);
      ctx.translate(w / 2, h / 2); ctx.rotate(ang);
      const off = ((p('offset') % (s * n)) + s * n) % (s * n);
      for (let i = 1; i < n; i++) { ctx.fillStyle = colours[i]; ctx.beginPath(); for (let x = -reach - s * n + off + i * s; x < reach; x += s * n) ctx.rect(x, -reach, s, reach * 2); ctx.fill(); }
      ctx.restore();
      break;
    }
    case 'rays': {
      const n = Math.round(p('count')), cx = w * p('x'), cy = h * p('y'), reach = Math.hypot(w, h), turn = sec * p('spin') * Math.PI * 2 + c.seed;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      ctx.fillStyle = col[0]; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = col[1] ?? blendColour(col[0], '#ffffff', 0.14);
      ctx.beginPath();
      for (let i = 0; i < n; i++) { const q = turn + (i / n) * Math.PI * 2, d = Math.PI / n / 2; ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(q - d) * reach, cy + Math.sin(q - d) * reach); ctx.lineTo(cx + Math.cos(q + d) * reach, cy + Math.sin(q + d) * reach); }
      ctx.fill();
      ctx.restore();
      break;
    }
  }
}

/** Slowly drifting blobs of colour, computed per pixel on a tiny grid and enlarged. */
function mesh(ctx: Ctx2D, env: Env, c: TextureClip, w: number, h: number, sec: number, softness: number): void {
  const long = 72, W = Math.max(8, Math.round(w >= h ? long : (long * w) / h)), H = Math.max(8, Math.round(h >= w ? long : (long * h) / w));
  const s = env.cache.scratch(W, H), sc = context(s), img = sc.createImageData(W, H), d = img.data;
  const cols = (c.colors.length > 1 ? c.colors : [c.colors[0], blendColour(c.colors[0], '#ffffff', 0.25), blendColour(c.colors[0], '#000000', 0.25)]).map(parseColour);
  const n = Math.max(5, cols.length + 1), asp = w / h;
  const blobs = Array.from({ length: n }, (_, i) => ({
    x: (0.5 + 0.55 * noise1(sec * 0.09 + i * 7.3, c.seed + i)) * asp, y: 0.5 + 0.55 * noise1(sec * 0.09 + i * 3.1 + 50, c.seed + i + 40),
    r: 1 / (0.16 + 0.12 * rand(c.seed, i)) / softness, c: cols[i % cols.length],
  }));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = ((x + 0.5) / W) * asp, v = (y + 0.5) / H, acc: Rgba = [0, 0, 0, 0];
    let sum = 0;
    for (const b of blobs) { const dist = ((u - b.x) ** 2 + (v - b.y) ** 2) * b.r * b.r * 0.35, g = Math.exp(-dist) + 0.004; sum += g; for (let q = 0; q < 4; q++) acc[q] += b.c[q] * g; }
    const i = (y * W + x) * 4;
    d[i] = acc[0] / sum; d[i + 1] = acc[1] / sum; d[i + 2] = acc[2] / sum; d[i + 3] = (acc[3] / sum) * 255;
  }
  sc.putImageData(img, 0, 0);
  // Enlarge in two steps: one bilinear jump this large would show the grid.
  const mid = env.cache.scratch(W * 4, H * 4), mc = context(mid);
  mc.imageSmoothingQuality = 'high'; mc.drawImage(asImage(s), 0, 0, W * 4, H * 4);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(asImage(mid), 2, 2, W * 4 - 4, H * 4 - 4, 0, 0, w, h);
  env.cache.release(s, mid);
}

