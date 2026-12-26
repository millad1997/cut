/** Turns recogniser tokens into words, and marks the words an editor may want to look at. Pure functions, no models. */
import type { Sentence, Word } from '@cut/core';
import type { AsrReply } from '../engine/protocol.ts';

type Flag = NonNullable<Word['flags']>[number];
const PUNCT = /^[\s\p{P}\p{S}]+$/u;
/** Below this the recogniser was guessing. Measured on clear speech, correct words score 0.8 and up. */
const UNSURE = 0.55;

/** A token with a leading space starts a word; punctuation joins the word before it. `offset` moves times to the start of the recording. */
export function tokensToWords(r: Pick<AsrReply, 'tokens' | 't' | 'd' | 'logProb'>, offset = 0): Word[] {
  const out: (Word & { lp: number[] })[] = [];
  let space = false;   // digits arrive after a separate, empty space token
  r.tokens.forEach((raw, i) => {
    const tok = (space ? ' ' : '') + raw.replace(/▁/g, ' '), text = tok.trim();
    space = !text;
    if (!text) return;
    const t0 = offset + r.t[i], t1 = t0 + Math.max(0.02, r.d[i] ?? 0.08), last = out.at(-1);
    const punct = PUNCT.test(text) && !/[$€£¥%&+#@]/.test(text);
    if (last && (punct || !/^\s/.test(tok))) {
      last.text += text;
      if (!punct) { last.t1 = t1; last.lp.push(r.logProb[i] ?? 0); }
    } else if (!punct) out.push({ t0, t1, text, lp: [r.logProb[i] ?? 0] });
  });
  return settle(out.map(({ lp, ...w }) => ({ ...w, conf: round3(Math.exp(lp.reduce((a, b) => a + b, 0) / lp.length)) })));
}

/** Words never overlap and never have zero length. */
export function settle(words: Word[]): Word[] {
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (next && next.t0 < w.t0 + 0.02) next.t0 = w.t0 + 0.02;
    if (next && w.t1 > next.t0) w.t1 = next.t0;
    if (w.t1 < w.t0 + 0.02) w.t1 = w.t0 + 0.02;
  });
  return words;
}

/**
 * Recognisers time words in steps of 80 ms and drift by up to 0.3 s in noise, but a pause is audible. Wherever there is
 * one, the word before ends where it starts and the word after begins where it stops. `level` is dBFS per 10 ms from `offset`.
 */
export function snapToSound(words: Word[], level: number[], offset = 0): Word[] {
  if (!words.length) return words;
  const out = words.map((w) => ({ ...w }));
  for (const [from, to] of pauses(level)) {
    const a = offset + from / 100, b = offset + to / 100;
    // How many words come before this pause? One that sits inside it was timed early or late: it belongs to the nearer end.
    let i = 0;
    if (to === level.length) i = out.length;
    else if (from > 0) while (i < out.length && isBefore(out[i], a, b)) i++;
    const prev = out[i - 1], next = out[i];
    if (prev) {
      if (prev.t0 > a - 0.06 && i > 1) share(out[i - 2], prev, out[i - 2].t0, a);
      else prev.t0 = Math.min(prev.t0, a - 0.06);
      prev.t1 = a;
    }
    if (next) {
      if (next.t1 < b + 0.06 && out[i + 1]) share(next, out[i + 1], b, out[i + 1].t1);
      else next.t1 = Math.max(next.t1, b + 0.06);
      next.t0 = b;
    }
  }
  return settle(out);
}
function isBefore(w: Word, a: number, b: number): boolean {
  const mid = (w.t0 + w.t1) / 2;
  return mid <= a || (mid < b && Math.abs(w.t0 - a) < Math.abs(w.t1 - b));
}
/** Divides a stretch between two words by their length in letters. */
function share(x: Word, y: Word, from: number, to: number): void {
  const at = from + ((to - from) * x.text.length) / (x.text.length + y.text.length);
  x.t0 = from; x.t1 = at; y.t0 = at; y.t1 = to;
}

/** Quiet stretches of 90 ms or more, as frame ranges. Shorter ones occur inside words, before sounds such as t and k. */
function pauses(level: number[]): [number, number][] {
  const out: [number, number][] = [];
  let edge = -Infinity;
  for (let k = 0, from = -1; k <= level.length; k++) {
    if (k % 50 === 0 && k < level.length) {
      const near = level.slice(Math.max(0, k - 150), k + 200).sort((a, b) => a - b);
      const floor = near[Math.floor(near.length * 0.1)], loud = near[Math.floor(near.length * 0.9)];
      // In steady noise or music there is nothing to hear a pause against.
      edge = loud - floor < 12 ? -Infinity : floor + Math.max(6, (loud - floor) * 0.3);
    }
    if (k < level.length && level[k] <= edge) { if (from < 0) from = k; } else { if (from >= 0 && k - from >= 9) out.push([from, k]); from = -1; }
  }
  return out;
}

// ───────────── flags ─────────────

export const plain = (s: string): string => s.toLowerCase().replace(/[’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const HESITATION = new Set(['um', 'umm', 'ummm', 'uh', 'uhh', 'uhm', 'er', 'err', 'erm', 'ehm', 'hmm', 'hm', 'mm', 'äh', 'ähm', 'euh', 'eh']);
/** Doubled on purpose often enough that only a stumble between them counts. */
const DOUBLED = new Set(['very', 'really', 'so', 'no', 'yes', 'yeah', 'bye', 'ha', 'go', 'well', 'okay', 'ok', 'now', 'there', 'that', 'had', 'knock', 'many', 'much', 'way', 'far', 'long', 'big', 'never', 'again', 'wait', 'oh', 'hey', 'please', 'come', 'more']);
const SUBJECT = new Set(['i', 'we', 'you', 'he', 'she', 'they', 'it', "it's", "that's", "there's", "i'm", "we're", "they're", 'this', 'that', 'there']);
const DANGLING = new Set(['to', 'the', 'a', 'an', 'was', 'is', 'were', 'are', 'am', 'of', 'my', 'your', 'our', 'his', 'her', 'their', 'just', 'really', 'have', 'had', 'has', 'can', 'could', 'would', 'should', 'will', 'went', 'think', 'thought', 'want', 'wanted', 'with', 'for', 'not', "didn't", "don't", 'like', 'got', 'did', 'do']);
const NOT_BEFORE_YOU_KNOW = new Set(['do', 'did', 'does', "don't", "didn't", 'if', 'that', 'what', 'let', 'as', 'how', 'when', 'would', 'should', 'may', 'might', 'but', 'think', 'than', 'who', 'all', 'everything']);
const ENDS = /[.!?…]["'”’)\]]*$/, STOPS = /[,;:.!?…]["'”’)\]]*$/, BREAKS = /[-–—]$|\.\.\.$|…$/;

/** Adds flags. Marks are conservative: a word that might carry meaning is left alone. */
export function flagWords(words: Word[]): Word[] {
  const k = words.map((w) => plain(w.text)), flags = words.map((w) => new Set<Flag>(w.flags ?? []));
  const gap = (i: number) => (i > 0 && i < words.length ? words[i].t0 - words[i - 1].t1 : 1);
  const parted = (i: number) => i <= 0 || i >= words.length || STOPS.test(words[i - 1].text) || gap(i) >= 0.2 || HESITATION.has(k[i]) || HESITATION.has(k[i - 1]);
  const sameVoice = (a: number, b: number) => words[a].speaker === words[b].speaker;

  words.forEach((w, i) => {
    if (w.conf !== undefined && w.conf < UNSURE) flags[i].add('uncertain');
    if (HESITATION.has(k[i]) && !(k[i] === 'err' && k[i - 1] === 'to')) flags[i].add('filler');
    // “We, like, tried” is filler; “I like this”, “it was like” and “looks like” are not.
    if (k[i] === 'like' && i > 0 && parted(i) && parted(i + 1) && !ENDS.test(words[i - 1].text) && !/^(is|was|be|are|were|feels?|felt|looks?|looked|sounds?|sounded|seems?|seemed|it's|that's)$/.test(k[i - 1])) flags[i].add('filler');
    if (k[i] === 'you' && k[i + 1] === 'know' && !NOT_BEFORE_YOU_KNOW.has(k[i - 1]) && parted(i) && parted(i + 2) && i + 2 < words.length && !/\?/.test(words[i + 1].text)) { flags[i].add('filler'); flags[i + 1].add('filler'); }
  });

  // Hesitations sit between the halves of a stumble (“I, um, I think”), so compare without them.
  const said = words.map((_, i) => i).filter((i) => !flags[i].has('filler'));
  for (let a = 0; a < said.length; a++) {
    for (let n = Math.min(6, Math.floor((said.length - a) / 2)); n >= 1; n--) {
      const first = said.slice(a, a + n), second = said.slice(a + n, a + 2 * n);
      if (!first.every((x, j) => k[x] && k[x] === k[second[j]]) || !sameVoice(first[0], second[n - 1])) continue;
      const between = words[second[0]].t0 - words[first[n - 1]].t1;
      if (first.some((x) => ENDS.test(words[x].text)) || between > 1.5) continue;
      if (n === 1 && (/^\d/.test(k[first[0]]) || (DOUBLED.has(k[first[0]]) && between < 0.25 && !BREAKS.test(words[first[0]].text)))) continue;
      first.forEach((x) => flags[x].add('repeat'));
      a += n - 1;
      break;
    }
  }
  // “I went to, I drove to the store”: a clause left hanging, then begun again with the same subject.
  for (let a = 0; a < said.length; a++) {
    if (!SUBJECT.has(k[said[a]]) || flags[said[a]].has('repeat')) continue;
    for (let n = 2; n <= 6 && a + n < said.length; n++) {
      const last = said[a + n - 1], next = said[a + n];
      if (ENDS.test(words[last].text) && !BREAKS.test(words[last].text)) break;
      if (k[next] !== k[said[a]]) continue;
      if (sameVoice(last, next) && DANGLING.has(k[last]) && (BREAKS.test(words[last].text) || gap(next) >= 0.08 || next - last > 1)) for (let x = a; x < a + n; x++) flags[said[x]].add('false-start');
      break;
    }
  }
  return words.map((w, i) => {
    const { flags: _, ...rest } = w;
    return flags[i].size ? { ...rest, flags: [...flags[i]] } : rest;
  });
}

// ───────────── sentences ─────────────

const ABBREVIATION = /^(mr|mrs|ms|dr|prof|st|vs|etc|e\.g|i\.e|no|approx|inc|ltd|jr|sr)\.$/i;
/** Splits at full stops, long pauses and speaker changes. */
export function toSentences(words: Word[]): Sentence[] {
  const out: Sentence[] = [];
  let w0 = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    const ended = ENDS.test(w.text) && !ABBREVIATION.test(w.text);
    if (next && !ended && next.t0 - w.t1 < 2 && next.speaker === w.speaker) return;
    const own = words.slice(w0, i + 1);
    out.push({ id: `sen_${out.length + 1}`, w0, w1: i + 1, t0: own[0].t0, t1: w.t1, text: own.map((x) => x.text).join(' '), ...(w.speaker ? { speaker: w.speaker } : {}) });
    w0 = i + 1;
  });
  return out;
}

export const round3 = (x: number): number => Math.round(x * 1000) / 1000;
