/**
 * Generic product mock-ups drawn from scratch. They deliberately resemble no particular manufacturer: even bezels,
 * no notch or island, no coloured window buttons, no marks.
 *
 * The clip's box is the SCREEN; the frame is drawn around it, so camera maths and highlights never depend on the device.
 */
import type { Capture, DeviceFrame, Rect } from '@cut/core';
import type { z } from 'zod';
import { gaussian } from './blur.ts';
import { asImage, context } from './cache.ts';
import { fontString, resolveFace } from './fonts.ts';
import { roundRectPath } from './geometry.ts';
import { textWidth } from './text-layout.ts';
import type { Ctx2D, Env } from './types.ts';

export type Device = z.infer<typeof DeviceFrame>;
export interface Insets { top: number; right: number; bottom: number; left: number; /** Corner radius of the screen. */ radius: number }

/** How far the frame reaches beyond a w×h screen. */
export function deviceInsets(d: Device, w: number, h: number): Insets {
  const m = Math.min(w, h);
  switch (d) {
    case 'phone': { const b = m * 0.034; return { top: b, right: b, bottom: b, left: b, radius: m * 0.105 }; }
    case 'browser': return { top: Math.max(34, Math.min(w * 0.062, h * 0.14)), right: 0, bottom: 0, left: 0, radius: 0 };
    case 'laptop': { const b = m * 0.028; return { top: b, right: b, bottom: b + m * 0.075, left: b, radius: m * 0.012 }; }
    default: return { top: 0, right: 0, bottom: 0, left: 0, radius: d === 'card' ? m * 0.035 : 0 };
  }
}

/** Soft shadow around an opaque rounded rectangle. Only the part that shows is drawn, from a small cached bitmap. */
export function rectShadow(ctx: Ctx2D, env: Env, r: Rect, radius: number, o: { blur: number; x: number; y: number; alpha: number; color?: string }): void {
  const sigma = o.blur / 2, k = Math.min(1, 2.5 / sigma), pad = Math.ceil(sigma * 3 * k) + 2;
  const b = env.cache.bitmap(`rect-shadow|${r[2].toFixed(1)}|${r[3].toFixed(1)}|${radius.toFixed(1)}|${o.blur.toFixed(1)}|${o.color ?? ''}`, () => {
    const s = env.cache.create(Math.ceil(r[2] * k) + pad * 2, Math.ceil(r[3] * k) + pad * 2), c = context(s);
    c.setTransform(k, 0, 0, k, pad, pad);
    c.fillStyle = o.color ?? '#000';
    c.beginPath(); roundRectPath(c, 0, 0, r[2], r[3], radius); c.fill();
    const g = gaussian(env.cache, s, sigma * k);
    return { surface: g.surface, ox: pad + g.pad, oy: pad + g.pad, density: 1 };
  });
  const W = b.surface.width, H = b.surface.height, X = r[0] + o.x - b.ox / k, Y = r[1] + o.y - b.oy / k;
  // The opaque middle, inset by the corner radius, hides the shadow; four strips around it are enough.
  const hole: Rect = [r[0] + radius * 0.4 + 1, r[1] + radius * 0.4 + 1, r[2] - radius * 0.8 - 2, r[3] - radius * 0.8 - 2];
  const x0 = Math.max(0, (hole[0] - X) * k), y0 = Math.max(0, (hole[1] - Y) * k), x1 = Math.min(W, (hole[0] + hole[2] - X) * k), y1 = Math.min(H, (hole[1] + hole[3] - Y) * k);
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * o.alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  const strip = (sx: number, sy: number, sw: number, sh: number) => { if (sw > 0 && sh > 0) ctx.drawImage(asImage(b.surface), sx, sy, sw, sh, X + sx / k, Y + sy / k, sw / k, sh / k); };
  if (x1 <= x0 || y1 <= y0) strip(0, 0, W, H);
  else { strip(0, 0, W, y0); strip(0, y1, W, H - y1); strip(0, y0, x0, y1 - y0); strip(x1, y0, W - x1, y1 - y0); }
  ctx.globalAlpha = alpha;
}

/** Everything behind the screen: shadow and body. */
export function drawDeviceBack(ctx: Ctx2D, env: Env, d: Device, w: number, h: number, radius: number): void {
  if (d === 'none') return;
  const i = deviceInsets(d, w, h), m = Math.min(w, h), u = m / 1080;
  const outer: Rect = [-i.left, -i.top, w + i.left + i.right, h + i.top + i.bottom];
  if (d === 'phone') {
    const R = radius + i.left;
    rectShadow(ctx, env, outer, R, { blur: 120 * u, x: 0, y: 44 * u, alpha: 0.42 });
    // Side keys sit behind the body so only a sliver shows.
    ctx.fillStyle = '#2b2d33';
    const key = (x: number, y: number, len: number) => { ctx.beginPath(); roundRectPath(ctx, x, y, 14 * u, len, 5 * u); ctx.fill(); };
    key(w + i.right - 8 * u, h * 0.24, h * 0.085); key(-i.left - 6 * u, h * 0.2, h * 0.05); key(-i.left - 6 * u, h * 0.265, h * 0.05);
    const g = ctx.createLinearGradient(outer[0], 0, outer[0] + outer[2], 0);
    g.addColorStop(0, '#5b5e67'); g.addColorStop(0.045, '#17181c'); g.addColorStop(0.955, '#17181c'); g.addColorStop(1, '#4b4e56');
    ctx.fillStyle = g;
    ctx.beginPath(); roundRectPath(ctx, ...outer, R); ctx.fill();
    ctx.fillStyle = '#08090b';
    ctx.beginPath(); roundRectPath(ctx, outer[0] + 5 * u, outer[1] + 5 * u, outer[2] - 10 * u, outer[3] - 10 * u, R - 5 * u); ctx.fill();
  } else if (d === 'laptop') {
    const lip = m * 0.075, body: Rect = [-i.left, -i.top, w + i.left * 2, h + i.top * 2];
    const deck: Rect = [-w * 0.075, h + i.top, w * 1.15, lip * 0.62];
    rectShadow(ctx, env, [deck[0], deck[1] - 4 * u, deck[2], deck[3]], lip * 0.3, { blur: 90 * u, x: 0, y: 34 * u, alpha: 0.4 });
    ctx.fillStyle = '#111216';
    ctx.beginPath(); ctx.roundRect(...body, [m * 0.03, m * 0.03, 0, 0]); ctx.fill();
    ctx.strokeStyle = '#4a4d55'; ctx.lineWidth = 2.5 * u; ctx.stroke();
    const g = ctx.createLinearGradient(0, deck[1], 0, deck[1] + deck[3]);
    g.addColorStop(0, '#d3d5da'); g.addColorStop(0.2, '#aeb1b8'); g.addColorStop(1, '#6d7078');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.roundRect(...deck, [3 * u, 3 * u, lip * 0.5, lip * 0.5]); ctx.fill();
    ctx.fillStyle = 'rgba(15,17,21,0.5)';
    ctx.fillRect(w * 0.06, deck[1], w * 0.88, 3 * u);
  } else {
    rectShadow(ctx, env, outer, radius, { blur: 90 * u, x: 0, y: 30 * u, alpha: d === 'card' ? 0.3 : 0.34 });
    ctx.fillStyle = d === 'browser' ? '#eceef1' : '#ffffff';
    ctx.beginPath(); roundRectPath(ctx, ...outer, radius); ctx.fill();
  }
}

/** What to write in the address bar: the real host, or the page title for a local address nobody would recognise. */
function addressText(cap: Capture): string {
  try {
    const u = new URL(cap.finalUrl || cap.url);
    if (/^(localhost|127\.|0\.0\.0\.0|\[::1\]|192\.168\.|10\.)/.test(u.hostname) || u.protocol === 'file:') return cap.pageTitle || cap.name;
    return u.hostname.replace(/^www\./, '');
  } catch { return cap.pageTitle || cap.name; }
}

/** Browser bar and edge lines that sit over the picture. */
export function drawDeviceFront(ctx: Ctx2D, env: Env, d: Device, w: number, h: number, radius: number, cap: Capture): void {
  const u = Math.min(w, h) / 1080;
  if (d === 'card' || d === 'browser') {
    const top = d === 'browser' ? deviceInsets(d, w, h).top : 0;
    ctx.strokeStyle = 'rgba(15,18,25,0.14)'; ctx.lineWidth = Math.max(1, 2 * u);
    ctx.beginPath(); roundRectPath(ctx, 0, -top, w, h + top, radius); ctx.stroke();
  }
  if (d !== 'browser') return;
  const bar = deviceInsets(d, w, h).top, mid = -bar / 2;
  ctx.fillStyle = 'rgba(15,18,25,0.1)';
  ctx.fillRect(0, -Math.max(1, 2 * u), w, Math.max(1, 2 * u));
  ctx.strokeStyle = '#7a808b'; ctx.lineWidth = Math.max(1.5, bar * 0.045); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const s = bar * 0.13;
  const chevron = (x: number, dir: number) => { ctx.beginPath(); ctx.moveTo(x + s * 0.5 * dir, mid - s); ctx.lineTo(x - s * 0.5 * dir, mid); ctx.lineTo(x + s * 0.5 * dir, mid + s); ctx.stroke(); };
  chevron(bar * 0.62, 1);
  ctx.globalAlpha *= 0.45; chevron(bar * 1.2, -1); ctx.globalAlpha /= 0.45;
  const pw = Math.min(w * 0.58, w - bar * 3.6), px = (w - pw) / 2, ph = bar * 0.6;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); roundRectPath(ctx, px, mid - ph / 2, pw, ph, ph / 2); ctx.fill();
  const face = resolveFace(env, 'Inter', 500, false), size = bar * 0.29;
  let text = addressText(cap);
  while (text.length > 4 && textWidth(env, face, size, text) > pw - ph) text = `${text.slice(0, -2).trimEnd()}…`;
  ctx.font = fontString(face, size); ctx.fillStyle = '#3c424d'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, w / 2, mid + size * 0.36);
}
