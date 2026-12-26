import type { TextStyle } from '@cut/core';
import { fontString, resolveFace, type Face } from './fonts.ts';
import type { Env } from './types.ts';
import { warn } from './types.ts';

export interface Span { from: number; to: number; color?: string; weight?: number; italic?: boolean; family?: string }
/** A stretch of text in one face and colour. `x` is relative to its word. */
export interface Run { text: string; face: Face; color?: string; x: number; width: number }
export interface LaidWord { runs: Run[]; /** Left edge inside the text box. */ x: number; width: number; index: number; /** Drawn from right to left, which decides on which side its punctuation lands. */ rtl: boolean }
export interface LaidLine { words: LaidWord[]; x: number; width: number; /** Vertical centre of the capitals. */ cy: number; baseline: number }
export interface TextLayout {
  /** Box used for positioning: the wrap width by the height of all lines. */
  w: number; h: number;
  lines: LaidLine[];
  /** Font size actually used; smaller than asked when the text had to be fitted. */
  size: number; lineHeight: number; cap: number;
  rtl: boolean; tracking: number;
}
export interface LayoutInput {
  text: string; style: TextStyle; maxWidth: number; maxLines?: number; spans?: Span[];
  /** Reserve room for this weight too, so a word can change weight without moving its neighbours. */
  slotWeight?: number;
  /** Smallest space between words as a share of the font size, for text whose words get a background. */
  wordGap?: number;
}

const MEASURE_PX = 200;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const splitGraphemes = (s: string): string[] => [...graphemes.segment(s)].map((g) => g.segment);

/** Width at `size`, measured large so hinting and rounding never change where a line breaks. The direction counts, because it decides which letters stand next to each other. */
export function textWidth(env: Env, face: Face, size: number, text: string, tracking = 0, rtl = false): number {
  const w = env.cache.value(`w|${face.family}|${face.weight}|${face.italic}|${rtl ? 'rtl' : ''}|${text}`, () => {
    const c = env.cache.measure();
    c.font = fontString(face, MEASURE_PX);
    c.direction = rtl ? 'rtl' : 'ltr';
    return c.measureText(text).width / MEASURE_PX;
  });
  // Letters of joined scripts touch; spacing them out would break the word.
  return w * size + (tracking && !isJoinedScript(text) ? tracking * splitGraphemes(text).length : 0);
}
/** Height of a capital letter as a fraction of the font size. Lines are centred on it, which looks right in any font. */
export function capHeight(env: Env, face: Face): number {
  return env.cache.value(`cap|${face.family}|${face.weight}|${face.italic}`, () => {
    const c = env.cache.measure();
    c.font = fontString(face, MEASURE_PX);
    return c.measureText('H').actualBoundingBoxAscent / MEASURE_PX || 0.7;
  });
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Whether text reads from right to left, going by its first letter. */
export const isRtl = (s: string): boolean => RTL.test(/\p{L}/u.exec(s)?.[0] ?? '');
/** Scripts whose letters join or reorder: animating them letter by letter would break the word. */
export const isJoinedScript = (s: string): boolean => /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(s);
const CJK = /[\u2e80-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/;
const NO_LINE_START = /^[、。，．！？）」』】〕…:;,.!?)\]}'"”’]/;

interface Token { runs: Run[]; width: number; /** Width of the space that follows, when it stays on the same line. */ space: number; text: string; newline: boolean }

function tokenise(env: Env, o: LayoutInput, size: number, tracking: number, rtl: boolean): Token[] {
  const { style, text } = o;
  const face = (sp?: Span) => resolveFace(env, sp?.family ?? style.family, sp?.weight ?? style.weight, sp?.italic ?? style.italic);
  const base = face();
  const natural = textWidth(env, base, size, ' ') + tracking;
  const spaceWidth = Math.max(natural, (o.wordGap ?? 0) * size, style.box?.mode === 'word' ? style.box.padX * 2 + size * 0.14 : 0);
  const spanAt = (i: number) => o.spans?.findLast((s) => i >= s.from && i < s.to);
  const out: Token[] = [];
  const build = (from: number, to: number): Token => {
    const runs: Run[] = [];
    let x = 0, i = from;
    while (i < to) {
      const sp = spanAt(i);
      let j = i + 1;
      while (j < to && spanAt(j) === sp) j++;
      const raw = text.slice(i, j), shown = style.uppercase ? raw.toLocaleUpperCase() : raw, fc = face(sp);
      let width = textWidth(env, fc, size, shown, tracking, rtl);
      if (o.slotWeight) width = Math.max(width, textWidth(env, resolveFace(env, fc.family, o.slotWeight, fc.italic), size, shown, tracking, rtl));
      runs.push({ text: shown, face: fc, color: sp?.color, x, width });
      x += width;
      i = j;
    }
    return { runs, width: Math.max(0, x - tracking), space: spaceWidth, text: text.slice(from, to), newline: false };
  };
  for (const m of text.matchAll(/\n|[^\s]+/g)) {
    if (m[0] === '\n') { out.push({ runs: [], width: 0, space: 0, text: '', newline: true }); continue; }
    if (!CJK.test(m[0])) { out.push(build(m.index, m.index + m[0].length)); continue; }
    // Scripts without spaces may break between any two characters, except before closing punctuation.
    let from = m.index;
    const parts: [number, number][] = [];
    for (const g of splitGraphemes(m[0])) {
      const last = parts[parts.length - 1];
      if (last && (NO_LINE_START.test(g) || (!CJK.test(g) && !CJK.test(text.slice(last[0], last[1]))))) last[1] = from + g.length;
      else parts.push([from, from + g.length]);
      from += g.length;
    }
    parts.forEach(([a, b], i) => { const t = build(a, b); if (i < parts.length - 1) t.space = 0; out.push(t); });
  }
  return out;
}

const WEAK_END = /^(a|an|the|of|to|in|on|at|for|and|or|but|with|is|are|was|my|your|our|we|i|it's|it)$/i;

/**
 * Breaks one paragraph into lines. First finds the fewest lines that fit, then picks the breaks that make those
 * lines most even, preferring to end a line where a sentence or phrase ends and never on a dangling small word.
 */
function breakLines(tokens: Token[], maxWidth: number, centred: boolean): Token[][] {
  if (!tokens.length) return [[]];
  const n = tokens.length;
  const lines: Token[][] = [[]];
  let w = 0;
  for (const t of tokens) {
    const cur = lines[lines.length - 1];
    const add = cur.length ? cur[cur.length - 1].space + t.width : t.width;
    if (cur.length && w + add > maxWidth + 0.01) { lines.push([t]); w = t.width; } else { cur.push(t); w += add; }
  }
  const count = lines.length;
  if (count === 1 || count > 8 || n > 90) return lines;
  const width = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += tokens[i].width + (i < b - 1 ? tokens[i].space : 0); return s; };
  const total = width(0, n), target = Math.min(maxWidth, total / count);
  const cost = (a: number, b: number, last: boolean) => {
    const lw = width(a, b);
    if (lw > maxWidth + 0.01) return Infinity;
    const d = (lw - target) / target;
    // Left-aligned text reads fine with a short last line, as long as it is not a single stray word.
    let c = last && !centred && d < 0 ? d * d * 0.35 : d * d;
    if (last) return b - a === 1 && count > 1 && lw < target * 0.45 ? c + 0.25 : c;
    const end = tokens[b - 1].text;
    if (/[.!?…]["”’)]?$/.test(end)) c -= 0.12; else if (/[,;:—–]$/.test(end)) c -= 0.05; else if (WEAK_END.test(end)) c += 0.06;
    return c;
  };
  const best: { c: number; prev: number }[][] = Array.from({ length: count + 1 }, () => Array.from({ length: n + 1 }, () => ({ c: Infinity, prev: 0 })));
  best[0][0].c = 0;
  for (let l = 1; l <= count; l++) for (let b = l; b <= n; b++) for (let a = l - 1; a < b; a++) {
    if (best[l - 1][a].c === Infinity) continue;
    const c = best[l - 1][a].c + cost(a, b, l === count);
    if (c < best[l][b].c) best[l][b] = { c, prev: a };
  }
  if (best[count][n].c === Infinity) return lines;
  const out: Token[][] = [];
  for (let l = count, b = n; l > 0; l--) { const a = best[l][b].prev; out.unshift(tokens.slice(a, b)); b = a; }
  return out;
}

/**
 * The order in which the words of one line stand, going in the line's own direction, and which way each of them is drawn. Two or more
 * words in a row of the other direction, such as an English name in a Hebrew sentence, keep their own order; a single one follows
 * the line, so the full stop after it ends up at the end of the line.
 */
function inOrder(tokens: Token[], rtl: boolean): { token: Token; at: number; rtl: boolean }[] {
  const dir: (boolean | null)[] = tokens.map((t) => (/\p{L}/u.test(t.text) ? isRtl(t.text) : null));
  // A number belongs to the words before it; a dash or an ampersand only when words of the same direction follow as well.
  tokens.forEach((t, i) => { dir[i] ??= /\p{N}/u.test(t.text) ? dir[i - 1] ?? rtl : null; });
  tokens.forEach((_, i) => { dir[i] ??= dir[i - 1] === dir[i + 1] ? dir[i - 1] ?? rtl : rtl; });
  const out: { token: Token; at: number; rtl: boolean }[] = [];
  for (let a = 0, b = 0; a < tokens.length; a = b) {
    while (b < tokens.length && dir[b] === dir[a]) b++;
    const own = dir[a] !== rtl && b - a > 1, part = tokens.slice(a, b).map((token, i) => ({ token, at: a + i, rtl: own ? !rtl : rtl }));
    out.push(...(own ? part.reverse() : part));
  }
  return out;
}

function paragraphs(tokens: Token[]): Token[][] {
  const out: Token[][] = [[]];
  for (const t of tokens) if (t.newline) out.push([]); else out[out.length - 1].push(t);
  return out;
}

/** The coloured parts of one word, placed from its right edge. */
const backwards = (t: Token): Run[] => { const end = t.runs[t.runs.length - 1].x + t.runs[t.runs.length - 1].width; return t.runs.map((r) => ({ ...r, x: end - r.x - r.width })); };

const SMALLEST_FIT = 0.55;

/** `tracking` is in pixels. Values within ±0.5 are read as a fraction of the font size (-0.02 = 2% tighter), as design tools write it. */
export const trackingPx = (style: TextStyle, size = style.size): number => (Math.abs(style.tracking) <= 0.5 ? style.tracking * size : style.tracking * (size / style.size));

export function layoutText(env: Env, o: LayoutInput): TextLayout {
  const { style } = o;
  // The faces are part of the key because a font can finish loading between two preview frames.
  const faces = [resolveFace(env, style.family, style.weight, style.italic), ...(o.spans ?? []).map((s) => resolveFace(env, s.family ?? style.family, s.weight ?? style.weight, s.italic ?? style.italic))];
  const key = `layout|${JSON.stringify([o.text, style.size, style.lineHeight, style.tracking, style.align, style.uppercase, style.box?.mode === 'word' ? style.box.padX : 0, o.maxWidth, o.maxLines, o.slotWeight, o.wordGap, o.spans, faces])}`;
  const { layout, problem } = env.cache.value(key, () => compute(env, o, faces[0]));
  if (problem) warn(env, problem);
  return layout;
}

function compute(env: Env, o: LayoutInput, face: Face): { layout: TextLayout; problem: string | null } {
  const { style, maxWidth } = o;
  const centred = style.align === 'center', rtl = isRtl(o.text);
  let k = 1, lines: Token[][] = [], widest = 0, problem: string | null = null;
  for (;;) {
    const tokens = tokenise(env, o, style.size * k, trackingPx(style, style.size * k), rtl);
    widest = Math.max(0, ...tokens.map((t) => t.width));
    lines = paragraphs(tokens).flatMap((p) => breakLines(p, maxWidth, centred));
    const tooWide = widest > maxWidth + 0.5, tooTall = o.maxLines !== undefined && lines.length > o.maxLines;
    if (!tooWide && !tooTall) break;
    if (k <= SMALLEST_FIT) {
      const what = o.text.length > 40 ? `${o.text.slice(0, 38).trimEnd()}…` : o.text;
      problem = tooTall ? `“${what}” does not fit in ${o.maxLines} line${o.maxLines === 1 ? '' : 's'} even at a smaller size. Shorten it or allow more lines.` : `“${what}” has a word wider than its text box. Shorten it or widen the box.`;
      break;
    }
    k = Math.max(SMALLEST_FIT, tooWide ? Math.min(k * 0.97, (k * maxWidth) / widest) : k * 0.96);
  }
  const size = style.size * k, lh = size * style.lineHeight, cap = capHeight(env, face) * size;
  let index = 0;
  const laid = lines.map((tokens, i): LaidLine => {
    const width = tokens.reduce((s, t, j) => s + t.width + (j < tokens.length - 1 ? t.space : 0), 0);
    const x = style.align === 'left' ? 0 : style.align === 'right' ? maxWidth - width : (maxWidth - width) / 2;
    const cy = (i + 0.5) * lh;
    let cur = rtl ? x + width : x;
    const words: LaidWord[] = [], first = index;
    inOrder(tokens, rtl).forEach(({ token: t, at, rtl: back }, j) => {
      if (rtl) cur -= t.width;
      words[at] = { runs: back ? backwards(t) : t.runs, x: cur, width: t.width, index: first + at, rtl: back };
      cur += rtl ? -tokens[j].space : t.width + tokens[j].space;
    });
    index += tokens.length;
    return { words, x, width, cy, baseline: cy + cap / 2 };
  });
  return { layout: { w: maxWidth, h: laid.length * lh, lines: laid, size, lineHeight: lh, cap, rtl, tracking: trackingPx(style, size) }, problem };
}
