/** Where the finger or cursor is at any frame, computed from what was really tapped in the capture. */
import { cubicBezier, rand, type Capture, type TimeMap, type Vec2 } from '@cut/core';
import { asImage, context } from './cache.ts';
import { gaussian } from './blur.ts';
import { clamp, currentMatrix, matScale, mix } from './geometry.ts';
import { fade, lightness } from './colour.ts';
import type { Ctx2D, Env } from './types.ts';

export interface Hit { /** Clip-relative frame; may lie outside the clip. */ f: number; x: number; y: number; /** Pressed all the way from the previous hit. */ drag: boolean }
export interface PointerState {
  x: number; y: number; opacity: number;
  /** 0 = lifted, 1 = fully pressed. */
  press: number;
  /** Marks left by recent presses, `age` 0..1. */
  ripples: { x: number; y: number; age: number; /** The page is light where this press landed. */ onLight?: boolean }[];
}

/** Clip frame at which source second `t` is or would be shown, continuing the first and last segments past the clip's ends. */
export function extendedFrame(map: TimeMap, t: number): number | null {
  const first = map[0], last = map[map.length - 1];
  for (let i = 0; i < map.length - 1; i++) {
    const a = map[i], b = map[i + 1];
    if (b.s === a.s) continue;
    if (t >= Math.min(a.s, b.s) - 1e-6 && t <= Math.max(a.s, b.s) + 1e-6) return a.f + ((t - a.s) / (b.s - a.s)) * (b.f - a.f);
  }
  const s0 = (map[1].s - first.s) / Math.max(1e-6, map[1].f - first.f);
  const p = map[map.length - 2], s1 = (last.s - p.s) / Math.max(1e-6, last.f - p.f);
  if (t < first.s) return s0 > 0 ? first.f + (t - first.s) / s0 : -1e6;
  return s1 > 0 ? last.f + (t - last.s) / s1 : null;
}

const TOUCHES = new Set(['tap', 'type', 'select', 'slide']);
export function pointerHits(cap: Capture, map: TimeMap): Hit[] {
  const out: (Hit & { type: string; stepId?: string })[] = [];
  for (const e of cap.events) {
    if (!e.point || !TOUCHES.has(e.type)) continue;
    const f = extendedFrame(map, e.t);
    if (f === null) continue;
    const prev = out[out.length - 1];
    const same = prev && prev.type === e.type && (prev.stepId ?? '') === (e.stepId ?? '');
    // Typing reports every keystroke at the field; the finger only lands there once.
    if (e.type === 'type' && same && prev.x === e.point[0] && prev.y === e.point[1]) continue;
    out.push({ f, x: e.point[0], y: e.point[1], drag: Boolean(e.type === 'slide' && same), type: e.type, stepId: e.stepId });
  }
  return out.sort((a, b) => a.f - b.f).map(({ f, x, y, drag }) => ({ f, x, y, drag }));
}

const RELEASE = 6, RIPPLE = 16;
/** Fast start, long soft landing: how a hand actually aims. */
const aim = (t: number): number => cubicBezier(0.42, 0.02, 0.16, 1, t);

export function pointerAt(hits: Hit[], f: number, o: { travel: number; style: 'touch' | 'arrow'; seed: number; /** Size of the visible area in the same units as the hits. */ view: Vec2 }): PointerState | null {
  if (!hits.length) return null;
  let i = -1;
  while (i + 1 < hits.length && hits[i + 1].f <= f) i++;
  const prev = i >= 0 ? hits[i] : null, next = hits[i + 1] ?? null;
  let x = prev?.x ?? 0, y = prev?.y ?? 0, moving = 0, moveSpan = Infinity;
  if (next) {
    // First appearance: come in from below on the side with more room.
    const from: Vec2 = prev ? [prev.x, prev.y] : [next.x + o.view[0] * 0.3 * (next.x > o.view[0] * 0.62 ? -1 : 1), next.y + o.view[1] * 0.24];
    const gap = prev ? next.f - prev.f : Infinity;
    const span = next.drag ? gap : Math.max(1, Math.min(o.travel, gap > RELEASE + 4 ? gap - 4 : gap * 0.75));
    const u = clamp((f - (next.f - span)) / span, 0, 1);
    moving = u; moveSpan = span;
    const e = next.drag ? u : aim(u);
    const dx = next.x - from[0], dy = next.y - from[1], dist = Math.hypot(dx, dy);
    // The path bows gently to one side, like a wrist turning; how much varies a little from move to move.
    const bow = next.drag ? 0 : Math.min(dist * 0.13, o.view[0] * 0.09) * (0.7 + 0.6 * rand(o.seed, i + 7)) * (dx >= 0 ? -1 : 1);
    const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0;
    const cx = (from[0] + next.x) / 2 + nx * bow, cy = (from[1] + next.y) / 2 + ny * bow, q = 1 - e;
    x = q * q * from[0] + 2 * q * e * cx + e * e * next.x;
    y = q * q * from[1] + 2 * q * e * cy + e * e * next.y;
  }
  const dragging = Boolean(next?.drag);
  const since = prev ? f - prev.f : Infinity, until = next ? next.f - f : Infinity;
  const down = next && !next.drag ? clamp(1 - until / 2.5, 0, 1) : 0;
  const up = prev ? (dragging ? 1 : 1 - clamp(since / RELEASE, 0, 1) ** 1.5) : 0;
  const press = Math.max(down, up);
  let opacity = 1;
  if (o.style === 'touch') {
    // A finger is only there around the touch. Between quick taps it stays, so the eye can follow it.
    const arrive = next ? (next.drag ? 1 : clamp((moving * moveSpan) / Math.max(2, moveSpan * 0.45), 0, 1)) : 0;
    const leave = prev ? 1 - clamp((since - 7) / 7, 0, 1) : 0;
    opacity = Math.max(arrive, leave);
  } else if (!prev && next) opacity = clamp(1 - (until - moveSpan - 3) / 6, 0, 1);
  const ripples = hits.filter((h, k) => !h.drag && !(hits[k + 1]?.drag && f < hits[k + 1].f) && f >= h.f && f - h.f < RIPPLE).map((h) => ({ x: h.x, y: h.y, age: (f - h.f) / RIPPLE }));
  return opacity > 0.003 || ripples.length ? { x, y, opacity, press, ripples } : null;
}

/** Arrow outline in units of its own height, tip at the origin. Drawn for CUT; not copied from any system cursor. */
const ARROW: Vec2[] = [[0, 0], [0.035, 0.96], [0.27, 0.735], [0.655, 0.715]];
function arrowPath(ctx: Ctx2D, h: number): void {
  const p = ARROW.map(([x, y]) => [x * h, y * h] as Vec2), r = h * 0.075;
  const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  ctx.beginPath();
  ctx.moveTo(...mid(p[3], p[0]));
  p.forEach((q, i) => ctx.arcTo(q[0], q[1], ...mid(q, p[(i + 1) % 4]), i === 0 ? r * 0.35 : r));
  ctx.closePath();
}

function shadowOf(env: Env, key: string, size: number, k: number, blur: number, draw: (c: Ctx2D) => void): { image: CanvasImageSource; x: number; y: number; w: number; h: number } {
  const b = env.cache.bitmap(`pointer|${key}|${size.toFixed(1)}|${k.toFixed(3)}`, () => {
    const pad = Math.ceil(blur * 2 * k) + 2, side = Math.ceil(size * k) + pad * 2;
    const s = env.cache.create(side, side), c = context(s);
    c.setTransform(k, 0, 0, k, pad, pad);
    c.fillStyle = '#000';
    draw(c);
    c.fill();
    const g = gaussian(env.cache, s, (blur / 2) * k);
    return { surface: g.surface, ox: pad + g.pad / g.k, oy: pad + g.pad / g.k, density: 1 / g.k };
  });
  return { image: asImage(b.surface), x: -b.ox / k, y: -b.oy / k, w: (b.surface.width * b.density) / k, h: (b.surface.height * b.density) / k };
}

/** `unit` is the clip's shorter side / 1080, so the pointer keeps its size on screen while the camera moves. */
export function drawPointer(ctx: Ctx2D, env: Env, st: PointerState, o: { style: 'touch' | 'arrow'; color: string; size: number; unit: number }): void {
  const alpha = ctx.globalAlpha, u = o.unit * o.size, k = matScale(currentMatrix(ctx));
  const light = lightness(o.color) > 0.5, contrast = light ? '#0b0d12' : '#ffffff';
  // A pale ring disappears on a pale page, so there the mark is drawn in the opposite tone.
  const mark = (p: PointerState['ripples'][number]) => (p.onLight === light ? fade(contrast, 0.42) : o.color);
  if (o.style === 'touch') {
    const r0 = 47 * u;
    for (const p of st.ripples) {
      const t = 1 - (1 - p.age) ** 2.6;
      ctx.globalAlpha = alpha * (1 - p.age) ** 1.4;
      ctx.strokeStyle = mark(p); ctx.lineWidth = mix(10, 2.5, t) * u;
      ctx.beginPath(); ctx.arc(p.x, p.y, r0 * mix(0.95, 2.1, t), 0, Math.PI * 2); ctx.stroke();
    }
    if (st.opacity <= 0.003) { ctx.globalAlpha = alpha; return; }
    // Lifted: a larger, fainter disc floating above the page. Pressed: smaller, solid and close to it.
    const grow = mix(1.14, 0.86, st.press), r = r0 * grow;
    const sh = shadowOf(env, 'disc', r0 * 2, k, 22 * u, (c) => { c.beginPath(); c.arc(r0, r0, r0, 0, Math.PI * 2); });
    ctx.globalAlpha = alpha * st.opacity * mix(0.34, 0.5, st.press);
    ctx.drawImage(sh.image, st.x - r + sh.x * grow, st.y - r + sh.y * grow + mix(9, 2, st.press) * u, sh.w * grow, sh.h * grow);
    ctx.globalAlpha = alpha * st.opacity;
    ctx.beginPath(); ctx.arc(st.x, st.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fade(o.color, mix(0.36, 0.6, st.press)); ctx.fill();
    ctx.beginPath(); ctx.arc(st.x, st.y, r - 2.5 * u, 0, Math.PI * 2);
    ctx.strokeStyle = o.color; ctx.lineWidth = 5 * u; ctx.stroke();
  } else {
    const h = 84 * u;
    for (const p of st.ripples) {
      const t = 1 - (1 - p.age) ** 2.6;
      ctx.globalAlpha = alpha * (1 - p.age) ** 1.4;
      ctx.strokeStyle = mark(p); ctx.lineWidth = mix(7, 2.5, t) * u;
      ctx.beginPath(); ctx.arc(p.x, p.y, mix(10, 54, t) * u, 0, Math.PI * 2); ctx.stroke();
    }
    if (st.opacity <= 0.003) { ctx.globalAlpha = alpha; return; }
    const s = mix(1, 0.86, st.press);
    const sh = shadowOf(env, 'arrow', h, k, 18 * u, (c) => arrowPath(c, h));
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.scale(s, s);
    ctx.globalAlpha = alpha * st.opacity * 0.42;
    ctx.drawImage(sh.image, sh.x + 2 * u, sh.y + mix(9, 4, st.press) * u, sh.w, sh.h);
    ctx.globalAlpha = alpha * st.opacity;
    arrowPath(ctx, h);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = contrast; ctx.lineWidth = 9 * u; ctx.stroke();
    ctx.fillStyle = o.color; ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = alpha;
}
