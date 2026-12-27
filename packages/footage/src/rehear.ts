/**
 * Listens a second time to the few places where the first transcript makes no sense: a word that does not exist, a word the
 * recogniser was unsure of, and pauses that were written without any punctuation. The same short passage is heard again with
 * other limits and other recognisers. A word is only changed when what was heard points to one real word; otherwise it is
 * marked as open, and cuts show that openly until somebody types the right word.
 */
import type { Transcript, Word } from '@cut/core';
import { flagWords, modelStatus, toSentences } from '@cut/speech';
import { piece, type Pieces } from '@cut/speech/listen/pieces.ts';
import { recogniseSpan } from '@cut/speech/listen/transcribe.ts';
import { Wav, type Span } from './listen.ts';
import { norm, stems } from './lines.ts';
import { isWord, letters, likeliest } from './words.ts';

/** A word that needs a person. `wrote` is what CUT put there, null when nothing fits. */
export interface Doubt { t0: number; t1: number; heard: string; wrote: string | null; name: boolean }
export type Listen = (from: number, to: number, model: string) => Promise<Word[]>;

const ENDS = /[.!?…]["”’)]*$/, STOPS = /[,;:.!?…]["”’)]*$/, SHORT_ANSWER = /^(?:no|yes|yeah|yep|nope|sorry|wait|oh|ah|wow|okay|ok|well|hey|right|really|true|exactly|sure|thanks)$/;
const CLAUSE = /^(?:i|i'm|you|he|she|it|it's|we|they|that|that's|this|there|there's|nobody|somebody|everybody|everyone|people|what|who|why|how|when|then|and|but|so|because|no|yes|not)$/;
const LEANS = /^(?:so|and|but|then|now|well|because|if|when|while|after|before|until|as|since|for|in|on|at|by|with|from|to)$/;
/** Part of the recording's length a second listen may take, and the least and most seconds for it. */
const SHARE = 0.08, LEAST = 90, LONGEST = 420, ROUND = 24;
export const hearingBudget = (seconds: number): number => Math.min(LONGEST, Math.max(LEAST, seconds * SHARE));

/** Words between `a` and `b` that one person says without a long break: enough to hear again on its own. */
interface Passage { a: number; b: number }
function passagesOf(w: Word[]): Passage[] {
  const out: Passage[] = [];
  let a = 0;
  for (let i = 1; i <= w.length; i++) if (i === w.length || w[i].speaker !== w[i - 1].speaker || w[i].t0 - w[i - 1].t1 > 0.5 || w[i].t1 - w[a].t0 > 12) { out.push({ a, b: i }); a = i; }
  return out;
}
const gapAfter = (w: Word[], i: number): number => (w[i + 1] ? w[i + 1].t0 - w[i].t1 : 9);
const touched = (w: Word): boolean => !!w.flags?.includes('edited');
/** Which words of a passage are odd enough to spend another listen on. */
function odd(w: Word[], { a, b }: Passage, english: boolean): { words: number[]; pauses: number[] } {
  const words: number[] = [], pauses: number[] = [];
  let from = a;
  for (let i = a; i < b; i++) {
    const x = w[i], k = letters(x.text);
    if (touched(x) || x.flags?.includes('filler')) continue;
    if (/\p{L}{3,}/u.test(k) && ((english && !isWord(k)) || (x.conf ?? 1) < 0.6)) words.push(i);
    if (i < b - 1 && !STOPS.test(x.text) && ((SHORT_ANSWER.test(k) && gapAfter(w, i) >= 0.1) || (i - from < 3 && gapAfter(w, i) >= 0.15) || x.flags?.includes('repeat'))) pauses.push(i);
    if (ENDS.test(x.text)) from = i + 1;
  }
  return { words, pauses };
}

/** Lines two hearings of one passage up by their words: for every word of `a`, the matching place in `b`, or -1. */
export function lineUp(a: string[], b: string[]): number[] {
  const n = a.length, m = b.length, d = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i && j ? 0 : i + j)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), d[i - 1][j] + 1, d[i][j - 1] + 1);
  const at = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0;) { if (d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { at[--i] = --j; } else if (d[i][j] === d[i - 1][j] + 1) i--; else j--; }
  return at;
}
const mark = (s: string): string => /([,;:.!?…])["”’)]*$/.exec(s)?.[1] ?? '';
const bare = (s: string): string => s.replace(/[,;:.!?…]+(?=["”’)]*$)/, '');
const upper = (s: string) => s.replace(/\p{L}/u, (c) => c.toUpperCase()), cased = (s: string, like: string) => (/^\p{Lu}/u.test(like) ? upper(s) : s);
const most = (list: string[]): string => { const n = new Map<string, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((p, q) => q[1] - p[1])[0]?.[0] ?? ''; };

export interface HearOptions {
  signal?: AbortSignal; listen?: Listen; rises?: (t0: number, t1: number) => Promise<boolean>;
  /** Longest all of this may take, seconds. Usually a small part of the recording's own length. */
  budgetSec?: number;
  /** How much a stretch is worth to the film, 0 to 1. What a story uses is heard first. */
  matters?: (t0: number, t1: number) => number;
  /** Stretches that had their second listen before. */
  heard?: Span[];
  pieces?: Pieces; onProgress?(done: number): void; now?(): number;
}
/** `heard` are the stretches that had their second listen, `left` is how many did not get one because time was up. */
export interface Again { transcript: Transcript; doubts: Doubt[]; heard: Span[]; left: number }
export async function hearAgain(t: Transcript, wav: string, o: HearOptions = {}): Promise<Again> {
  if (t.imported || !t.words.length) return { transcript: t, doubts: [], heard: [], left: 0 };
  const english = t.lang.startsWith('en'), w: Word[] = t.words.map((x) => ({ ...x })), doubts: Doubt[] = [], own = t.engine.split(' ')[0], clock = o.now ?? (() => performance.now() / 1000);
  const others = [own, ...['asr-parakeet-v2', 'asr-parakeet-v3', ...(english ? ['asr-parakeet-110m'] : [])].filter((m) => m !== own)].filter((m) => o.listen || modelStatus(m).state === 'ready').slice(0, 3);
  const listen = o.listen ?? ((a: number, b: number, m: string) => recogniseSpan(wav, a, b, m, o.signal)), rises = o.rises ?? ((a: number, b: number) => risingEnd(wav, a, b));
  const all = passagesOf(w), used = new Map<string, number>(), had = (a: number, b: number) => (o.heard ?? []).some(([x, y]) => Math.min(b, y) - Math.max(a, x) > (b - a) * 0.6);
  for (const x of w) used.set(letters(x.text), (used.get(letters(x.text)) ?? 0) + 1);

  // What helps most comes first: invented words, then words that were hard to hear, then pauses, and more so where a story is told.
  const todo = all.flatMap((p, i) => {
    const { words, pauses } = odd(w, p, english), first = w[p.a], last = w[p.b - 1];
    if (!words.length && !pauses.length || had(first.t0, last.t1)) return [];
    const from = Math.max(0, first.t0 - 0.14, p.a ? (w[p.a - 1].t1 + first.t0) / 2 : 0), to = p.b < w.length ? Math.min(last.t1 + 0.2, (last.t1 + w[p.b].t0) / 2) : last.t1 + 0.2, before = all[i - 1];
    const odds = words.reduce((n, k) => n + (english && !isWord(letters(w[k].text)) ? 3 : 2), 0) + Math.min(3, pauses.length) * 0.6;
    return [{ p, words, from, to, wide: before && from - w[before.a].t0 < 12 ? Math.max(0, w[before.a].t0 - 0.14) : null, worth: odds * (1 + 2 * (o.matters?.(first.t0, last.t1) ?? 0)), heard: [] as Word[][], context: [] as Word[] }];
  }).sort((x, y) => y.worth - x.worth || x.from - y.from);

  // A round of passages goes through one recogniser after the other. Loading one takes as long as a passage or two, so it is not
  // done for every passage; and with rounds, the passages at the top of the list have been heard by all when time is up.
  const budget = o.budgetSec ?? hearingBudget(w[w.length - 1].t1), began = clock(), spent = () => clock() - began;
  let reach = 0;
  for (let from = 0; from < todo.length && (!from || spent() < budget * 0.85); from += ROUND) {
    const round = todo.slice(from, from + ROUND);
    for (const [k, m] of others.entries()) for (const [i, x] of round.entries()) {
      o.signal?.throwIfAborted();
      const hear = (a: number, b: number) => piece(o.pieces, `again:${m}:${a.toFixed(3)}:${b.toFixed(3)}`, () => listen(a, b, m).catch((e) => { if (o.signal?.aborted) throw e; return []; }));
      if (i && spent() > budget * (k ? 1 : 0.85)) { if (!k) round.splice(i); break; }
      x.heard.push(await hear(x.from, x.to));
      // The first one also hears it once more together with what was said before.
      if (!k && x.wide !== null) x.context = (await hear(x.wide, x.to)).filter((y) => y.t1 > x.from);
      o.onProgress?.(Math.min(1, Math.max(spent() / budget, (from + (round.length * (k + (i + 1) / round.length)) / others.length) / todo.length)));
    }
    reach = from + round.length;
    if (round.length < Math.min(ROUND, todo.length - from)) break;
  }
  const left = todo.splice(reach);
  // Nobody will look at these again, so words that do not exist are at least marked.
  for (const { words } of left) for (const i of words) w[i].flags = [...new Set([...(w[i].flags ?? []), 'uncertain' as const])];

  for (const { p, words, heard, context } of todo.sort((x, y) => x.p.a - y.p.a)) {
    const mine = w.slice(p.a, p.b);
    const keys = mine.map((x) => letters(x.text)), views = [...heard, context].filter((h) => h.length).map((h) => ({ h, at: lineUp(keys, h.map((x) => letters(x.text))) }));
    if (!views.length) continue;

    // Heard the same by the others, a word is no longer in doubt.
    mine.forEach((x, k) => { const same = views.flatMap(({ h, at }) => (at[k] >= 0 && letters(h[at[k]].text) === keys[k] ? [h[at[k]].conf ?? 0] : [])); if (same.length >= 2 && Math.max(...same) > 0.8 && (!english || isWord(keys[k]))) { x.conf = Math.max(x.conf ?? 0, ...same); x.flags = x.flags?.filter((f) => f !== 'uncertain'); } });
    for (const i of words) {
      const k = i - p.a, x = w[i], said = views.flatMap(({ h, at }) => (at[k] >= 0 ? [h[at[k]]] : [])), agree = said.filter((y) => letters(y.text) === keys[k]).length, exists = !english || isWord(keys[k]);
      const real = most(said.filter((y) => letters(y.text) !== keys[k] && isWord(y.text) && (y.conf ?? 1) >= 0.6 && /\p{L}{3,}/u.test(y.text)).map((y) => letters(y.text)));
      const name = /^\p{Lu}/u.test(x.text) && k > 0 && !ENDS.test(mine[k - 1].text) || said.some((y, n) => n < 1 && /^\p{Lu}/u.test(y.text) && k > 0 && !ENDS.test(mine[k - 1].text));
      // A real word that every other listen contradicts in the same way, or an invented one that others hear as a real one.
      const votes = said.filter((y) => letters(y.text) === real).length, better = real && (exists ? votes >= 2 && !agree : !name && votes > 0) ? real : !exists && !name ? likeliest([keys[k], ...said.map((y) => letters(y.text)).filter((y) => y !== keys[k] && !isWord(y))], (word) => used.has(word)) : null;
      if (better) { doubts.push({ t0: x.t0, t1: x.t1, heard: bare(x.text), wrote: cased(better, x.text), name: false }); x.original ??= x.text; x.text = cased(better, x.text) + mark(x.text); x.flags = [...new Set([...(x.flags ?? []), 'uncertain' as const])]; } else if (!exists && !(name && agree === said.length && (x.conf ?? 1) > 0.85)) { doubts.push({ t0: x.t0, t1: x.t1, heard: bare(x.text), wrote: null, name }); x.flags = [...new Set([...(x.flags ?? []), 'uncertain' as const])]; }
    }

    for (let k = 0; k < mine.length - 1; k++) {
      const x = w[p.a + k], next = w[p.a + k + 1], gap = next.t0 - x.t1, had = mark(x.text);
      if (touched(x)) continue;
      // Only listens that heard the same two words here can say how they are joined.
      const seen = views.flatMap(({ h, at }) => (at[k] >= 0 && at[k + 1] === at[k] + 1 && letters(h[at[k]].text) === letters(x.text) ? [mark(h[at[k]].text)] : [])), voted = seen.filter(Boolean).length * 2 >= seen.length ? most(seen.filter(Boolean)) : '';
      // Without a pause to go by, a mark has to be heard by everybody.
      if (gap < 0.1 && (seen.length < 2 || seen.filter((s) => s && s === voted).length < seen.length * (SHORT_ANSWER.test(letters(x.text)) ? 0.5 : 1))) continue;
      const full = voted === '.' || voted === '?' || voted === '!';
      let put = had;
      if (!had && voted) put = voted; else if (had === ',' && full && gap >= 0.15 && seen.filter((s) => s === voted).length * 2 > seen.length) put = voted;
      if (!put && SHORT_ANSWER.test(letters(x.text)) && gap >= 0.12) put = ',';
      if (english && !/[.?!]/.test(put) && gap >= 0.15 && CLAUSE.test(letters(next.text)) && !SHORT_ANSWER.test(letters(next.text))) {
        // A few words with something to say, a pause, and a new clause: a sentence of its own. Said back to the other person, it is a question.
        let a = p.a + k; while (a > p.a && !ENDS.test(w[a - 1].text)) a--;
        const own = p.a + k - a < 3 && stems(w.slice(a, p.a + k + 1).map((y) => y.text).join(' ')).size > 0 && !LEANS.test(letters(w[a].text));
        if (own && echoes(w, a, p.a + k) && (await rises(w[a].t0, x.t1).catch(() => false))) put = '?'; else if (own && !put && a === p.a) put = '.';
      }
      if (put === had) continue;
      x.text = bare(x.text) + put;
      if (/[.?!]/.test(put) && isWord(next.text)) next.text = upper(next.text);
    }
  }
  w.forEach((x, i) => { if ((!i || ENDS.test(w[i - 1].text)) && !touched(x) && /^\p{Ll}/u.test(x.text) && isWord(x.text)) x.text = upper(x.text); });
  const flagged = keepBeats(flagWords(w.map(({ flags, ...x }) => { const kept = flags?.filter((f) => f === 'edited' || f === 'uncertain'); return kept?.length ? { ...x, flags: kept } : x; })));
  return { transcript: { ...t, words: flagged, sentences: toSentences(flagged) }, doubts, heard: [...(o.heard ?? []), ...todo.map((x): Span => [x.from, x.to])], left: left.length };
}
/** "One. One boat left": said twice on purpose, after a silence and with a stop between. A stumble has neither. */
export function keepBeats(w: Word[]): Word[] {
  return w.map((x, i) => {
    if (!x.flags?.includes('repeat') || !STOPS.test(x.text) || !i || x.t0 - w[i - 1].t1 < 0.5) return x;
    const { flags, ...rest } = x, kept = flags!.filter((f) => f !== 'repeat');
    return kept.length ? { ...rest, flags: kept } : rest;
  });
}
/** Whether these few words only give back what the other person just said. */
function echoes(w: Word[], a: number, b: number): boolean {
  if (!a || w[a - 1].speaker === w[a].speaker) return false;
  const own = stems(norm(w.slice(a, b + 1).map((x) => x.text).join(' '))), theirs = stems(norm(w.slice(Math.max(0, a - 14), a).filter((x) => x.speaker === w[a - 1].speaker).map((x) => x.text).join(' ')));
  return own.size > 0 && [...own].every((x) => theirs.has(x));
}

/** Whether the voice goes up at the end, as it does when somebody asks. */
export async function risingEnd(path: string, t0: number, t1: number): Promise<boolean> {
  const wav = await Wav.open(path);
  try {
    const { mono } = await wav.read(t0, t1 + 0.04), pitch = pitchOf(mono);
    if (pitch.length < 8) return false;
    const mid = [...pitch.slice(0, Math.ceil(pitch.length * 0.6))].sort((a, b) => a - b)[Math.floor(pitch.length * 0.3)], late = Math.max(...pitch.slice(Math.floor(pitch.length * 0.5)));
    return late > mid * 1.12;
  } finally { await wav.close(); }
}
/** Pitch in Hz every 10 ms where the sound is clearly voiced. */
export function pitchOf(mono: Float32Array): number[] {
  const x = new Float32Array(Math.floor(mono.length / 4)), R = 12000, W = 480, out: number[] = [];
  for (let i = 0; i < x.length; i++) x[i] = (mono[i * 4] + mono[i * 4 + 1] + mono[i * 4 + 2] + mono[i * 4 + 3]) / 4;
  let loud = 0;
  const power = (s: number, n: number) => { let e = 0; for (let i = 0; i < n; i++) e += x[s + i] ** 2; return e / n; };
  for (let s = 0; s + W < x.length; s += W) loud = Math.max(loud, power(s, W));
  for (let s = 0; s + W + 180 < x.length; s += 120) {
    const e0 = power(s, W);
    if (e0 < loud * 0.02) continue;
    let best = 0, lag = 0;
    for (let l = 30; l <= 180; l++) { let c = 0, e1 = 0; for (let i = 0; i < W; i++) { c += x[s + i] * x[s + i + l]; e1 += x[s + i + l] ** 2; } const r = c / Math.sqrt(e0 * W * e1 + 1e-12); if (r > best + 0.02) { best = r; lag = l; } }
    if (best > 0.72) out.push(R / lag);
  }
  return out;
}
