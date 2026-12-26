/**
 * Says how alike two pictures of a page are, and where they are not. Works on small windows that hold some detail, because on a
 * mostly empty page any two texts would otherwise look 97% alike.
 */
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import type { Rect } from '@cut/core';
import type { Match, MatchVerdict, Placement } from './manifest.ts';

export interface Grey { width: number; height: number; /** Luma, blue and red difference, 0..255. */ y: Float32Array; cb: Float32Array; cr: Float32Array }
export interface Likeness { score: number; /** Connected areas that clearly differ, in the picture's own pixels. */ differs: Rect[]; /** Share of the picture inside those areas. */ share: number; /** Neither picture holds any detail. */ blank: boolean }

const WIN = 8, STEP = 4;

export function planes(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Grey {
  const n = width * height, y = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b; cb[i] = b - y[i]; cr[i] = r - y[i];
  }
  return { width, height, y, cb, cr };
}

/** Structural similarity over 8×8 windows, lowered further where tone or colour differs. */
export function likeness(a: Grey, b: Grey): Likeness {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Pictures of different sizes cannot be compared.');
  const cols = Math.max(1, Math.floor((a.width - WIN) / STEP) + 1), rows = Math.max(1, Math.floor((a.height - WIN) / STEP) + 1);
  const bad = new Uint8Array(cols * rows);
  let sum = 0, used = 0;
  const C2 = 58.5;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let n = 0, ma = 0, mb = 0, aa = 0, bb = 0, ab = 0, dcb = 0, dcr = 0;
    for (let j = 0; j < WIN && r * STEP + j < a.height; j++) for (let i = 0; i < WIN && c * STEP + i < a.width; i++) {
      const k = (r * STEP + j) * a.width + c * STEP + i, p = a.y[k], q = b.y[k];
      n++; ma += p; mb += q; aa += p * p; bb += q * q; ab += p * q; dcb += a.cb[k] - b.cb[k]; dcr += a.cr[k] - b.cr[k];
    }
    ma /= n; mb /= n;
    const va = aa / n - ma * ma, vb = bb / n - mb * mb, cov = ab / n - ma * mb, tone = Math.abs(ma - mb), hue = Math.hypot(dcb / n, dcr / n);
    if (va < 6 && vb < 6 && tone < 6 && hue < 8) continue;
    const s = Math.max(0, (2 * cov + C2) / (va + vb + C2)) * Math.max(0, 1 - tone / 48) * Math.max(0, 1 - hue / 60);
    used++; sum += s;
    if (s < 0.6) bad[r * cols + c] = 1;
  }
  // A line one window thick is an edge that fell on another part of a pixel, not a change anyone could see.
  const differs = clusters(bad, cols, rows).filter((x) => x.count >= 6 && x.x1 > x.x0 && x.y1 > x.y0).map((x): Rect => [x.x0 * STEP, x.y0 * STEP, Math.min(a.width, x.x1 * STEP + WIN) - x.x0 * STEP, Math.min(a.height, x.y1 * STEP + WIN) - x.y0 * STEP]);
  differs.sort((p, q) => q[2] * q[3] - p[2] * p[3]);
  return { score: used ? sum / used : 1, differs: differs.slice(0, 8), share: differs.reduce((n, r) => n + r[2] * r[3], 0) / (a.width * a.height), blank: used === 0 };
}

/** Groups neighbouring windows, bridging gaps of one. */
function clusters(bad: Uint8Array, cols: number, rows: number): { x0: number; y0: number; x1: number; y1: number; count: number }[] {
  const seen = new Uint8Array(bad.length), out = [];
  for (let s = 0; s < bad.length; s++) {
    if (!bad[s] || seen[s]) continue;
    const g = { x0: cols, y0: rows, x1: 0, y1: 0, count: 0 }, todo = [s];
    seen[s] = 1;
    while (todo.length) {
      const k = todo.pop()!, x = k % cols, y = (k - x) / cols;
      g.count++; g.x0 = Math.min(g.x0, x); g.x1 = Math.max(g.x1, x); g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y);
      for (let j = Math.max(0, y - 2); j <= Math.min(rows - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(cols - 1, x + 2); i++) { const q = j * cols + i; if (bad[q] && !seen[q]) { seen[q] = 1; todo.push(q); } }
    }
    out.push(g);
  }
  return out;
}

/** The claim that may be made for a comparison. Generous to different font smoothing, strict about anything a viewer would see. */
export function verdictOf(l: Likeness): MatchVerdict {
  const largest = l.differs[0] ? l.differs[0][2] * l.differs[0][3] : 0;
  if (l.score >= 0.93 && largest < 500 && l.share < 0.006) return 'matched';
  return l.score >= 0.78 && l.share < 0.12 ? 'close' : 'different';
}

type Picture = Image | Canvas;
/** Part of a picture, drawn at a given size. */
export function sample(pic: Picture, from: Rect, width: number, height: number): Grey {
  const c = createCanvas(width, height), g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(pic, from[0], from[1], from[2], from[3], 0, 0, width, height);
  return planes(g.getImageData(0, 0, width, height).data, width, height);
}

export interface Shots {
  /** The live page and the filmed one: pictures of the same window. */
  live: Buffer; filmed: Buffer;
  /** Window size, CSS px; and how far the filmed picture is scrolled, for pages filmed whole. */
  window: { width: number; height: number }; filmedScroll: number; filmedDensity: number;
  placement: Placement | null;
  /** The frame of the finished film, to see what changes at the swap. */
  frame: Buffer | null; frameSize: { width: number; height: number };
}

/** Compares the live page with the filmed one where the camera looks, and with the film as a viewer sees it. */
export async function compareShots(s: Shots): Promise<Pick<Match, 'verdict' | 'score' | 'swap' | 'differs' | 'note'>> {
  const [live, filmed] = await Promise.all([loadImage(s.live), loadImage(s.filmed)]);
  const W = s.window, k = live.width / W.width, d = s.filmedDensity;
  const v = s.placement?.view ?? [0, 0, W.width, W.height];
  // The camera may look past the edge of the page; there is nothing to compare there.
  const x = Math.max(0, v[0]), y = Math.max(0, v[1]), w = Math.min(W.width, v[0] + v[2]) - x, h = Math.min(W.height, v[1] + v[3]) - y;
  if (w < 16 || h < 16) return { verdict: 'unchecked', score: null, swap: null, differs: [], note: 'The camera looks past the page here, so there was nothing to compare.' };
  const cw = Math.round(w), ch = Math.round(h);
  const l = likeness(sample(live, [x * k, y * k, w * k, h * k], cw, ch), sample(filmed, [x * d, (y + s.filmedScroll) * d, w * d, h * d], cw, ch));
  const verdict = l.blank ? 'unchecked' : verdictOf(l), pct = Math.floor(l.score * 100);
  const note = l.blank ? 'The page is empty where the camera looks, so a match cannot be shown.'
    : verdict === 'matched' ? `The live page matches the filmed frame (${pct}%).`
    : verdict === 'close' ? `The live page is close to the filmed frame (${pct}%), with small differences.`
    : `The live page does not look like the filmed frame (${pct}%).`;
  return { verdict, score: l.blank ? null : l.score, swap: s.frame && s.placement ? await swapChange(live, s.frame, s.placement, s.window, s.frameSize) : null, differs: l.differs.map((r): Rect => [r[0] + x, r[1] + y, r[2], r[3]]), note };
}

/** Puts the live page into the film's picture the way the player does, and measures how much of the picture changes. */
async function swapChange(live: Image, frame: Buffer, p: Placement, window: { width: number }, size: { width: number; height: number }): Promise<number> {
  const film = await loadImage(frame), s = Math.min(1, 720 / Math.max(size.width, size.height)), w = Math.round(size.width * s), h = Math.round(size.height * s);
  const draw = (withLive: boolean) => {
    const c = createCanvas(w, h), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high'; g.drawImage(film, 0, 0, w, h);
    if (withLive) paintPlaced(g as unknown as CanvasRenderingContext2D, live as unknown as CanvasImageSource, live.width / window.width, p, s);
    return planes(g.getImageData(0, 0, w, h).data, w, h);
  };
  const a = draw(false), b = draw(true);
  let changed = 0;
  for (let i = 0; i < a.y.length; i++) if (Math.abs(a.y[i] - b.y[i]) > 28 || Math.hypot(a.cb[i] - b.cb[i], a.cr[i] - b.cr[i]) > 40) changed++;
  return changed / a.y.length;
}
function paintPlaced(g: CanvasRenderingContext2D, live: CanvasImageSource, k: number, p: Placement, s: number): void {
  const { box: b, view: v } = p;
  g.save(); g.scale(s, s); g.translate(b.cx, b.cy); g.rotate((b.rotation * Math.PI) / 180); g.translate(-b.w / 2, -b.h / 2);
  g.beginPath(); g.roundRect(0, 0, b.w, b.h, b.radius); g.clip();
  const m = b.w / v[2];
  g.scale(m / k, m / k); g.drawImage(live, -v[0] * k, -v[1] * k);
  g.restore();
}
