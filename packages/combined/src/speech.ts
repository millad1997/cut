/**
 * Reads what was said the way it may be used next to a product: names spelled as the site spells them, a number the speaker
 * took back replaced by the one they settled on, and every count with the thing it counts. Rules over wording, English only.
 */
import type { Transcript, Word } from '@cut/core';
import { quantities, stem } from '@cut/director';
import { spoken, type Line } from '@cut/footage/lines.ts';

/** A number in a sentence and what it counts. `kind` is null when the sentence does not say. */
export interface Count { value: number; kind: string | null; noun: string; /** Index into the words of the line. */ at: number }
export interface Correction { /** Words of the line that were taken back: [from, to). */ from: number; to: number; wrong: Count; right: Count }
/** One sentence, ready to be cut. `words` are the transcript's own objects, so times can be looked up later. */
export interface Speech {
  line: Line; words: Word[]; tokens: string[]; text: string;
  counts: Count[]; correction: Correction | null;
  /** past: tells what happened. now: talks about what is in front of us. */
  tense: 'past' | 'now' | 'none';
  /** "Watch", "here", "when I": the speaker is pointing at something. */
  points: boolean;
  /** "It took three weeks", "They all said no": the sentence names nothing that says what it is about, so it needs the one before it. */
  leans: boolean;
}
export interface Spelling { t: number; heard: string; site: string }

export const bare = (w: string): string => w.toLowerCase().replace(/[‘’]/g, "'").replace(/[^\p{L}\p{N}'$%.-]/gu, '').replace(/^[.'-]+|[.'-]+$/g, '');
const NUMBERS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
export function numberOf(w: string): number | null {
  const x = bare(w).replace(/,/g, '');
  if (/^\d+(?:\.\d+)?$/.test(x)) return Number(x);
  const i = NUMBERS.indexOf(x);
  return i >= 0 ? i : x === 'single' ? 1 : null;
}
const kinds = new Map<string, string>();
/** Words for the same kind of thing count as one: a friend is a person, a weekend is a date. */
export function kindOf(noun: string): string { const k = noun.toLowerCase(); let v = kinds.get(k); if (v === undefined) kinds.set(k, (v = quantities(`2 ${k}`)[0]?.nouns[0] ?? stem(k))); return v; }

const SKIP = /^(?:of|the|a|an|more|other|different|whole|full|possible|common|free|available|single|only|just|last|first|next|good|big|new)$/;
const STOP = /^(?:and|or|but|that|which|who|to|in|on|at|for|with|is|are|was|were|when|so|if|then|here|there|left|by|from|can|will|has|have|had|do|does|did|it|this|no|not|sorry|wait)$/;
/** Every count in a sentence. "All six of us" counts people; "the one planning it" counts nothing. */
export function countsIn(tokens: string[]): Count[] {
  const out: Count[] = [];
  tokens.forEach((w, at) => {
    const value = numberOf(w), before = bare(tokens[at - 1] ?? '');
    if (value === null || (value === 1 && /^(?:no|any|every|some|each|which|this|that|the|another)$/.test(before))) return;
    let noun = '';
    for (let j = at + 1; j < Math.min(tokens.length, at + 4) && !/[.,!?;:]$/.test(tokens[j - 1] ?? ''); j++) {
      const t = bare(tokens[j]);
      if (/^(?:us|you|them)$/.test(t) && bare(tokens[j - 1]) === 'of') { noun = 'people'; break; }
      if (SKIP.test(t)) continue;
      if (STOP.test(t) || numberOf(t) !== null) break;
      noun = t; break;
    }
    out.push({ value, kind: noun ? kindOf(noun) : null, noun, at });
  });
  return out;
}

const TAKES_BACK = /^(?:no|sorry|wait|actually|rather|correction|oops|mean)$/;
/** "Ten weekends here. No, sorry, eight": the number that was taken back, up to the one that replaced it. */
export function correctionIn(tokens: string[], counts: Count[]): Correction | null {
  for (let i = 0; i + 1 < counts.length; i++) {
    const wrong = counts[i], right = counts[i + 1], between = tokens.slice(wrong.at + 1, right.at).map(bare);
    if (wrong.value === right.value || between.length > 8 || !between.slice(-4).some((w) => TAKES_BACK.test(w))) continue;
    return { from: wrong.at, to: right.at, wrong, right: { ...right, kind: right.kind ?? wrong.kind, noun: right.noun || wrong.noun } };
  }
  return null;
}

const PAST = /\b(?:last (?:year|week|month|night|summer|winter|spring|autumn|fall|time)|yesterday|(?:years?|months?|weeks?|days?) ago|used to|back (?:then|when)|that (?:night|day|week|year|time))\b/;
const DID = /\b(?:was|were|had|went|came|took|made|got|did|said|sent|bought|spent|gave|found|thought|kept|\p{L}{2,}ed)\b/u;
const NOW = /\b(?:now|here|just|watch|look|see|this|these|when (?:i|you)|if (?:i|you)|there (?:is|are)|there's|you (?:can|just)|left|is|are|it's)\b/;
const POINTS = /\b(?:watch|look|see (?:this|that|how|what)|here|like this|right there|when i|if i|let me|let's|now (?:you|i|it|we|add|change|tap|type|press|pick|move|set|try)|you (?:just|can|simply)|check (?:this|it))\b/;

const NAMELESS = /^(?:it|it's|it'll|it'd|that|that's|this|they|they're|they've|them|he|he's|she|she's|him|her|those|these)$/;
/** Words that can follow "that" or "this" only when it stands alone: "that was the week", but "that week" names its thing. */
const ALONE = /^(?:is|was|were|are|has|had|took|takes|went|goes|made|makes|did|does|didn't|doesn't|will|would|could|can|should|means|meant|happened|worked|works|turned|cost|costs|gave|kept|almost|never|still|all|just|only|really)$/;
const FILLER = /^(?:so|now|and|but|then|okay|ok|well|right|anyway|also|because|yeah|oh|we|i|you|us|me|did|do|just|really|even|all|have|had|got|get|was|were|is|be|been|went|took|made|said|booked|did|like|love|loved|hated|tried|gave|sent)$/;
/** Whether a pronoun comes before anything it could stand for. "It turns out" and "it is hard to" stand for nothing. */
export function leansOn(tokens: string[]): boolean {
  const w = tokens.map(bare).filter(Boolean);
  if (/^(?:(?:so|and|but|well|then|now) )?(?:it turns out|it(?:'s| is| was) (?:hard|easy|easier|harder|possible|impossible|time|only when|about))\b/.test(w.join(' '))) return false;
  for (let i = 0; i < w.length; i++) {
    if (NAMELESS.test(w[i])) return !/^(?:that|this|those|these|her)$/.test(w[i]) || !w[i + 1] || ALONE.test(w[i + 1]);
    if (!FILLER.test(w[i])) return false;
  }
  return false;
}

export function readSpeech(line: Line, all: Word[]): Speech {
  const words = all.slice(line.w0, line.w1), tokens = words.map((w) => w.text), s = tokens.join(' ').toLowerCase().replace(/[‘’]/g, "'"), counts = countsIn(tokens), past = PAST.test(s) || (DID.test(s) && !NOW.test(s));
  const correction = correctionIn(tokens, counts);
  return { line, words, tokens, text: words.some((w) => w.original !== undefined) ? spoken(words) : line.text, counts: correction ? counts.map((c) => (c.at === correction.right.at ? correction.right : c)).filter((c) => c.at !== correction.wrong.at) : counts, correction, tense: past ? 'past' : NOW.test(s) ? 'now' : 'none', points: POINTS.test(s), leans: leansOn(tokens) };
}
/**
 * The sentence with the mistake left out: "There are eight weekends." `why` says when that cannot be done: the words around the
 * mistake are too close together to cut, or the thing that was counted would go with it and leave "There are eight."
 */
export function corrected(s: Speech): { speech: Speech; why?: undefined } | { speech: null; why: 'close' | 'bare' } {
  const c = s.correction;
  if (!c) return { speech: s };
  const { words } = s, before = words[c.from - 1], gap = (a?: Word, b?: Word) => (a && b ? b.t0 - a.t1 : 1);
  if (gap(before, words[c.from]) < 0.06 || gap(words[c.to - 1], words[c.to]) < 0.06) return { speech: null, why: 'close' };
  const kept = [...words.slice(0, c.from), ...words.slice(c.to)], tokens = kept.map((w) => w.text), text = tokens.join(' ');
  if (c.right.noun && !tokens.some((w) => stem(bare(w)) === stem(c.right.noun))) return { speech: null, why: 'bare' };
  return { speech: { ...s, words: kept, tokens, text: text.charAt(0).toUpperCase() + text.slice(1), correction: null, counts: s.counts.map((x) => ({ ...x, at: kept.indexOf(words[x.at]) })).filter((x) => x.at >= 0) } };
}

/** "One. One weekend left for all six of us." is one thought: a number on its own goes with the sentence that repeats it. */
export function joinEchoes(lines: Line[], words: Word[]): Line[] {
  const out: Line[] = [];
  lines.forEach((l) => {
    const p = out.at(-1), alone = p && !p.off && p.w1 - p.w0 <= 2 && p.speaker === l.speaker ? numberOf(words[p.w1 - 1].text) : null;
    if (p && alone !== null && l.gap < 1.2 && numberOf(words[l.w0].text) === alone) out[out.length - 1] = { ...l, w0: p.w0, t0: p.t0, gap: p.gap, text: `${p.text} ${l.text}`, stems: new Set([...p.stems, ...l.stems]) }; else out.push({ ...l });
  });
  return out.map((l, index) => ({ ...l, index }));
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let diag = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const up = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)); diag = up; } }
  return d[b.length];
}
export interface Loudness { /** dB, a hundred a second. */ level: number[]; floor: number }
/** Seconds of quiet between two words. The recogniser gives a word's end late, so the sound itself is asked when there is one. */
function pauseBetween(a: Word, b: Word, sound?: Loudness | null): number {
  if (!sound?.level.length) return b.t0 - a.t1;
  let best = 0, run = 0;
  for (let i = Math.ceil((a.t0 + 0.08) * 100); i <= Math.ceil((b.t0 + 0.05) * 100); i++) { run = (sound.level[i] ?? 0) < sound.floor + 22 ? run + 1 : 0; best = Math.max(best, run); }
  return Math.max(best / 100, b.t0 - a.t1);
}
/**
 * A copy of the transcript for cutting. The site knows how its own names are written, so a name that was nearly heard is
 * spelled that way; a repeated word that answers a question ("One. One weekend left") is emphasis and not a stumble.
 */
export function mend(t: Transcript, names: string[], sound?: Loudness | null): { transcript: Transcript; spellings: Spelling[] } {
  const known = [...new Set(names.flatMap((n) => n.split(/\s+/)))].filter((n) => /^\p{Lu}[\p{L}]{4,}$/u.test(n)), spellings: Spelling[] = [];
  const words = t.words.map((w, i): Word => {
    const x: Word = { ...w, ...(w.flags && { flags: [...w.flags] }) }, m = /^([^\p{L}]*)([\p{L}]+)((?:['’]s)?[^\p{L}]*)$/u.exec(w.text);
    if (m && !w.flags?.includes('edited') && (w.conf ?? 0) < 0.98) {
      const name = known.find((n) => { const d = distance(m[2].toLowerCase(), n.toLowerCase()); return d > 0 && d <= Math.max(1, Math.floor(n.length * 0.25)) && m[2][0].toLowerCase() === n[0].toLowerCase(); });
      if (name && /^\p{Lu}/u.test(m[2])) { spellings.push({ t: w.t0, heard: m[2], site: name }); x.text = `${m[1]}${name}${m[3]}`; x.original ??= w.text; }
    }
    const next = t.words[i + 1], quiet = w.t0 - (t.words[i - 1]?.t1 ?? 0) > 0.6;
    if (x.flags?.includes('repeat') && quiet && numberOf(w.text) !== null && next && numberOf(next.text) === numberOf(w.text)) x.flags = x.flags.filter((f) => f !== 'repeat');
    return x;
  });
  // The answer alone, a beat, and then the whole of it. The recogniser hears a comma; the voice made a full stop.
  words.forEach((w, i) => {
    const next = words[i + 1], alone = !words[i - 1] || w.t0 - words[i - 1].t1 > 0.25 || /[.!?]$/.test(words[i - 1].text);
    if (!next || !alone || numberOf(w.text) === null || numberOf(next.text) !== numberOf(w.text) || pauseBetween(w, next, sound) < 0.18 || w.flags?.includes('repeat')) return;
    const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    if (!/[.!?]$/.test(w.text)) { w.original ??= w.text; w.text = `${cap(w.text.replace(/[,;:]+$/, ''))}.`; }
    if (cap(next.text) !== next.text) { next.original ??= next.text; next.text = cap(next.text); }
  });
  return { transcript: { ...t, words }, spellings };
}
