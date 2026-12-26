/** Matches known text to recognised words, so the screen shows the script while the times come from the sound. */
import { spokenWords } from '../speak/spoken.ts';
import { plain } from './words.ts';

export interface Timed { t0: number; t1: number; text: string }

/** 1 for the same word, 0 for unrelated ones. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const n = a.length, m = b.length;
  if (!n || !m || Math.min(n, m) / Math.max(n, m) < 0.4) return 0;
  let row = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const next = [i];
    for (let j = 1; j <= m; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  const s = 1 - row[m] / Math.max(n, m);
  return s >= 0.5 ? s : 0;
}

/** For each word of `a`, the index of its partner in `b`, or -1. Order is preserved. */
export function matchWords(a: string[], b: string[]): Int32Array {
  const out = new Int32Array(a.length).fill(-1);
  between(a, b, 0, a.length, 0, b.length, out);
  return out;
}
const CELLS = 2_000_000;
function between(a: string[], b: string[], a0: number, a1: number, b0: number, b1: number, out: Int32Array): void {
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out[a0++] = b0++;
  const tail: [number, number][] = [];
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1]);
  tail.forEach(([i, j]) => { out[i] = j; });
  if (a0 >= a1 || b0 >= b1) return;
  if ((a1 - a0) * (b1 - b0) > CELLS) {
    // Long texts are first pinned together where a four-word phrase occurs exactly once on both sides.
    const pins = uniquePhrases(a, b, a0, a1, b0, b1);
    if (pins.length) {
      let i = a0, j = b0;
      for (const [x, y] of pins) { if (x < i || y < j) continue; between(a, b, i, x, j, y, out); out[x] = y; i = x + 1; j = y + 1; }
      between(a, b, i, a1, j, b1, out);
      return;
    }
    // Nothing in common that is worth pinning: leave the stretch to be timed from its neighbours.
    return;
  }
  const n = a1 - a0, m = b1 - b0, w = m + 1, SKIP = -0.35;
  const score = new Float32Array((n + 1) * w), step = new Uint8Array((n + 1) * w);
  for (let i = 1; i <= n; i++) { score[i * w] = i * SKIP; step[i * w] = 1; }
  for (let j = 1; j <= m; j++) { score[j] = j * SKIP; step[j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = similarity(a[a0 + i - 1], b[b0 + j - 1]);
    const both = score[(i - 1) * w + j - 1] + (s ? s * 2 - 0.6 : -1), up = score[(i - 1) * w + j] + SKIP, left = score[i * w + j - 1] + SKIP;
    const best = Math.max(both, up, left);
    score[i * w + j] = best; step[i * w + j] = best === both ? 0 : best === up ? 1 : 2;
  }
  for (let i = n, j = m; i > 0 || j > 0;) {
    const s = step[i * w + j];
    if (s === 0) { i--; j--; if (similarity(a[a0 + i], b[b0 + j])) out[a0 + i] = b0 + j; } else if (s === 1) i--; else j--;
  }
}
function uniquePhrases(a: string[], b: string[], a0: number, a1: number, b0: number, b1: number): [number, number][] {
  const index = (x: string[], from: number, to: number) => {
    const m = new Map<string, number>();
    for (let i = from; i + 4 <= to; i++) { const k = x.slice(i, i + 4).join(' '); m.set(k, m.has(k) ? -1 : i); }
    return m;
  };
  const ia = index(a, a0, a1), ib = index(b, b0, b1), pairs: [number, number][] = [];
  for (const [k, i] of ia) { const j = ib.get(k) ?? -1; if (i >= 0 && j >= 0) pairs.push([i, j]); }
  pairs.sort((x, y) => x[0] - y[0]);
  // Longest run that also ascends in b.
  const tails: number[] = [], back = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, j], p) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][1] < j) lo = mid + 1; else hi = mid; }
    if (lo) back[p] = tails[lo - 1];
    tails[lo] = p;
  });
  const out: [number, number][] = [];
  for (let p = tails.at(-1) ?? -1; p >= 0; p = back[p]) out.push(pairs[p]);
  return out.reverse();
}

export interface AlignedText {
  words: Timed[];
  /** Script words the recogniser did not hear as written. Their times are estimated from their neighbours. */
  unheard: number[];
  /** 0..1: how many of the longer words were really heard. Short ones such as “the” turn up in any recording. */
  agreement: number;
}

/** Times every whitespace-separated word of `text` using what was heard between `from` and `to`. */
export function alignText(text: string, heard: Timed[], from: number, to: number): AlignedText {
  const script = spokenWords(text);
  // Both sides are compared as spoken, so “$12” matches “twelve dollars” either way round.
  const said = script.flatMap((w, i) => parts(w.said).map((p) => ({ i, p })));
  const sound = heard.flatMap((w) => { const ps = spokenWords(w.text).flatMap((x) => parts(x.said)), d = (w.t1 - w.t0) / Math.max(1, ps.length); return ps.map((p, k) => ({ p, t0: w.t0 + k * d, t1: w.t0 + (k + 1) * d })); });
  const match = matchWords(said.map((s) => s.p), sound.map((s) => s.p));
  const times: ({ t0: number; t1: number } | null)[] = script.map(() => null), missed = new Set<number>();
  said.forEach(({ i }, k) => {
    if (match[k] < 0) { missed.add(i); return; }
    const { t0, t1 } = sound[match[k]], t = times[i];
    times[i] = t ? { t0: Math.min(t.t0, t0), t1: Math.max(t.t1, t1) } : { t0, t1 };
  });
  const telling = said.map((_, k) => k).filter((k) => said[k].p.length >= 4);
  const agreement = telling.filter((k) => match[k] >= 0 && similarity(said[k].p, sound[match[k]].p) >= 0.8).length / Math.max(1, telling.length);
  return { agreement, words: fill(script.map((w) => w.text), times, from, to), unheard: script.map((_, i) => i).filter((i) => missed.has(i) && !times[i]) };
}
/** Spelled-out letters are joined, so “p m”, “p.m.” and “PM” compare equal. */
const parts = (said: string): string[] => said.replace(/(?<![\p{L}\p{N}])(\p{L})[.\s]+(?=\p{L}(?![\p{L}\p{N}'’]))/gu, '$1').split(/[\s-]+/).map(plain).filter(Boolean);

/** Gives untimed words the space between their timed neighbours, divided by length. */
export function fill(texts: string[], times: ({ t0: number; t1: number } | null)[], from: number, to: number): Timed[] {
  const out: Timed[] = texts.map((text, i) => ({ text, t0: times[i]?.t0 ?? NaN, t1: times[i]?.t1 ?? NaN }));
  for (let i = 0; i < out.length; i++) {
    if (!Number.isNaN(out[i].t0)) continue;
    const start = i;
    while (i < out.length && Number.isNaN(out[i].t0)) i++;
    const need = 0.08 * (i - start);
    let a = out[start - 1]?.t1 ?? from, b = out[i]?.t0 ?? to;
    // No room between the neighbours means their edges are too generous.
    if (b - a < need) {
      const p = out[start - 1], n = out[i], short = need - (b - a);
      if (p) { const give = Math.min(short / (n ? 2 : 1), (p.t1 - p.t0) / 2); p.t1 -= give; a = p.t1; }
      if (n) { const give = Math.min(Math.max(0, need - (b - a)), (n.t1 - n.t0) / 2); n.t0 += give; b = n.t0; }
    }
    const size = (k: number) => texts[k].length + 1, sum = texts.slice(start, i).reduce((s, x) => s + x.length + 1, 0);
    for (let k = start, t = a; k < i; k++) { const d = ((Math.max(b, a) - a) * size(k)) / sum; out[k].t0 = t; out[k].t1 = t + d; t += d; }
    i--;
  }
  out.forEach((w, i) => { const n = out[i + 1]; if (n && w.t1 > n.t0) w.t1 = Math.max(w.t0, n.t0); });
  return out;
}
