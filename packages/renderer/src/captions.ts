import { ease, PLATFORMS, safeArea, type CaptionClip, type Rect, type Sequence, type TextStyle, type Track } from '@cut/core';
import { drawGlyphs, still, type Glyph } from './glyphs.ts';
import { clamp, mix, roundRectPath } from './geometry.ts';
import { resolveFace } from './fonts.ts';
import { layoutText, splitGraphemes, textWidth, type LaidWord, type TextLayout } from './text-layout.ts';
import { drawTextBoxes } from './text.ts';
import { blendColour, readableOn } from './colour.ts';
import type { Ctx2D, Env } from './types.ts';

export const DEFAULT_CAPTION_STYLE: TextStyle = {
  family: 'Inter', weight: 800, italic: false, size: 68, lineHeight: 1.16, tracking: -0.01, color: '#ffffff', align: 'center', uppercase: false,
  shadow: { color: 'rgba(0,0,0,0.55)', blur: 18, x: 0, y: 3 }, stroke: { color: 'rgba(0,0,0,0.65)', width: 2.5 },
};

/** Room for centred captions that no platform's own interface covers: the overlap of every vertical safe area. */
export function defaultCaptionArea(width: number, height: number): { y: number; maxWidth: number } {
  if (height <= width) return { y: height * 0.86, maxWidth: width * 0.72 };
  const areas = Object.values(PLATFORMS).map((p) => safeArea(p.id, width, height));
  const left = Math.max(...areas.map((a) => a.x)), right = Math.min(...areas.map((a) => a.x + a.w));
  const bottom = Math.min(...areas.map((a) => a.y + a.h));
  return { y: bottom - height * 0.075, maxWidth: 2 * Math.min(width / 2 - left, right - width / 2) };
}

export interface CaptionLayout { layout: TextLayout; style: TextStyle; /** Top-left of the block in sequence pixels. */ x: number; y: number }
export function captionLayout(env: Env, seq: Sequence, track: Track, c: CaptionClip): CaptionLayout {
  const scale = Math.min(seq.width, seq.height) / 1080;
  const base = track.captionStyle ?? { ...DEFAULT_CAPTION_STYLE, size: DEFAULT_CAPTION_STYLE.size * scale };
  const style: TextStyle = { ...base, ...c.style };
  const d = defaultCaptionArea(seq.width, seq.height);
  const maxWidth = Math.max(40, (track.captionMaxWidth ?? d.maxWidth) - (style.box ? style.box.padX * 2 : 0));
  const layout = layoutText(env, { text: c.text, style, maxWidth, slotWeight: style.highlight?.mode === 'weight' ? heavier(style.weight) : undefined, wordGap: style.highlight?.mode === 'box' ? 0.32 : undefined });
  return { layout, style, x: (seq.width - maxWidth) / 2, y: (c.y ?? track.captionY ?? d.y) - layout.h / 2 };
}
const heavier = (w: number): number => Math.min(900, w + 300);

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/**
 * Start and end frame of every displayed word. When the caption text was corrected by hand the recognised words may no
 * longer match one to one; the edited words then share the same time span in proportion to their length.
 */
export function wordTimes(c: CaptionClip): { f0: number; f1: number }[] {
  const shown = c.text.split(/\s+/).filter(Boolean);
  if (!c.words.length) return [];
  if (shown.length === c.words.length) return c.words.map(({ f0, f1 }) => ({ f0, f1 }));
  const times: ({ f0: number; f1: number } | null)[] = shown.map(() => null);
  let from = 0;
  shown.forEach((w, i) => {
    const j = c.words.findIndex((x, k) => k >= from && k <= from + 3 && plain(x.text) === plain(w) && plain(w) !== '');
    if (j >= 0) { times[i] = { f0: c.words[j].f0, f1: c.words[j].f1 }; from = j + 1; }
  });
  const end = c.words[c.words.length - 1].f1;
  for (let i = 0; i < times.length; i++) {
    if (times[i]) continue;
    let j = i;
    while (j < times.length && !times[j]) j++;
    const a = i ? times[i - 1]!.f1 : c.words[0].f0, b = j < times.length ? times[j]!.f0 : end;
    const len = shown.slice(i, j).map((w) => splitGraphemes(w).length + 1), total = len.reduce((x, y) => x + y, 0);
    let at = a;
    for (let k = i; k < j; k++) { const d = ((Math.max(b, a) - a) * len[k - i]) / total; times[k] = { f0: at, f1: at + d }; at += d; }
  }
  return times as { f0: number; f1: number }[];
}

/** Frames a highlight takes to move or change colour: quick enough to stay on the beat, long enough not to flicker. */
const SHIFT = 3;

export function drawCaption(ctx: Ctx2D, env: Env, track: Track, c: CaptionClip, f: number): void {
  const { layout: lay, style, x, y } = captionLayout(env, env.seq, track, c);
  const hl = style.highlight, mode = hl?.mode ?? 'none', accent = hl?.color ?? '#ffe14a';
  const times = wordTimes(c), words = lay.lines.flatMap((l) => l.words.map((w) => ({ w, l })));
  let current = -1;
  times.forEach((t, i) => { if (f >= t.f0) current = i; });
  // Between words the last one stays marked; before the first and well after the last none is.
  if (current >= 0 && current === times.length - 1 && f > times[current].f1 + 8) current = -1;

  ctx.save();
  ctx.translate(x, y);
  if (style.box) drawTextBoxes(ctx, lay, style.box, () => ({ opacity: 1, reveal: 1 }));
  if (mode === 'box' && current >= 0 && words[current]) drawWordBox(ctx, lay, style, words, times, current, f, accent);

  const glyphs: Glyph[] = words.flatMap(({ w, l }, i) => w.runs.map((r): Glyph => {
    const t = times[i], since = t ? f - t.f0 + 1 : 1;
    let color = r.color ?? style.color, face = r.face;
    const motion = still(w.x + w.width / 2, l.cy);
    if (t && (mode === 'color' || mode === 'box')) {
      const target = mode === 'color' ? accent : hl?.textColor ?? readableOn(accent);
      const on = i === current ? clamp(since / SHIFT, 0, 1) : i === current - 1 ? 1 - clamp((f - times[current].f0 + 1) / SHIFT, 0, 1) : 0;
      // Under a moving box the text must flip at once, or it is unreadable for a moment.
      color = mode === 'box' ? (i === current ? target : color) : blendColour(color, target, on);
      if (mode === 'color' && i === current) motion.scale = 1 + 0.045 * Math.sin(Math.PI * clamp(since / 7, 0, 1));
    }
    if (mode === 'weight' && i === current) { face = resolveFace(env, r.face.family, heavier(r.face.weight), r.face.italic); if (hl?.color) color = hl.color; }
    if (mode === 'reveal' && t) {
      const p = clamp(since / 4, 0, 1);
      motion.opacity = f < t.f0 ? 0 : p;
      motion.dy = f < t.f0 ? 0 : (1 - ease('outCubic', p)) * lay.size * 0.16;
      if (hl?.color && i === current) color = hl.color;
    }
    // The slot is as wide as the heaviest version, so a lighter word is centred in it.
    const slack = mode === 'weight' ? (r.width - textWidth(env, face, lay.size, r.text, lay.tracking, w.rtl)) / 2 : 0;
    return { text: r.text, face, size: lay.size, color, tracking: lay.tracking, x: w.x + r.x + slack, y: l.baseline, width: r.width, rtl: w.rtl, motion };
  }));
  drawGlyphs(ctx, env, glyphs, style.box ? { stroke: style.stroke } : { stroke: style.stroke, shadow: style.shadow });
  ctx.restore();
}

/** The marker slides from word to word on one line and pops in when it changes lines. */
function drawWordBox(ctx: Ctx2D, lay: TextLayout, style: TextStyle, words: { w: LaidWord; l: TextLayout['lines'][number] }[], times: { f0: number; f1: number }[], i: number, f: number, color: string): void {
  const padX = lay.size * 0.16, half = lay.size * 0.56 + (style.stroke?.width ?? 0) * 0.5;
  const rect = (k: number): Rect => { const { w, l } = words[k]; return [w.x - padX, l.cy - half + lay.size * 0.035, w.width + padX * 2, half * 2]; };
  const p = clamp((f - times[i].f0 + 1) / SHIFT, 0, 1), v = ease('outCubic', p);
  let r = rect(i);
  if (i > 0 && words[i - 1].l === words[i].l && times[i].f0 - times[i - 1].f1 < 10) { const a = rect(i - 1); r = r.map((n, k) => mix(a[k], n, v)) as Rect; }
  else { const s = mix(0.82, 1, v), cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2; r = [cx - (r[2] / 2) * s, cy - (r[3] / 2) * s, r[2] * s, r[3] * s]; }
  ctx.fillStyle = color;
  ctx.beginPath();
  roundRectPath(ctx, r[0], r[1], r[2], r[3], lay.size * 0.18);
  ctx.fill();
}

/** Area the caption covers, for safe-area checks. */
export function captionRect(env: Env, seq: Sequence, track: Track, c: CaptionClip): Rect {
  const { layout: l, style, x, y } = captionLayout(env, seq, track, c);
  const lines = l.lines.filter((n) => n.words.length);
  if (!lines.length) return [x, y, 0, 0];
  const px = style.box?.padX ?? 0, py = style.box?.padY ?? 0;
  const x0 = Math.min(...lines.map((n) => n.x)), x1 = Math.max(...lines.map((n) => n.x + n.width));
  const top = lines[0].cy - l.size * 0.5 - py, bottom = lines[lines.length - 1].cy + l.size * 0.55 + py;
  return [x + x0 - px, y + top, x1 - x0 + px * 2, bottom - top];
}
