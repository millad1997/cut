/** Paints the timeline. Only what is in view is touched, so the cost does not grow with the length of the cut. */
import { at, clipEnd, fpsNumber, framesToSec, mapTime, sourceTimeAt, type AudioClip, type Clip, type Project, type Sequence, type SynthClip, type Track } from '@cut/core';
import { captureFrameAt } from '@cut/renderer';
import type { Peaks, SmallStore } from '../engine/pictures.ts';
import { envelope } from '../engine/workshop.ts';
import { animatedPaths, clipName } from '../commands.ts';
import { fadeSpots, LOCKS, RULER, tickLabel, ticks, TOP, type Lane, type View } from './layout.ts';

export interface Scene extends View { p: Project; seq: Sequence; lanes: Lane[]; w: number; h: number; selection: ReadonlySet<string>; hover: string | null; range: { in: number | null; out: number | null }; small: SmallStore; changed(): void; dragging: boolean; /** Places a suggestion would change. */ marks: { from: number; to: number; label: string }[]; comments: { id: string; frame: number; text: string; resolved: boolean }[]; comment: string | null }

/** Read once from tokens.css, so the canvas and the rest of the interface cannot drift apart. */
let palette: Record<string, string> | null = null;
export function colours(): Record<string, string> {
  if (palette) return palette;
  const s = getComputedStyle(document.documentElement), v = (n: string) => s.getPropertyValue(`--${n}`).trim();
  palette = Object.fromEntries(['well', 'surface-0', 'surface-1', 'surface-2', 'surface-3', 'surface-4', 'line', 'line-strong', 'text-1', 'text-2', 'text-3', 'text-disabled', 'on-accent', 'web', 'web-dim', 'film', 'film-dim', 'warn', 'warn-dim', 'ok', 'ok-dim', 'bad', 'font-ui', 'font-mono'].map((n) => [n, v(n)]));
  return palette;
}

const STRIP = 15;
type Tone = { body: string; strip: string; mark: string };
/** Footage and pages keep their studio's colour. Everything CUT adds on top is grey, so the source material stands out. */
function toneOf(c: Clip, p: Project): Tone {
  const k = colours();
  const film: Tone = { body: '#33201a', strip: k['film-dim'], mark: k.film }, web: Tone = { body: '#1a2536', strip: k['web-dim'], mark: k.web }, grey: Tone = { body: '#303030', strip: '#3f3f3f', mark: k['text-3'] };
  if (c.kind === 'capture') return web;
  if (c.kind === 'video' || c.kind === 'image' || c.kind === 'audio') { const o = p.assets[c.assetId]?.origin; return o === 'import' || o === undefined ? film : o === 'capture' ? web : grey; }
  return grey;
}

export function draw(ctx: CanvasRenderingContext2D, s: Scene): void {
  const k = colours();
  ctx.fillStyle = k['surface-0']; ctx.fillRect(0, 0, s.w, s.h);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, TOP, s.w, s.h - TOP); ctx.clip();
  const x = (f: number) => (f - s.left) * s.scale, from = s.left, to = s.left + s.w / s.scale;
  for (const l of s.lanes) {
    const y = TOP + l.y - s.scrollY;
    if (y > s.h || y + l.h < TOP) continue;
    ctx.fillStyle = l.track.locked ? '#191919' : k.well; ctx.fillRect(0, y, s.w, l.h);
    const off = l.track.hidden || l.track.muted;
    for (const c of visible(l.track, from, to)) {
      ctx.globalAlpha = c.enabled && !off ? 1 : 0.38;
      drawClip(ctx, s, c, x(c.start), y, Math.max(2, c.duration * s.scale), l.h);
    }
    ctx.globalAlpha = 1;
    drawTransitions(ctx, s, l, x, y, from, to);
    if (l.track.locked) hatch(ctx, 0, y, s.w, l.h, 'rgb(255 255 255 / 0.05)');
  }
  const end = x(s.seq.duration);
  if (end < s.w) { ctx.fillStyle = 'rgb(28 28 28 / 0.82)'; ctx.fillRect(Math.max(0, end), TOP, s.w - end, s.h); ctx.fillStyle = k['line-strong']; ctx.fillRect(Math.round(end), TOP, 1, s.h); }
  for (const lock of s.seq.locks) {
    if (lock.to < from || lock.from > to) continue;
    const a = x(lock.from), w = (lock.to - lock.from) * s.scale;
    for (const l of s.lanes) if (!lock.trackIds.length || lock.trackIds.includes(l.track.id)) hatch(ctx, a, TOP + l.y - s.scrollY, w, l.h, 'rgb(240 192 79 / 0.13)');
    ctx.fillStyle = 'rgb(240 192 79 / 0.5)'; ctx.fillRect(Math.round(a), TOP, 1, s.h); ctx.fillRect(Math.round(a + w) - 1, TOP, 1, s.h);
  }
  if (s.seq.openings) { const a = Math.round(x(s.seq.openings.handoff)); ctx.strokeStyle = k['text-2']; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(a + 0.5, TOP); ctx.lineTo(a + 0.5, s.h); ctx.stroke(); ctx.setLineDash([]); }
  for (const m of s.marks) if (m.to >= from && m.from <= to) {
    if (m.to > m.from) { ctx.fillStyle = 'rgb(242 242 242 / 0.07)'; ctx.fillRect(x(m.from), TOP, (m.to - m.from) * s.scale, s.h); }
    ctx.fillStyle = 'rgb(242 242 242 / 0.7)'; ctx.fillRect(Math.round(x(m.from)), TOP, 1, s.h);
    if (m.to > m.from) ctx.fillRect(Math.round(x(m.to)) - 1, TOP, 1, s.h);
  }
  if (s.range.in !== null || s.range.out !== null) { const a = x(s.range.in ?? 0), b = x(s.range.out ?? s.seq.duration); ctx.fillStyle = 'rgb(0 0 0 / 0.38)'; ctx.fillRect(0, TOP, a, s.h); ctx.fillRect(b, TOP, s.w - b, s.h); }
  ctx.restore();
  drawRuler(ctx, s, x, from, to);
}

function visible(t: Track, from: number, to: number): Clip[] {
  const c = t.clips;
  let lo = 0, hi = c.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (clipEnd(c[m]) <= from) lo = m + 1; else hi = m; }
  let n = lo;
  while (n < c.length && c[n].start < to) n++;
  return c.slice(lo, n);
}

function drawRuler(ctx: CanvasRenderingContext2D, s: Scene, x: (f: number) => number, from: number, to: number): void {
  const k = colours(), fps = fpsNumber(s.seq.fps), { major, minor } = ticks(s.scale, fps);
  ctx.fillStyle = k['surface-1']; ctx.fillRect(0, 0, s.w, RULER);
  ctx.fillStyle = k['surface-0']; ctx.fillRect(0, RULER, s.w, LOCKS);
  if (s.seq.openings) {
    const b = x(s.seq.openings.handoff), a = Math.max(0, x(0));
    ctx.fillStyle = k['surface-3']; ctx.fillRect(a, 0, b - a, RULER);
  }
  if (s.range.in !== null || s.range.out !== null) { const a = x(s.range.in ?? 0), b = x(s.range.out ?? s.seq.duration); ctx.fillStyle = k['text-1']; ctx.fillRect(a, RULER - 4, b - a, 4); }
  ctx.font = `10px ${k['font-mono']}`; ctx.textBaseline = 'alphabetic';
  for (let f = Math.max(0, Math.floor(from / minor) * minor); f <= to; f += minor) {
    const big = f % major === 0, a = Math.round(x(f)) + 0.5;
    ctx.fillStyle = big ? k['text-disabled'] : k['line-strong']; ctx.fillRect(a - 0.5, big ? RULER - 9 : RULER - 5, 1, big ? 9 : 5);
    if (big) { ctx.fillStyle = f % Math.round(fps) === 0 ? k['text-2'] : k['text-3']; ctx.fillText(tickLabel(f, major, fps), a + 4, 12); }
  }
  for (const l of s.seq.locks) {
    if (l.to < from || l.from > to) continue;
    const a = x(l.from), w = (l.to - l.from) * s.scale;
    ctx.fillStyle = k['warn-dim']; roundRect(ctx, a, RULER + 1, w, LOCKS - 3, 2); ctx.fill();
    padlock(ctx, Math.max(a, 0) + 5, RULER + 3, k.warn);
    label(ctx, l.reason || lockWords(l.what), Math.max(a, 0) + 16, RULER + 10, a + w - Math.max(a, 0) - 20, k.warn, 10);
  }
  if (s.seq.openings) { const a = x(s.seq.openings.handoff); if (a > 0 && a < s.w + 80) { ctx.fillStyle = k['text-1']; ctx.beginPath(); ctx.moveTo(a + 1, RULER + 1); ctx.lineTo(a - 7, RULER + 1); ctx.lineTo(a + 1, RULER + 11); ctx.fill(); label(ctx, 'Opening', Math.max(4, x(0) + 4), RULER + 10, a - Math.max(4, x(0)) - 14, k['text-2'], 10); } }
  for (const m of s.seq.markers) {
    if (m.kind === 'handoff' && s.seq.openings) continue;
    const a = x(m.frame);
    if (a < -200 || a > s.w + 10) continue;
    ctx.fillStyle = m.kind === 'payoff' ? k.ok : m.kind === 'note' ? k['text-1'] : k['text-2'];
    ctx.beginPath(); ctx.moveTo(a - 4, 14); ctx.lineTo(a + 4, 14); ctx.lineTo(a + 4, 21); ctx.lineTo(a, RULER - 1); ctx.lineTo(a - 4, 21); ctx.fill();
    if (m.label) label(ctx, m.label, a + 8, RULER - 3, 140, k['text-1'], 10, k['surface-1']);
  }
  // What a suggestion would change, on top of everything else in this row.
  const marks = [...s.marks].sort((a, b) => a.from - b.from);
  marks.forEach((m, i) => {
    const a = x(m.from), w = Math.max(2, (m.to - m.from) * s.scale), next = marks[i + 1] ? x(marks[i + 1].from) : s.w;
    if (a + w < -200 || a > s.w) return;
    ctx.fillStyle = k['text-1'];
    if (m.to > m.from) { roundRect(ctx, a, RULER + 1, w, LOCKS - 3, 2); ctx.fill(); label(ctx, m.label, Math.max(a, 0) + 6, RULER + 10, a + w - Math.max(a, 0) - 10, k['on-accent'], 10, undefined, 600); }
    else { ctx.beginPath(); ctx.moveTo(a - 4, RULER + 1); ctx.lineTo(a + 5, RULER + 1); ctx.lineTo(a + 0.5, RULER + 8); ctx.fill(); label(ctx, m.label, a + 8, RULER + 10, Math.min(130, next - a - 14), k['text-1'], 10, k['surface-0']); }
  });
  for (const c of s.comments) {
    const a = Math.round(x(c.frame)), on = c.id === s.comment;
    if (a < -20 || a > s.w + 20) continue;
    if (on) label(ctx, c.text.replace(/\s+/g, ' '), a + 11, 10, 170, k['text-1'], 10, k['surface-1']);
    ctx.fillStyle = on ? '#fff' : k['text-2'];
    roundRect(ctx, a - 6, 1.5, 13, 9, 2.5); ctx.fill();
    ctx.beginPath(); ctx.moveTo(a - 1.5, 10); ctx.lineTo(a + 3, 10); ctx.lineTo(a - 1.5, 13.5); ctx.fill();
    ctx.fillStyle = k['surface-1']; ctx.fillRect(a - 3.5, 4.2, 8, 1); ctx.fillRect(a - 3.5, 6.8, 5, 1);
  }
  ctx.fillStyle = k.line; ctx.fillRect(0, RULER, s.w, 1);
}
export const lockWords = (what: string[]): string => (what.includes('all') ? 'Locked' : `Locked: ${what.map((w) => ({ trims: 'cuts', captions: 'subtitles', music: 'music', framing: 'framing' })[w] ?? w).join(', ')}`);

function drawClip(ctx: CanvasRenderingContext2D, s: Scene, c: Clip, x: number, y: number, w: number, h: number): void {
  const k = colours(), t = toneOf(c, s.p), on = s.selection.has(c.id), hot = s.hover === c.id && !s.dragging;
  const cx = Math.max(x, -4), cw = Math.min(x + w, s.w + 4) - cx, sound = c.kind === 'audio' || c.kind === 'synth';
  if (cw <= 0) return;
  ctx.save();
  // A hair of space between neighbours keeps cuts readable; tiny clips stay solid.
  const gap = w > 5 ? 1 : 0;
  roundRect(ctx, x, y, w - gap, h, Math.min(3, w / 3));
  ctx.fillStyle = t.body; ctx.fill();
  if (w > 6) {
    ctx.clip();
    const strip = !sound && h >= 38 ? STRIP : 0;
    if (c.kind === 'video') tileVideo(ctx, s, c, x, y + strip, h - strip, cx, cw);
    else if (c.kind === 'image') tileImage(ctx, s, c.assetId, x, y + strip, h - strip, cx, cw);
    else if (c.kind === 'capture') tileCapture(ctx, s, c, x, y + strip, h - strip, cx, cw);
    else if (sound) wave(ctx, s, c, x, y, h, cx, cw, t);
    if (strip) { ctx.fillStyle = on ? '#565656' : hot ? k['surface-4'] : t.strip; ctx.fillRect(cx, y, cw, strip); }
    else if (sound && (on || hot)) { ctx.fillStyle = 'rgb(255 255 255 / 0.05)'; ctx.fillRect(cx, y, cw, h); }
    else if (hot || on) { ctx.fillStyle = k['surface-4']; ctx.fillRect(cx, y, cw, h); }
    if (c.kind === 'capture' || c.kind === 'video') { ctx.fillStyle = t.mark; ctx.fillRect(x, y, 2, h); }
    names(ctx, s, c, Math.max(x, 0) + 6, strip ? y + 11 : sound ? y + 11 : y + h / 2 + 4, x + w - Math.max(x, 0) - 10, sound);
    if (on) keys(ctx, s, c, x, y + h - 6);
    if ('fadeIn' in c) fades(ctx, s, c, x, y, h, on || hot);
    if (c.locked) { hatch(ctx, cx, y, cw, h, 'rgb(240 192 79 / 0.16)'); padlock(ctx, x + w - 14, y + 3, k.warn); }
    if ('assetId' in c && s.p.assets[c.assetId]?.offline) { ctx.fillStyle = 'rgb(72 35 41 / 0.85)'; ctx.fillRect(cx, y + strip, cw, h - strip); label(ctx, 'File not found', Math.max(x, 0) + 6, y + strip + 14, cw - 10, k.bad, 11); }
  }
  ctx.restore();
  if (on) { roundRect(ctx, x + 0.75, y + 0.75, w - gap - 1.5, h - 1.5, Math.min(3, w / 3)); ctx.strokeStyle = k['text-1']; ctx.lineWidth = 1.5; ctx.stroke(); }
}

function names(ctx: CanvasRenderingContext2D, s: Scene, c: Clip, x: number, y: number, room: number, sound: boolean): void {
  if (room < 14) return;
  const k = colours(), back = sound ? 'rgb(17 17 17 / 0.55)' : undefined;
  let used = 0;
  if (c.beat && !sound) { used = label(ctx, c.beat, x, y, room, k['text-1'], 11, undefined, 600); used += 6; }
  if (room - used > 18) used += label(ctx, clipName(c, s.p), x + used, y, room - used, sound ? k['text-1'] : c.beat ? k['text-2'] : k['text-1'], sound ? 10 : 11, back);
  const e = !sound && c.evidenceId ? s.p.evidence[c.evidenceId] : null;
  if (e && room - used > 60) label(ctx, e.claim, x + used + 10, y, room - used - 14, k['text-3'], 11);
}
/** Text cut to fit, returning its width. */
const widths = new Map<string, number>(), cuts = new Map<string, string>();
export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, room: number, color: string, size: number, back?: string, weight = 500): number {
  if (room < 8 || !text) return 0;
  ctx.font = `${weight} ${size}px ${colours()['font-ui']}`;
  const measure = (t: string) => { const id = `${ctx.font}|${t}`; let w = widths.get(id); if (w === undefined) { if (widths.size > 4000) widths.clear(); widths.set(id, (w = ctx.measureText(t).width)); } return w; };
  let t = text, w = measure(t);
  if (w > room) {
    const id = `${ctx.font}|${text}|${Math.floor(room)}`, known = cuts.get(id);
    if (known !== undefined) t = known;
    else {
      let lo = 0, hi = t.length;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(`${text.slice(0, m)}…`).width <= Math.floor(room)) lo = m; else hi = m - 1; }
      t = lo ? `${text.slice(0, lo).trimEnd()}…` : '';
      if (cuts.size > 4000) cuts.clear();
      cuts.set(id, t);
    }
    if (!t) return 0;
    w = measure(t);
  }
  if (back) { ctx.fillStyle = back; ctx.fillRect(x - 3, y - size, w + 6, size + 3); }
  ctx.fillStyle = color; ctx.fillText(t, x, y);
  return w;
}

function tileVideo(ctx: CanvasRenderingContext2D, s: Scene, c: Extract<Clip, { kind: 'video' }>, x: number, y: number, h: number, cx: number, cw: number): void {
  const v = s.p.assets[c.assetId]?.video, tw = Math.max(12, h * (v ? v.width / v.height : 16 / 9));
  for (let i = Math.floor((cx - x) / tw); x + i * tw < cx + cw; i++) {
    const img = s.small.thumb(s.p, c.assetId, Math.max(0, sourceTimeAt(c, ((i + 0.5) * tw) / s.scale, s.seq.fps)));
    if (img) ctx.drawImage(img, x + i * tw, y, tw, h);
  }
}
function tileImage(ctx: CanvasRenderingContext2D, s: Scene, assetId: string, x: number, y: number, h: number, cx: number, cw: number): void {
  const img = s.small.picture(s.p, { type: 'image', assetId });
  if (!img) return;
  const tw = Math.max(12, (h * img.width) / img.height);
  for (let i = Math.floor((cx - x) / tw); x + i * tw < cx + cw; i++) ctx.drawImage(img, x + i * tw, y, tw, h);
}
/** Pages are tall, so each tile shows the band the camera is looking at. */
function tileCapture(ctx: CanvasRenderingContext2D, s: Scene, c: Extract<Clip, { kind: 'capture' }>, x: number, y: number, h: number, cx: number, cw: number): void {
  const cap = s.p.captures[c.captureId];
  if (!cap?.frames.length) return;
  const tw = h * 1.5, actx = { fps: fpsNumber(s.seq.fps), duration: c.duration };
  for (let i = Math.floor((cx - x) / tw); x + i * tw < cx + cw; i++) {
    const f = Math.min(c.duration - 1, Math.max(0, ((i + 0.5) * tw) / s.scale)), img = s.small.picture(s.p, { type: 'capture', captureId: cap.id, frame: captureFrameAt(cap, mapTime(c.timeMap, f)) });
    if (!img) continue;
    let mid = 0.5;
    try { mid = at(c.view, f, actx)[1] / cap.viewport.height; } catch { /* a broken expression falls back to the middle */ }
    const sh = Math.min(img.height, img.width / 1.5), sy = Math.max(0, Math.min(img.height - sh, mid * img.height - sh / 2));
    ctx.drawImage(img, 0, sy, img.width, sh, x + i * tw, y, tw - 1, h);
  }
}

function wave(ctx: CanvasRenderingContext2D, s: Scene, c: AudioClip | SynthClip, x: number, y: number, h: number, cx: number, cw: number, t: Tone): void {
  const fps = fpsNumber(s.seq.fps), data: Peaks | null = c.kind === 'audio' ? s.small.waveform(s.p, c.assetId) : envelope(c, framesToSec(c.duration, s.seq.fps), s.changed);
  const mid = y + h / 2, tall = h / 2 - 2;
  ctx.fillStyle = 'rgb(255 255 255 / 0.12)'; ctx.fillRect(cx, Math.round(mid), cw, 1);
  if (!data) return;
  ctx.fillStyle = t.mark; ctx.globalAlpha *= 0.85;
  const actx = { fps, duration: c.duration }, flat = typeof c.gain === 'number' ? 10 ** (c.gain / 20) : null;
  ctx.beginPath();
  for (let px = Math.max(0, Math.floor(cx)); px < cx + cw; px++) {
    const f = (px - x) / s.scale, g = (px + 1 - x) / s.scale;
    if (g <= 0 || f >= c.duration) continue;
    const a = c.kind === 'audio' ? sourceTimeAt(c, f, s.seq.fps) : f / fps, b = c.kind === 'audio' ? sourceTimeAt(c, g, s.seq.fps) : g / fps;
    const i0 = Math.max(0, Math.floor(Math.min(a, b) * data.perSecond)), i1 = Math.min(data.max.length, Math.max(i0 + 1, Math.ceil(Math.max(a, b) * data.perSecond)));
    let v = 0;
    for (let i = i0; i < i1; i++) { const m = Math.max(data.max[i], -data.min[i]); if (m > v) v = m; }
    let gain = flat ?? 1;
    if (flat === null) try { gain = 10 ** (at(c.gain as never, f, actx) as unknown as number / 20); } catch { gain = 1; }
    if (c.fadeIn && f < c.fadeIn) gain *= Math.max(0, f / c.fadeIn);
    if (c.fadeOut && f > c.duration - c.fadeOut) gain *= Math.max(0, (c.duration - f) / c.fadeOut);
    // Quiet speech would be a flat line on a linear scale.
    const q = Math.min(1, v * gain) ** 0.6 * tall;
    if (q > 0.4) ctx.rect(px, mid - q, 1, q * 2);
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** What a fade takes away, and the handles that change it. */
function fades(ctx: CanvasRenderingContext2D, s: Scene, c: AudioClip | SynthClip, x: number, y: number, h: number, handles: boolean): void {
  const k = colours(), a = c.fadeIn * s.scale, b = c.fadeOut * s.scale, end = x + c.duration * s.scale - 1, spots = handles ? fadeSpots(c, s.scale) : null;
  ctx.fillStyle = 'rgb(17 17 17 / 0.55)'; ctx.strokeStyle = 'rgb(242 242 242 / 0.6)'; ctx.lineWidth = 1;
  if (a > 2) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + a, y); ctx.lineTo(x, y + h); ctx.fill(); ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + a, y); ctx.stroke(); }
  if (b > 2) { ctx.beginPath(); ctx.moveTo(end, y); ctx.lineTo(end - b, y); ctx.lineTo(end, y + h); ctx.fill(); ctx.beginPath(); ctx.moveTo(end, y + h); ctx.lineTo(end - b, y); ctx.stroke(); }
  if (spots && !c.locked) for (const p of [spots.in, spots.out]) { ctx.beginPath(); ctx.arc(x + p, y + 5, 3.5, 0, Math.PI * 2); ctx.fillStyle = k['text-1']; ctx.fill(); ctx.strokeStyle = 'rgb(17 17 17 / 0.8)'; ctx.stroke(); }
}

function keys(ctx: CanvasRenderingContext2D, s: Scene, c: Clip, x: number, y: number): void {
  const frames = new Set(animatedPaths(c).flatMap((a) => a.frames));
  if (!frames.size) return;
  ctx.fillStyle = 'rgb(17 17 17 / 0.5)'; ctx.fillRect(x, y - 4, c.duration * s.scale, 10);
  ctx.fillStyle = colours()['text-1'];
  for (const f of frames) if (f >= 0 && f <= c.duration) diamond(ctx, x + f * s.scale, y, 3);
}
export function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.fill(); }

function drawTransitions(ctx: CanvasRenderingContext2D, s: Scene, l: Lane, x: (f: number) => number, y: number, from: number, to: number): void {
  for (const c of visible(l.track, from, to)) for (const side of ['in', 'out'] as const) {
    const t = side in c ? (c as { in?: { frames: number }; out?: { frames: number } })[side] : undefined;
    if (!t) continue;
    const n = Math.min(t.frames, c.duration), a = side === 'in' ? x(c.start) : x(clipEnd(c) - n), w = n * s.scale;
    if (w < 3) continue;
    ctx.fillStyle = 'rgb(242 242 242 / 0.28)'; ctx.beginPath();
    if (side === 'in') { ctx.moveTo(a, y + l.h); ctx.lineTo(a + w, y); ctx.lineTo(a, y); } else { ctx.moveTo(a, y); ctx.lineTo(a + w, y); ctx.lineTo(a + w, y + l.h); }
    ctx.fill();
  }
}

function hatch(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  const a = Math.max(0, x), b = Math.min(ctx.canvas.width, x + w);
  if (b <= a) return;
  ctx.save(); ctx.beginPath(); ctx.rect(a, y, b - a, h); ctx.clip();
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
  for (let i = Math.floor((a - h) / 8) * 8; i < b; i += 8) { ctx.moveTo(i, y + h); ctx.lineTo(i + h, y); }
  ctx.stroke(); ctx.restore();
}
function padlock(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.fillStyle = color; ctx.fillRect(x, y + 3, 7, 5);
  ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x + 3.5, y + 3, 2.2, Math.PI, 0); ctx.stroke();
}
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void { ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, r)); }
