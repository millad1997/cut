/** Groups spoken words into subtitles the way a person would break them: at thoughts, and never on a dangling "the" or between a number and what it counts. */
import type { CueOptions, TimedWord } from '@cut/core';

const WEAK_END = /^(?:a|an|the|this|that|my|your|our|his|her|their|its|of|to|in|on|at|for|from|with|by|as|and|or|but|so|if|is|are|was|were|be|been|i|we|you|they|he|she|it|not|no|very|really|just|only|can|could|will|would|do|does|did|have|has|had|it's|i'm|we're|don't|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)$/i;
/** Words that open a new phrase, so the eye may rest in front of them. */
const PHRASE_START = /^(?:and|but|so|or|because|not|when|while|before|after|until|if|that|which|who|where|then|with|without)$/i;
const bare = (w: string) => w.replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');

/** `cuts` are the seconds at which the sound jumps to another place; a subtitle never runs across one. */
export function groupWords(words: TimedWord[], o: CueOptions, cuts: number[] = []): TimedWord[][] {
  const out: TimedWord[][] = [];
  let run: TimedWord[] = [];
  const flush = () => { if (run.length) out.push(...split(run, o)); run = []; };
  for (const w of words) {
    const prev = run[run.length - 1];
    // Sentence ends, pauses and a change of speaker always start a new subtitle.
    if (prev && (/[.!?…]["'”’)]?$/.test(prev.text) || w.t0 - prev.t1 > o.gapSec || w.speaker !== prev.speaker || cuts.some((c) => (prev.t0 + prev.t1) / 2 < c && (w.t0 + w.t1) / 2 > c))) flush();
    run.push(w);
  }
  flush();
  return out;
}

function split(run: TimedWord[], o: CueOptions): TimedWord[][] {
  const n = run.length;
  const chars = (a: number, b: number) => run.slice(a, b).reduce((s, w) => s + w.text.length + 1, -1);
  const fits = (a: number, b: number) => b - a === 1 || (chars(a, b) <= o.maxChars && b - a <= o.maxWords && run[b - 1].t1 - run[a].t0 <= o.maxSec);
  const cost = (a: number, b: number) => {
    const fill = chars(a, b) / o.maxChars, last = b === n, sec = run[b - 1].t1 - run[a].t0;
    let c = 1 + (1 - Math.min(1, fill)) ** 2 * 0.9;
    if (!last && !/[,;:]$/.test(run[b - 1].text) && WEAK_END.test(bare(run[b - 1].text))) c += 0.8;
    if (!last && /[,;:]["”’)]?$/.test(run[b - 1].text)) c -= 0.35;
    if (!last && run[b].t0 - run[b - 1].t1 > 0.18) c -= 0.2;
    if (!last && b - a > 1 && PHRASE_START.test(bare(run[b].text)) && !WEAK_END.test(bare(run[b - 1].text))) c -= 0.25;
    // Half of one thought and half of the next is the hardest thing to read.
    if (run.slice(a + 1, b - 1).some((w) => /[,;:]$/.test(w.text))) c += 0.3;
    if (sec < o.minSec) c += 0.3;
    // One word on its own splits a phrase, unless a pause or a comma already did.
    if (b - a === 1 && n > 1 && !(last && a > 0 && /[,;:]$/.test(run[a - 1].text))) c += 0.6;
    return c;
  };
  const best = Array.from({ length: n + 1 }, () => ({ c: Infinity, from: 0 }));
  best[0].c = 0;
  for (let b = 1; b <= n; b++) for (let a = b - 1; a >= 0 && (fits(a, b) || b - a === 1); a--) { const c = best[a].c + cost(a, b); if (c < best[b].c) best[b] = { c, from: a }; }
  const out: TimedWord[][] = [];
  for (let b = n; b > 0; b = best[b].from) out.unshift(run.slice(best[b].from, b));
  return out;
}
