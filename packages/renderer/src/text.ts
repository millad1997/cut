import { ease, rand, type Ease, type TextAnim, type TextClip, type TextStyle } from '@cut/core';
import { drawGlyphs, still, type Glyph, type Motion } from './glyphs.ts';
import { clamp, mix, roundRectPath } from './geometry.ts';
import { isJoinedScript, layoutText, splitGraphemes, textWidth, type LaidLine, type TextLayout } from './text-layout.ts';
import type { Ctx2D, Env } from './types.ts';

export const textLayout = (env: Env, c: TextClip): TextLayout => layoutText(env, { text: c.text, style: c.style, maxWidth: c.maxWidth, maxLines: c.maxLines, spans: c.spans });

const DEFAULT_EASE: Partial<Record<TextAnim['type'], Ease>> = {
  fade: 'inOut', rise: { bezier: [0.16, 1, 0.3, 1] }, drop: { bezier: [0.16, 1, 0.3, 1] }, pop: { bezier: [0.22, 1.7, 0.36, 1] }, slam: { bezier: [0.5, 0, 0.75, 0] },
  blur: 'outCubic', mask: { bezier: [0.16, 1, 0.3, 1] }, track: { bezier: [0.16, 1, 0.3, 1] }, 'slide-left': { bezier: [0.16, 1, 0.3, 1] }, 'slide-right': { bezier: [0.16, 1, 0.3, 1] }, wave: { bezier: [0.3, 1.5, 0.5, 1] },
};
/** These only make sense letter by letter; `by` then decides which letters share a clock. */
const PER_LETTER = new Set<TextAnim['type']>(['typewriter', 'track', 'wave', 'scramble']);
const SCRAMBLE = [...'ABCDEFGHKLMNPRSTUVXYZabcdefghiklmnorstuvxyz0123456789#%&*+=/'];
/** A random letter about as wide as the real one, so neighbours never collide. */
function standIn(env: Env, g: Glyph, r: number): string {
  const near = env.cache.value(`near|${g.face.family}|${g.face.weight}|${g.text}`, () => {
    const upper = /[\p{Lu}\p{N}]/u.test(g.text), pool = SCRAMBLE.filter((c) => (upper ? c === c.toUpperCase() : c === c.toLowerCase()));
    return pool.map((c) => ({ c, d: Math.abs(textWidth(env, g.face, 1, c) - g.width / g.size) })).sort((a, b) => a.d - b.d).slice(0, 9).map((x) => x.c);
  });
  return near[Math.floor(r * near.length)];
}
/** Typing goes letter by letter unless whole words or lines were asked for. */
const typingBy = (a: TextAnim): TextAnim['by'] => (a.type === 'typewriter' && a.by === 'block' ? 'char' : a.by);

interface Atom { glyphs: Glyph[]; line: number; word: number; x: number; w: number; cy: number }

/** Splits the layout into the pieces the animation moves. */
function atoms(env: Env, lay: TextLayout, style: TextStyle, by: TextAnim['by']): Atom[] {
  const out: Atom[] = [];
  lay.lines.forEach((line, li) => {
    for (const w of line.words) {
      const glyph = (text: string, r: (typeof w.runs)[number], x: number, width: number): Glyph =>
        ({ text, face: r.face, size: lay.size, color: r.color ?? style.color, tracking: lay.tracking, x, y: line.baseline, width, rtl: w.rtl, motion: still() });
      if (by !== 'char' || w.rtl || w.runs.some((r) => isJoinedScript(r.text))) {
        out.push({ glyphs: w.runs.map((r) => glyph(r.text, r, w.x + r.x, r.width)), line: li, word: w.index, x: w.x, w: w.width, cy: line.cy });
        continue;
      }
      for (const r of w.runs) {
        let before = '';
        splitGraphemes(r.text).forEach((ch, i) => {
          const cw = textWidth(env, r.face, lay.size, ch);
          const x = w.x + r.x + textWidth(env, r.face, lay.size, before + ch) - cw + i * lay.tracking;
          out.push({ glyphs: [{ ...glyph(ch, r, x, cw), tracking: 0 }], line: li, word: w.index, x, w: cw, cy: line.cy });
          before += ch;
        });
      }
    }
  });
  return out;
}

/** One animated group: its atoms, pivot and order. */
interface Unit { atoms: Atom[]; index: number; px: number; py: number; x0: number; x1: number }
function group(lay: TextLayout, list: Atom[], by: TextAnim['by']): Unit[] {
  const units = new Map<number, Atom[]>();
  list.forEach((a, i) => { const k = by === 'block' ? 0 : by === 'line' ? a.line : by === 'word' ? a.word : i; units.set(k, [...(units.get(k) ?? []), a]); });
  return [...units.values()].map((as, index) => {
    const x0 = Math.min(...as.map((a) => a.x)), x1 = Math.max(...as.map((a) => a.x + a.w));
    const y0 = Math.min(...as.map((a) => a.cy)), y1 = Math.max(...as.map((a) => a.cy));
    return { atoms: as, index, px: (x0 + x1) / 2, py: (y0 + y1) / 2, x0, x1 };
  }).map((u) => (by === 'block' ? { ...u, py: lay.h / 2 } : u));
}

/** Longest the whole staggered animation may run, so late words still have time to be read. */
const MAX_SHARE = 0.55;
export interface AnimTiming { frames: number; stagger: number; total: number }
export function animTiming(a: TextAnim, units: number, duration: number): AnimTiming {
  const limit = Math.max(1, duration * MAX_SHARE);
  const frames = Math.min(a.frames, limit);
  const stagger = units > 1 ? Math.min(a.stagger, (limit - frames) / (units - 1)) : 0;
  return { frames, stagger, total: frames + stagger * Math.max(0, units - 1) };
}

/** Unit progress 0 (hidden) → 1 (at rest). */
type Clock = (unit: number, sub: number, subs: number) => number;

interface PoseInput { type: TextAnim['type']; by: TextAnim['by']; ease?: Ease; em: number; lh: number; spanSec: number; line: LaidLine; /** Width of the moving piece. */ width: number }
function pose(p: number, o: PoseInput): Omit<Motion, 'px' | 'py'> {
  const { type, ease: e, em, lh, spanSec, line, width } = o;
  // Single words and letters have neighbours close by, so they travel less than a whole block may.
  const small = o.by === 'word' || o.by === 'char';
  const m = { opacity: 1, dx: 0, dy: 0, scale: 1, rotation: 0, blur: 0 } as Omit<Motion, 'px' | 'py'>;
  if (p >= 1) return m;
  const v = ease(e ?? DEFAULT_EASE[type] ?? 'outCubic', p, spanSec);
  const soon = (share: number) => clamp(p / share, 0, 1);
  switch (type) {
    case 'none': break;
    case 'fade': m.opacity = v; break;
    case 'rise': m.dy = (1 - v) * em * 0.6; m.opacity = soon(0.45); break;
    case 'drop': m.dy = -(1 - v) * em * (small ? 0.42 : 0.6); m.opacity = soon(0.45); break;
    // The overshoot is limited in pixels: a wide word must not swell into the space next to it.
    case 'pop': m.scale = Math.min(Math.max(0.01, mix(0.62, 1, v)), 1 + (0.09 * em) / Math.max(em, width)); m.opacity = soon(0.28); break;
    case 'slam': {
      // Falls in fast, overshoots into the page a little on contact, then settles.
      const hit = 0.52, far = small ? 1.28 : 1.75;
      if (p < hit) { const t = ease(e ?? DEFAULT_EASE.slam, p / hit, spanSec * hit); m.scale = mix(far, 0.955, t); m.opacity = small ? clamp((p / hit - 0.12) / 0.5, 0, 1) : clamp(p / (hit * 0.55), 0, 1); m.blur = small ? 0 : (1 - t) * em * 0.035; }
      else { const t = (p - hit) / (1 - hit); m.scale = mix(0.955, 1, 1 - (1 - t) ** 3); }
      break;
    }
    case 'blur': m.blur = (1 - v) * em * 0.2; m.opacity = ease('inOut', soon(0.8)); m.scale = mix(1.05, 1, v); break;
    case 'mask': m.dy = (1 - v) * lh * 1.08; m.clip = [-1e5, line.cy - lh / 2 - em * 0.06, 2e5, lh + em * 0.12]; break;
    case 'slide-left': m.dx = (1 - v) * em * (small ? 0.45 : 1.6); m.opacity = soon(0.5); break;
    case 'slide-right': m.dx = -(1 - v) * em * (small ? 0.45 : 1.6); m.opacity = soon(0.5); break;
    case 'wave': m.dy = (1 - v) * em * 0.5; m.rotation = (1 - v) * 7; m.opacity = soon(0.35); break;
    case 'track': case 'typewriter': case 'scramble': break;
  }
  return m;
}

function animate(env: Env, lay: TextLayout, style: TextStyle, anim: TextAnim, clock: Clock, spanSec: number, f: number, seed: number): { glyphs: Glyph[]; lines: Map<number, Motion>; words: Map<number, Motion>; caret: { x: number; line: number } | null } {
  const letters = PER_LETTER.has(anim.type);
  const list = atoms(env, lay, style, letters ? 'char' : anim.by);
  const units = group(lay, list, typingBy(anim));
  const glyphs: Glyph[] = [], lines = new Map<number, Motion>(), words = new Map<number, Motion>();
  let caret: { x: number; line: number } | null = null, serial = 0;
  for (const u of units) {
    const n = u.atoms.length;
    u.atoms.forEach((a, j) => {
      const p = clock(u.index, j, n), line = lay.lines[a.line];
      const m: Motion = { ...pose(p, { type: anim.type, by: anim.by, ease: anim.ease, em: lay.size, lh: lay.lineHeight, spanSec, line, width: u.x1 - u.x0 }), px: anim.type === 'wave' ? a.x + a.w / 2 : u.px, py: anim.type === 'wave' ? line.baseline : u.py };
      let text: string | null = null;
      if (anim.type === 'track') {
        const v = ease(anim.ease ?? DEFAULT_EASE.track, p, spanSec), mid = line.x + line.width / 2;
        // Letters start spread apart and close up; each line opens around its own centre.
        m.dx = (a.x + a.w / 2 - mid) * 0.38 * (1 - v);
        m.opacity = clamp(p / 0.6, 0, 1);
      } else if (anim.type === 'typewriter') {
        m.opacity = p > 0 ? 1 : 0;
        if (p > 0) caret = { x: a.x + a.w, line: a.line };
      } else if (anim.type === 'scramble') {
        m.opacity = clamp(p * 6, 0, 1);
        if (p > 0 && p < 1 && /[\p{L}\p{N}]/u.test(a.glyphs[0].text)) text = standIn(env, a.glyphs[0], rand(seed + serial * 31, Math.floor(f / 2)));
      }
      serial++;
      for (const g of a.glyphs) {
        if (!text) { glyphs.push({ ...g, motion: m }); continue; }
        const w = textWidth(env, g.face, g.size, text);
        // A stand-in letter is centred in the slot of the real one, so the line never jitters.
        glyphs.push({ ...g, text, x: g.x + (g.width - w) / 2, width: w, motion: { ...m, opacity: m.opacity * 0.75 } });
      }
      if (!((lines.get(a.line)?.opacity ?? -1) >= m.opacity)) lines.set(a.line, m);
      if (!((words.get(a.word)?.opacity ?? -1) >= m.opacity)) words.set(a.word, m);
    });
  }
  return { glyphs, lines, words, caret };
}

const TEXT_BOX = 1.02; // Height of the area a box hugs, as a share of the font size.

/** Backgrounds behind text. Touching line boxes are merged into one outline with rounded inner corners. */
export function drawTextBoxes(ctx: Ctx2D, lay: TextLayout, box: NonNullable<TextStyle['box']>, progress: (line: number, word: number) => { opacity: number; reveal: number }): void {
  const half = (lay.size * TEXT_BOX) / 2 + box.padY;
  // Descenders hang below the capitals the lines are centred on; a small shift balances the padding.
  const shift = lay.size * 0.035;
  ctx.fillStyle = box.color;
  const alpha = ctx.globalAlpha;
  const filled = lay.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.words.length);
  if (!filled.length) return;
  if (box.mode === 'block') {
    const x0 = Math.min(...filled.map(({ l }) => l.x)), x1 = Math.max(...filled.map(({ l }) => l.x + l.width));
    const a = progress(0, 0);
    ctx.globalAlpha = alpha * a.opacity;
    ctx.beginPath();
    roundRectPath(ctx, x0 - box.padX, filled[0].l.cy - half + shift, x1 - x0 + box.padX * 2, filled[filled.length - 1].l.cy - filled[0].l.cy + half * 2, box.radius);
    ctx.fill();
  } else if (box.mode === 'word') {
    for (const { l, i } of filled) {
      for (const w of l.words) { ctx.globalAlpha = alpha * progress(i, w.index).opacity; ctx.beginPath(); roundRectPath(ctx, w.x - box.padX, l.cy - half + shift, w.width + box.padX * 2, half * 2, box.radius); ctx.fill(); }
    }
  } else {
    const first = progress(filled[0].i, 0).opacity, whole = filled.every(({ i }) => { const p = progress(i, 0); return p.opacity === first && p.reveal >= 1; });
    if (whole && filled.length > 1 && half * 2 >= lay.lineHeight - 0.5) { ctx.globalAlpha = alpha * first; mergedLines(ctx, filled.map(({ l }) => l), box, half, shift); }
    else for (const { l, i } of filled) {
      const p = progress(i, 0);
      if (p.opacity <= 0 || p.reveal <= 0) continue;
      ctx.globalAlpha = alpha * p.opacity;
      const w = (l.width + box.padX * 2) * p.reveal;
      ctx.beginPath(); roundRectPath(ctx, l.x - box.padX, l.cy - half + shift, w, half * 2, box.radius); ctx.fill();
    }
  }
  ctx.globalAlpha = alpha;
}

function mergedLines(ctx: Ctx2D, lines: LaidLine[], box: { padX: number; radius: number }, half: number, shift: number): void {
  const rows = lines.map((l) => ({ x0: l.x - box.padX, x1: l.x + l.width + box.padX, y0: l.cy - half + shift, y1: l.cy + half + shift }));
  // Meet halfway between lines so overlapping boxes share one seam.
  for (let i = 1; i < rows.length; i++) { const m = (rows[i - 1].y1 + rows[i].y0) / 2; rows[i - 1].y1 = m; rows[i].y0 = m; }
  // Steps too small for a curve would look like a mistake, so near-equal edges are aligned.
  const near = Math.max(4, box.radius * 0.9);
  for (let pass = 0; pass < rows.length; pass++) for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (Math.abs(a.x0 - b.x0) < near) a.x0 = b.x0 = Math.min(a.x0, b.x0);
    if (Math.abs(a.x1 - b.x1) < near) a.x1 = b.x1 = Math.max(a.x1, b.x1);
  }
  const pts: [number, number][] = [];
  rows.forEach((r) => { pts.push([r.x1, r.y0], [r.x1, r.y1]); });
  [...rows].reverse().forEach((r) => { pts.push([r.x0, r.y1], [r.x0, r.y0]); });
  const clean = pts.filter((p, i) => { const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]; return !((a[0] === p[0] && b[0] === p[0]) || (a[0] === p[0] && a[1] === p[1])); });
  ctx.beginPath();
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  clean.forEach((p, i) => {
    const prev = clean[(i + clean.length - 1) % clean.length], next = clean[(i + 1) % clean.length];
    const r = Math.min(box.radius, Math.hypot(p[0] - prev[0], p[1] - prev[1]) / 2, Math.hypot(p[0] - next[0], p[1] - next[1]) / 2);
    if (i === 0) ctx.moveTo(...mid(prev, p));
    ctx.arcTo(p[0], p[1], ...mid(p, next), r);
  });
  ctx.closePath();
  ctx.fill();
}

export function drawText(ctx: Ctx2D, env: Env, c: TextClip, f: number): void {
  const lay = textLayout(env, c), st = c.style;
  const last = c.duration - 1;
  const inA = c.animIn && c.animIn.type !== 'none' && c.animIn.frames > 0 ? c.animIn : null;
  const outA = c.animOut && c.animOut.type !== 'none' && c.animOut.frames > 0 ? c.animOut : null;
  const letters = () => splitGraphemes(c.text.replace(/\s/g, '')).length;
  const count = (a: TextAnim) => { const by = typingBy(a); return by === 'block' ? 1 : by === 'line' ? lay.lines.length : by === 'word' ? lay.lines.reduce((n, l) => n + l.words.length, 0) : letters(); };
  // Scrambling and waves run through the letters of a unit in order.
  const within = (a: TextAnim, p: number, j: number, n: number) => {
    if (a.type === 'scramble') return clamp((p * (n + 6) - j) / 6, 0, 1);
    if (a.type === 'wave' && a.by !== 'char' && n > 1) return clamp(p * 1.7 - (0.7 * j) / (n - 1), 0, 1);
    return p;
  };
  // A typewriter without a stagger types everything within `frames`; for other effects `frames` is the length per unit.
  const timing = (a: TextAnim): AnimTiming => {
    const n = count(a), limit = c.duration * MAX_SHARE;
    if (a.type !== 'typewriter') return animTiming(a, n, c.duration);
    const stagger = Math.min(a.stagger > 0 ? a.stagger : a.frames / n, limit / n);
    return { frames: 1, stagger, total: stagger * (n - 1) + 1 };
  };

  let anim: TextAnim | null = null, clock: Clock = () => 1, spanSec = 0;
  const run = (a: TextAnim, t: AnimTiming, p: (unit: number) => number) => { anim = a; spanSec = t.frames / env.fps; clock = (i, j, n) => within(a, p(i), j, n); };
  if (inA) {
    const t = timing(inA);
    if (f < t.total) run(inA, t, (i) => clamp((f + 1 - i * t.stagger) / Math.max(1, t.frames), 0, 1));
  }
  if (outA && !anim) {
    const t = timing(outA), from = last - t.total;
    if (f > from) run(outA, t, (i) => 1 - clamp((f - from - i * t.stagger) / Math.max(1, t.frames), 0, 1));
  }

  const style = { stroke: st.stroke, shadow: st.shadow };
  const playing = anim as TextAnim | null;
  if (!playing) {
    if (st.box) drawTextBoxes(ctx, lay, st.box, () => ({ opacity: 1, reveal: 1 }));
    // A box already lifts the text off the picture; a shadow inside it would only look dirty.
    drawGlyphs(ctx, env, atoms(env, lay, st, 'word').flatMap((a) => a.glyphs), st.box ? { stroke: st.stroke } : style);
    return;
  }
  const moves = animate(env, lay, st, playing, clock, spanSec, f, env.p.seed + c.start), { glyphs, caret } = moves;
  ctx.save();
  if (st.box) drawMovingBoxes(ctx, lay, st.box, playing, moves, clock, playing === outA && playing !== inA);
  drawGlyphs(ctx, env, glyphs, st.box ? { stroke: st.stroke } : style);
  ctx.restore();
  if (caret && playing === inA) {
    ctx.fillStyle = st.color;
    ctx.fillRect(caret.x + lay.size * 0.08, lay.lines[caret.line].baseline - lay.cap * 1.08, Math.max(2, lay.size * 0.06), lay.cap * 1.16);
  }
}

/**
 * Boxes travel with their text when whole blocks, lines or words move. For reveals and finer animations they open like a
 * shutter first, and the text is clipped to the open part so it is never read without its background.
 */
function drawMovingBoxes(ctx: Ctx2D, lay: TextLayout, box: NonNullable<TextStyle['box']>, anim: TextAnim, moves: ReturnType<typeof animate>, clock: Clock, leaving: boolean): void {
  const wipes = anim.type === 'mask' || anim.type === 'typewriter' || anim.type === 'track' || anim.type === 'scramble';
  const riding = (m: Motion, draw: () => void) => {
    if (m.opacity <= 0) return;
    ctx.save();
    ctx.translate(m.px + m.dx, m.py + m.dy); ctx.rotate((m.rotation * Math.PI) / 180); ctx.scale(m.scale, m.scale); ctx.translate(-m.px, -m.py);
    draw();
    ctx.restore();
  };
  if (!wipes && anim.by === 'block') { const m = moves.lines.get(0); if (m) riding(m, () => drawTextBoxes(ctx, lay, box, () => ({ opacity: m.opacity, reveal: 1 }))); return; }
  if (!wipes && anim.by === 'line' && box.mode !== 'block') { for (const [i, m] of moves.lines) riding(m, () => drawTextBoxes(ctx, lay, box, (l) => ({ opacity: l === i ? m.opacity : 0, reveal: 1 }))); return; }
  if (!wipes && anim.by === 'word' && box.mode === 'word') { for (const [i, m] of moves.words) riding(m, () => drawTextBoxes(ctx, lay, box, (_, w) => ({ opacity: w === i ? m.opacity : 0, reveal: 1 }))); return; }
  // On the way out the box stays until its last word is gone.
  if (!wipes && leaving) { const most = Math.max(0, ...[...moves.lines.values()].map((m) => m.opacity)); drawTextBoxes(ctx, lay, box, (i) => ({ opacity: box.mode === 'block' ? most : moves.lines.get(i)?.opacity ?? 0, reveal: 1 })); return; }

  const opened = (line: number): number => {
    const l = lay.lines[line], caret = moves.caret;
    if (anim.type === 'typewriter') return !caret || line > caret.line ? 0 : line < caret.line ? 1 : clamp((caret.x - l.x + box.padX * 2 + lay.size * 0.1) / (l.width + box.padX * 2), 0, 1);
    const words = l?.words ?? [], unit = anim.by === 'line' ? line : anim.by === 'word' ? words[leaving ? words.length - 1 : 0]?.index ?? 0 : 0;
    return ease({ bezier: [0.65, 0, 0.35, 1] }, clamp(clock(unit, 0, 1) * (leaving ? 1.2 : 2.2), 0, 1));
  };
  drawTextBoxes(ctx, lay, box, (i) => ({ opacity: opened(i) > 0 ? 1 : 0, reveal: opened(i) }));
  if (box.mode !== 'line') return;
  ctx.beginPath();
  lay.lines.forEach((l, i) => ctx.rect(l.x - box.padX, l.cy - lay.lineHeight / 2 - box.padY, (l.width + box.padX * 2) * opened(i), lay.lineHeight + box.padY * 2));
  ctx.clip();
}
