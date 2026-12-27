import { ease, mapTime, type AnimContext, type Anchor, type Capture, type CaptureClip, type Rect, type Vec3 } from '@cut/core';
import { context } from './cache.ts';
import { deviceInsets, drawDeviceBack, drawDeviceFront, type Insets } from './device.ts';
import { fontString, resolveFace } from './fonts.ts';
import { clamp, inflate, mix, roundRectPath, val } from './geometry.ts';
import { captureScale, drawPicture, fetchPicture, wholeFrame, type Picture } from './media.ts';
import { drawPointer, pointerAt, pointerHits, type Hit } from './pointer.ts';
import { captureFrameAt } from './requests.ts';
import { lightness, readableOn } from './colour.ts';
import { isRtl, textWidth } from './text-layout.ts';
import type { Ctx2D, Env } from './types.ts';
import { warn } from './types.ts';

/** Anchor position at source second `t`, or null while the element is not on the page. */
export function anchorRectAt(a: Anchor, t: number): Rect | null {
  const k = a.track;
  if (!k.length || t < k[0].t - 1e-4) return k[0]?.rect ?? null;
  let i = 0;
  while (i + 1 < k.length && k[i + 1].t <= t + 1e-4) i++;
  const x = k[i], y = k[i + 1];
  // Close samples describe continuous motion; distant ones are separate states and must not be blended.
  if (!x.rect || !y?.rect || y.t - x.t > 0.12) return x.rect;
  const u = clamp((t - x.t) / (y.t - x.t), 0, 1);
  return x.rect.map((v, j) => mix(v, y.rect![j], u)) as Rect;
}

export function captureInsets(c: CaptureClip): Insets { return deviceInsets(c.device, c.box[0], c.box[1]); }

/** Visible page area in CSS px for a view [centre x, centre y, width]. */
export const viewRect = (view: Vec3, w: number, h: number): Rect => { const vw = Math.max(1, view[2]), vh = (vw * h) / w; return [view[0] - vw / 2, view[1] - vh / 2, vw, vh]; };

/** Average colour of a small patch of the page, in image pixels. */
function pageColour(env: Env, pic: Picture, x: number, y: number, size: number): string {
  const px = Math.round(clamp(x, 0, pic.width - size)), py = Math.round(clamp(y, 0, pic.height - size));
  return env.cache.value(`colour|${pic.stable}|${px}|${py}|${size}`, () => {
    const n = 6, s = env.cache.create(n, n), c = context(s);
    c.drawImage(pic.source, px, py, size, size, 0, 0, n, n);
    const d = c.getImageData(0, 0, n, n).data, sum = [0, 0, 0];
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) sum[i % 4] += d[i];
    return `rgb(${sum.map((v) => Math.round(v / (n * n))).join(', ')})`;
  });
}

export function drawCapture(ctx: Ctx2D, env: Env, c: CaptureClip, f: number, a: AnimContext): void {
  const cap = env.p.captures[c.captureId];
  if (!cap) { warn(env, `A shot points to capture ${c.captureId}, which is no longer in the project. Film the page again or remove the shot.`); return; }
  if (!cap.frames.length) { warn(env, `The capture “${cap.name}” holds no pictures. Film the page again.`); return; }
  const [w, h] = c.box, t = mapTime(c.timeMap, f), ins = captureInsets(c);
  const pic = fetchPicture(env, { type: 'capture', captureId: c.captureId, frame: captureFrameAt(cap, mapTime(c.timeMap, wholeFrame(env, f))) });
  const radius = Math.max(val(env, c.radius, f, a, 0), ins.radius);
  drawDeviceBack(ctx, env, c.device, w, h, radius);
  if (!pic) return;

  const v = viewRect(val(env, c.view, f, a, [cap.viewport.width / 2, cap.viewport.height / 2, cap.viewport.width] as Vec3), w, h);
  const s = w / v[2], dpr = captureScale(cap, pic), pageW = pic.width / dpr, pageH = pic.height / dpr;
  ctx.save();
  if (radius > 0 && c.device !== 'browser') { ctx.beginPath(); roundRectPath(ctx, 0, 0, w, h, radius); ctx.clip(); }
  else if (radius > 0) { ctx.beginPath(); ctx.roundRect(0, 0, w, h, [0, 0, radius, radius]); ctx.clip(); }
  const x0 = Math.max(0, v[0]), y0 = Math.max(0, v[1]), x1 = Math.min(pageW, v[0] + v[2]), y1 = Math.min(pageH, v[1] + v[3]);
  const beyond = x0 > v[0] + 1e-6 || y0 > v[1] + 1e-6 || x1 < v[0] + v[2] - 1e-6 || y1 < v[1] + v[3] - 1e-6;
  if (beyond) { /* Without a chosen matte the page simply continues in its own corner colour. */ ctx.fillStyle = c.matte ?? pageColour(env, pic, 2, 2, 4); ctx.fillRect(0, 0, w, h); }
  if (x1 > x0 && y1 > y0) drawPicture(ctx, env, pic, [x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr], [(x0 - v[0]) * s, (y0 - v[1]) * s, (x1 - x0) * s, (y1 - y0) * s]);

  const toBox = (r: Rect): Rect => [(r[0] - v[0]) * s, (r[1] - v[1]) * s, r[2] * s, r[3] * s];
  drawHighlights(ctx, env, cap, c, f, t, toBox, s, w, h);

  if (c.pointer.style !== 'none') {
    const hits = env.cache.value<Hit[]>(`hits|${c.captureId}|${cap.capturedAt}|${JSON.stringify(c.timeMap)}`, () => pointerHits(cap, c.timeMap));
    const st = pointerAt(hits, f, { travel: c.pointer.travel, style: c.pointer.style, seed: env.p.seed + hits.length, view: [v[2], v[3]] });
    if (st) {
      const map = (x: number, y: number): [number, number] => [(x - v[0]) * s, (y - v[1]) * s];
      const [px, py] = map(st.x, st.y);
      ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      drawPointer(ctx, env, { ...st, x: px, y: py, ripples: st.ripples.map((r) => { const [x, y] = map(r.x, r.y); return { x, y, age: r.age, onLight: lightness(pageColour(env, pic, (r.x - 20) * dpr, (r.y - 20) * dpr, Math.round(40 * dpr))) > 0.5 }; }) }, { style: c.pointer.style, color: c.pointer.color, size: c.pointer.size, unit: Math.min(w, h) / 1080 });
    }
  }
  ctx.restore();
  drawDeviceFront(ctx, env, c.device, w, h, radius, cap);
}

const IN = 11, OUT = 7;
function drawHighlights(ctx: Ctx2D, env: Env, cap: Capture, c: CaptureClip, f: number, t: number, toBox: (r: Rect) => Rect, s: number, w: number, h: number): void {
  const u = Math.min(w, h) / 1080, alpha = ctx.globalAlpha;
  for (const g of c.highlights) {
    if (f < g.from || f >= g.to) continue;
    let rect: Rect | null = g.rect ?? null;
    if (g.anchorId) {
      const a = cap.anchors.find((x) => x.id === g.anchorId);
      if (!a) { warn(env, `A highlight points to “${g.anchorId}”, which is not in the capture “${cap.name}”. Film the page again or remove the highlight.`); continue; }
      rect = anchorRectAt(a, t);
    }
    if (!rect) continue;
    const on = clamp((f - g.from + 1) / IN, 0, 1), off = clamp((g.to - f) / OUT, 0, 1);
    const p = ease({ bezier: [0.3, 0, 0.1, 1] }, on), r = inflate(toBox(rect), g.pad * s);
    ctx.save();
    ctx.globalAlpha = alpha * off;
    ctx.strokeStyle = g.color; ctx.fillStyle = g.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const line = 10 * u;
    if (g.style === 'spotlight') spotlight(ctx, r, p, u, w, h, alpha * off);
    else if (g.style === 'box') {
      const q = mix(1.12, 1, p), cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2, rad = Math.min(22 * u, r[3] / 2);
      ctx.globalAlpha = alpha * off * clamp(on * 2.2, 0, 1); ctx.lineWidth = line;
      ctx.beginPath(); roundRectPath(ctx, cx - (r[2] / 2) * q, cy - (r[3] / 2) * q, r[2] * q, r[3] * q, rad); ctx.stroke();
    } else if (g.style === 'ring') ring(ctx, r, p, line);
    else if (g.style === 'underline') underline(ctx, r, p, line);
    else arrow(ctx, r, p, line, u, w, h);
    if (g.label) label(ctx, env, g.label, g.color, r, clamp((f - g.from - 3) / 7, 0, 1), u, w, h, g.style === 'arrow' ? arrowTail(r, u, w, h) : null);
    ctx.restore();
  }
}

/** Darkens everything except the subject. */
function spotlight(ctx: Ctx2D, r: Rect, p: number, u: number, w: number, h: number, alpha: number): void {
  const grow = mix(1.35, 1, p), cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2, rad = Math.min(26 * u, r[3] / 2);
  // Three nested openings give a soft edge without a blur.
  for (const [extra, a] of [[0, 0.3], [5 * u, 0.24], [11 * u, 0.2]] as const) {
    const rw = r[2] * grow + extra * 2, rh = r[3] * grow + extra * 2;
    ctx.globalAlpha = alpha * a * p; ctx.fillStyle = '#05070c';
    ctx.beginPath(); ctx.rect(0, 0, w, h); roundRectPath(ctx, cx - rw / 2, cy - rh / 2, rw, rh, rad + extra); ctx.fill('evenodd');
  }
}

/** A loop drawn like a marker pen: slightly tilted, overshooting where it closes. */
function ring(ctx: Ctx2D, r: Rect, p: number, line: number): void {
  const cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2, a = r[2] / 2 + line * 1.6, b = r[3] / 2 + line * 1.6;
  // A superellipse hugs wide controls that an ellipse would have to surround from far away.
  const n = clamp(1.9 + (Math.max(a, b) / Math.min(a, b) - 1) * 0.5, 2, 4), turn = Math.PI * 2 * 1.075, from = -Math.PI * 0.62, steps = 84;
  ctx.lineWidth = line;
  ctx.beginPath();
  for (let i = 0; i <= steps * p; i++) {
    const t = i / steps, q = from + turn * t, cs = Math.cos(q), sn = Math.sin(q), drift = 1 + 0.055 * (t - 0.5);
    const x = cx + Math.sign(cs) * Math.abs(cs) ** (2 / n) * a * drift + b * 0.03 * Math.sin(q * 2), y = cy + Math.sign(sn) * Math.abs(sn) ** (2 / n) * b * (1 + 0.13 * (t - 0.5));
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
}
function underline(ctx: Ctx2D, r: Rect, p: number, line: number): void {
  const y = r[1] + r[3] + line * 0.4, x1 = r[0] + r[2] * p, steps = 24;
  ctx.lineWidth = line * 1.25;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) { const t = (i / steps) * p, x = r[0] + r[2] * t; const dy = Math.sin(t * Math.PI) * line * -0.7 + t * line * 0.25; if (i) ctx.lineTo(Math.min(x, x1), y + dy); else ctx.moveTo(x, y + dy); }
  ctx.stroke();
}

type Side = { x: number; y: number; dx: number; dy: number };
/** Tail end and direction of the arrow: it comes from whichever side has the most room. */
function arrowTail(r: Rect, u: number, w: number, h: number): Side {
  const len = 190 * u, room = { up: r[1], down: h - r[1] - r[3], left: r[0], right: w - r[0] - r[2] };
  const cx = clamp(r[0] + r[2] / 2, 0, w);
  if (Math.max(room.up, room.down) > len * 1.1) return room.down >= room.up ? { x: cx + len * 0.55, y: r[1] + r[3] + len, dx: 0, dy: -1 } : { x: cx + len * 0.55, y: r[1] - len, dx: 0, dy: 1 };
  return room.right >= room.left ? { x: r[0] + r[2] + len, y: r[1] + r[3] / 2 + len * 0.4, dx: -1, dy: 0 } : { x: r[0] - len, y: r[1] + r[3] / 2 + len * 0.4, dx: 1, dy: 0 };
}
function arrow(ctx: Ctx2D, r: Rect, p: number, line: number, u: number, w: number, h: number): void {
  const t = arrowTail(r, u, w, h), gap = 16 * u;
  const tip: [number, number] = t.dy ? [clamp(r[0] + r[2] / 2, 30 * u, w - 30 * u), t.dy < 0 ? r[1] + r[3] + gap : r[1] - gap] : [t.dx < 0 ? r[0] + r[2] + gap : r[0] - gap, r[1] + r[3] / 2];
  const c: [number, number] = t.dy ? [tip[0], (tip[1] + t.y) / 2 + (t.y - tip[1]) * 0.3] : [(tip[0] + t.x) / 2 + (t.x - tip[0]) * 0.3, tip[1]];
  const at = (k: number): [number, number] => { const q = 1 - k; return [q * q * t.x + 2 * q * k * c[0] + k * k * tip[0], q * q * t.y + 2 * q * k * c[1] + k * k * tip[1]]; };
  const shaft = clamp(p * 1.25, 0, 1), head = clamp((p - 0.62) / 0.38, 0, 1);
  ctx.lineWidth = line * 1.2;
  ctx.beginPath(); ctx.moveTo(...at(0));
  for (let i = 1; i <= 24; i++) ctx.lineTo(...at((i / 24) * shaft));
  ctx.stroke();
  if (head <= 0) return;
  const size = 40 * u * head, ang = Math.atan2(t.dy, t.dx);
  ctx.beginPath();
  ctx.moveTo(tip[0] - Math.cos(ang - 0.62) * size, tip[1] - Math.sin(ang - 0.62) * size);
  ctx.lineTo(...tip);
  ctx.lineTo(tip[0] - Math.cos(ang + 0.62) * size, tip[1] - Math.sin(ang + 0.62) * size);
  ctx.stroke();
}

function label(ctx: Ctx2D, env: Env, text: string, color: string, r: Rect, p: number, u: number, w: number, h: number, tail: Side | null): void {
  if (p <= 0) return;
  const size = 46 * u, face = resolveFace(env, 'Inter', 700, false), tw = textWidth(env, face, size, text), bw = tw + size * 1.1, bh = size * 1.75, edge = 18 * u;
  const v = ease('outCubic', p);
  let x = tail ? tail.x - bw / 2 : r[0] + r[2] / 2 - bw / 2;
  let y = tail ? (tail.dy < 0 ? tail.y : tail.dy > 0 ? tail.y - bh : tail.y - bh / 2) : r[1] - bh - 20 * u;
  if (!tail && y < edge) y = r[1] + r[3] + 20 * u;
  x = clamp(x, edge, Math.max(edge, w - bw - edge)); y = clamp(y, edge, Math.max(edge, h - bh - edge));
  ctx.globalAlpha *= v;
  ctx.fillStyle = color;
  ctx.beginPath(); roundRectPath(ctx, x, y + (1 - v) * 14 * u, bw, bh, bh * 0.3); ctx.fill();
  ctx.font = fontString(face, size); ctx.fillStyle = readableOn(color); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.direction = isRtl(text) ? 'rtl' : 'ltr';
  ctx.fillText(text, x + bw / 2, y + (1 - v) * 14 * u + bh / 2 + size * 0.36);
}
