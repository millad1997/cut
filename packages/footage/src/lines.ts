/**
 * Reads a transcript the way an assistant editor marks up a script: who speaks, what each sentence does, what must not be
 * used, and which sentences belong together. Rules over wording, English only; each tag is a reading aid, never a claim.
 */
import type { Transcript, Word } from '@cut/core';

export type Tag =
  | 'question' | 'ask' | 'problem' | 'attempt' | 'hypothesis' | 'failure' | 'correction' | 'cause' | 'success' | 'reaction' | 'listen'
  | 'instruction' | 'reason' | 'contrast' | 'disagree' | 'agree' | 'greeting' | 'farewell' | 'intro' | 'superlative' | 'number' | 'negation' | 'result' | 'test';
export type OffKind = 'asked' | 'excluded' | 'abandoned' | 'take' | 'filler';
export interface Line {
  id: string; assetId: string; transcriptId: string; index: number;
  w0: number; w1: number; t0: number; t1: number;
  text: string; speaker?: string;
  /** Silence before and after, seconds. */
  gap: number; after: number;
  tags: Set<Tag>; stems: Set<string>;
  /** The thing this sentence blames or names: "the washer" in "I was sure it was the washer". */
  is?: string; not?: string;
  /** Lowest recogniser confidence of a content word, and the words below it. */
  unsure: string[];
  /** Set when this sentence must not be used, with the reason. */
  off?: { kind: OffKind; why: string };
}
export interface Unit {
  /** Sentences on one subject: a question with its answer and follow-ups, or a run of talk without a long break. */
  id: string; assetId: string; lines: Line[]; speakers: string[];
  off?: { kind: OffKind; why: string };
}

export const norm = (s: string): string => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const STOP = new Set("a an and are as at be been but by can could did do does don't for from had has have he her here him his how i i'm if in into is it it's its just me my no not now of okay on one or our out over really she so some than that that's the their them then there these they thing things this those to too up us very was we were what when where which who why will with would yes you your ever never always about after again all also any because before being get got go going gone good know like make made more most much only other own right said same say see still such take tell time two three want way well went yeah oh".split(' '));
export const stem = (w: string): string => { const x = w.toLowerCase().replace(/['’]s$/, '').replace(/[^\p{L}\p{N}]/gu, ''); return x.length > 5 && x.endsWith('ing') ? x.slice(0, -3) : x.length > 4 && x.endsWith('ies') ? `${x.slice(0, -3)}y` : x.length > 4 && x.endsWith('ed') ? x.slice(0, -2) : x.length > 3 && x.endsWith('s') && !x.endsWith('ss') ? x.slice(0, -1) : x; };
export const stems = (s: string): Set<string> => new Set((norm(s).match(/[\p{L}\p{N}']+/gu) ?? []).filter((w) => !STOP.has(w) && w.length > 1).map(stem));
export const overlap = (a: Set<string>, b: Set<string>): number => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };

const NUMBER = "\\d[\\d,.]*|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|hundred|thousand|million|half|dozen";
const RULES: [Tag, RegExp][] = [
  ['ask', /^(?:so,? |okay,? |and )?(?:give|tell|show|name|explain|walk) (?:me|us)\b/],
  ['problem', /\b(?:broken|problem|issue|leak(?:s|ing|ed)?|(?:has|have|had) been \w+ing for|won't (?:start|turn|open|close|stop|work)|does(?:n't| not) (?:work|start|turn on|fit)|keeps? \w+ing|stopped working|not working|(?:hum|buzz|rattl|squeak|crackl)\w*|stuck|crashed|went wrong|threw away|failed)\b/],
  ['attempt', /\b(?:i(?:'ll| will|'m going to)? tr(?:y|ied)|let me try|let's (?:try|see)|so i (?:bought|got|made|changed|swapped|replaced|ordered)|tried|new \w+,|attempt|try (?:it|that|this|number|again)|here goes|take two)\b/],
  ['hypothesis', /\b(?:it (?:must|has to|had to|might|could) be|must be the|i was (?:sure|convinced|certain)|i (?:think|thought|bet|guess|assumed) it(?:'s| is| was)|probably the|maybe it(?:'s| is))\b/],
  ['failure', /^(?:nope|no luck|no good|damn)\b|\b(?:still (?:\w+ing|broken|there|not|no|the same)|same (?:\w+ )?(?:song|problem|thing|noise|sound|result|issue|story)\b(?!.*\bsame\b)|did(?:n't| not) (?:work|help|fix|change)|no (?:difference|change|luck)|(?:it|that) failed|worse|nothing (?:happened|changed))\b/],
  ['correction', /^(?:no,? )?(?:wait|sorry|actually|scratch)\b.*\b(?:not|it's|it is|\d{2,4})|\bno,? (?:wait|sorry|actually)\b|\b(?:turns? out|i was wrong|my mistake|correction|i take (?:that|it) back)\b|\bit(?:'s| is| was)(?: not|n't) (?:the|a|my|this|that)\b/],
  ['success', /\b(?:it work(?:s|ed)|that works|fixed(?: it)?|there we go|got it|finally|perfect|so (?:clean|clear|quiet|good|smooth|much better)|much better|gone|solved|sold out|we did it|nailed)\b/],
  ['listen', /\b(?:listen|hear (?:that|this|it)|watch (?:this|that|closely)|look at (?:this|that)|check (?:this|it) out|see (?:this|that))\b/],
  ['test', /\b(?:same (?:song|volume|settings?|spot|place|conditions?|recipe|distance|time)|once more|one more time|try (?:it|that) again|let's see|moment of truth|(?:first|second|third|last|final) (?:try|attempt|run|test|take))\b/],
  ['reason', /\b(?:because|that is why|that's why|the reason|which is why|due to)\b/],
  ['contrast', /\b(?:but|instead|then|until|except|although|however|turns out|by the end|already|wrong|never)\b/],
  ['disagree', /\b(?:i (?:really |strongly |completely |totally |kind of )*disagree|that(?:'s| is) (?:not (?:true|right|how)|wrong|a myth|nonsense|rubbish)|i don't (?:agree|think so|buy)|absolutely not|not at all|no way that)\b/],
  ['agree', /^(?:okay,? so|fair(?: enough| point)?|good point|you(?:'re| are) right|i (?:agree|stand corrected)|true|exactly|alright,? so)\b/],
  ['greeting', /^(?:hi|hello|hey|welcome|good (?:morning|evening|afternoon))\b|\b(?:welcome (?:back|to)|today i(?:'m| am) (?:with|here)|thanks for (?:joining|having|coming)|joining me)\b/],
  ['farewell', /\b(?:thank you(?: so much)?\.?$|thanks for (?:watching|listening)|see you|goodbye|bye)\b|^(?:[\p{L}]+,? )?thank you\b/u],
  ['superlative', /\b(?:worst|best|biggest|hardest|funniest|weirdest|strangest|scariest|craziest|first|last(?! (?:year|month|week|night|time|spring|summer|autumn|fall|winter|\w+day)\b)|only|most \w+|one thing)\b/],
  ['negation', /\b(?:not|no|never|none|nobody|nothing|without|\w+n't)\b/],
];
const REACTION = /^(?:(?:oh|ah|wow|whoa|ooh|ha|haha|yes|yeah|no|what|really|seriously|huh|hey|aha|god|okay)[,.!? ]*)+(?:$|my\b|that|it|this|look|wow|man\b|god\b|no\b|way\b)|^(?:no way|oh my|are you (?:serious|kidding)|you(?:'re| are) kidding|i can't believe|how (?:is|did) that)\b/;
const EMOTIVE = /\b(?:wow|whoa|ooh|haha|oh)\b|^(?:no way|oh my|yes)\b/;
const VERBS = 'add|ask|avoid|bake|bend|bring|buy|call|check|choose|clean|click|close|cook|cover|cut|dip|drag|drop|dry|feed|fill|find|flip|fold|give|go|heat|hold|keep|knock|leave|let|lift|listen|loosen|make|mark|measure|mix|move|never|open|pick|place|plug|point|pour|press|pull|push|put|remove|replace|rinse|roll|rub|run|save|scrape|set|shake|slide|slow|soak|sprinkle|stand|start|stir|stop|swap|switch|take|tap|tighten|tilt|touch|try|turn|twist|unplug|use|wait|warm|wash|weigh|wipe|wrap|write';
const INSTRUCTION = new RegExp(`^(?:(?:so|then|now|first|next|and|okay|just|always|don't|do not|never|please),? )*(?:${VERBS})\\b(?! (?:you|me|is|was|are)\\b)`);
// ── asking for something to stay out of the film ──
/** Words that mean the film itself: "out of the episode" is a request, "out of the oven" is not. */
const FILM = '(?:(?:final|finished|whole|full|actual) )?(?:episode|video|edit|cut|film|movie|recording|interview|show|podcast|program(?:me)?|version|clip|story|piece|post|tape|transcript|article|broadcast)';
/** What may stand between the start of a clause and the request itself. Anything else, such as "what is left if I", means that somebody is telling something. */
const POLITE = '(?:can|could|would|will) (?:you|we)|if (?:you|we) (?:can|could|would)|(?:would|do) you mind(?: if (?:you|we))?|let\'s|let us|(?:i|we)(?:\'d| would) (?:like|love|prefer|want|rather)(?: for)?(?: (?:you|we))?(?: to)?|(?:i|we) (?:want|need|ask) you to|(?:i|we)(?:\'m| am|\'re| are) asking you to|make sure (?:you|we|to)|remember to|please';
const ALLOWED = '(?:we|you)(?:\'ll| will| can| could| should| might| must|\'d better| better| have to| need to| may)(?: want to)?', SMALL = '(?:no|yes|yeah|okay|ok|oh|well|sorry|actually|hey|wait|hang on|hold on|look|and|so|but|then|um|uh|maybe|perhaps|just|also|probably|please)';
const asking = (frames: string): RegExp => new RegExp(`(?:^|[,;:.!?] ?)(?:${SMALL},? )*(?:(?:${frames}) )?(?:${SMALL},? )*$`), PLAINLY = asking(`${POLITE}|${ALLOWED}`), KINDLY = new RegExp(`(?:^|[,;:.!?] ?)(?:${SMALL},? )*(?:${POLITE}) (?:${SMALL},? )*$`);
/** What follows when a thing is taken out of a place, or left out for a while. */
const PLACE = new RegExp(`^ (?:of (?!(?:(?:this|the|your|our|that|any) )?${FILM}\\b|(?:this|it|that|there)(?:[.,!?]|$))|in the (?!${FILM}|edit)|on (?:the|a|your)\\b|at (?:room|night|the)\\b|overnight|for (?!me\\b|us\\b|now\\b|obvious)|to (?!be safe)|until\\b|till\\b|before (?!(?:you|we|this|it) (?:post|publish|air|cut|edit|goes|gets|share))|and (?:put|let|look|clean|wipe|dry|check|see|wash|turn|place|set|rinse|cool|measure|try|start|have|you)\\b|with (?:a|the|your|my)\\b|by (?:hand|the)\\b|slowly|carefully|gently|first\\b|if (?:it|the|there)\\b|when (?:it|the)\\b|once\\b|as soon\\b|on purpose)`);
const OUT = /\b(leav(?:e|ing)|left|cut(?:ting)?|edit(?:ed|ing)?|tak(?:e|ing)|took|keep(?:ing)?|kept) (that|this|it|me|him|her|us)( (?:(?:last|whole|little) )?(?:bit|part|name|story|line|section|answer|question|thing))? out\b/g;
/** Somebody wants a part kept out of the film. The same words also describe ovens, engines and recipes, so how they are said decides. */
export function wantsOut(text: string): boolean {
  const s = norm(text);
  for (const m of s.matchAll(OUT)) {
    const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
    if (PLACE.test(after)) continue;
    // "Take it out" and "cut it out" on their own are about things or about teasing. "That" and "that part" point at what was just said.
    if ((/^(?:leav|left|edit)/.test(m[1]) || m[2] !== 'it' || m[3] || new RegExp(`^ of (?:(?:this|the|your|our) )?${FILM}\\b`).test(after) ? PLAINLY : KINDLY).test(before)) return true;
  }
  const passive = new RegExp(`\\b(?:that|this|it)(?: (?:bit|part|name|story))? (?:should|has to|must|needs to|had better) (?:stay|be (?:left|cut|edited|kept)) out\\b|\\b(?:want|need|like|prefer) (?:that|this|it)(?: (?:bit|part|name|story))? (?:left|cut|edited|taken|kept) out\\b`).exec(s);
  if (passive && !PLACE.test(s.slice(passive.index + passive[0].length)) && !/\b(?:if|when|why|who|did)\b/.test(s.slice(0, passive.index))) return true;
  const not = /\b(?:don't|do not|not) (?:use|include|publish|air|quote|share|mention) (?:that|this|it) (?:part|bit|one|name|story)\b|\bstop recording\b|\bturn the camera off\b|\bturn that (?:camera|thing|mic\w*|recorder) off\b/.exec(s);
  if (not && PLAINLY.test(s.slice(0, not.index))) return true;
  return OFF.test(s);
}
const OFF = new RegExp([
  `\\b(?:please|can (?:you|we)|let's)[^.?!]{0,20}\\b(?:not|don't) (?:(?:include|publish|share|air|quote|say|mention|record)\\b|use (?:that|this|it|any of|my|his|her|their|the (?:name|part|bit|last|first))\\b|put (?:that|this|it|any of (?:that|this)|(?:my|his|her|their|the) \\w+) (?:in (?:the|your|this) ${FILM}|online|out there|on (?:air|tape|the internet|\\w*tube|tiktok|instagram)))`,
  '\\boff the record\\b', '(?:^|[,;.] ?|\\b(?:just|strictly|stays?|keep (?:this|that|it)|this is|that is|that\'s|and|but|so) )between (?:you and me|us|the two of us)\\b', '^(?:(?:no|wait|actually|sorry|okay),? )*strike that\\b(?! (?:with|on|against|hard|again))',
  '\\b(?:that|this|it) (?:stays|has to stay|should stay|must stay) (?:between|in this room|off (?:the )?(?:camera|air|tape))', '\\bthat stays here[.!]?$', '\\bnot for (?:the )?(?:camera|recording|broadcast|publication)\\b', '\\bplease turn that off\\b',
].join('|'));
const RESTART = /\b(?:(?:let me|i'll|can i|i'm gonna|i'm going to) (?:start|begin|do|say|try|redo) (?:that |this |it )?(?:again|over)|start(?:ing)? (?:again|over)|from the top|scratch that|let me (?:redo|rephrase) (?:that|this)|take (?:two|three|four)|sorry,? (?:again|one more time))\b/;
const THING = "(?:the|this|that|a|an|my|our|your) (?:[\\p{L}\\p{N}'-]+ ){0,2}?[\\p{L}\\p{N}'-]+(?=[.,!?;]|$| (?:so|and|but|that|which|because|then|again|all)\\b)";

/** Repairs the two ways a speaker change is usually placed a word too early or too late. */
export function mendTurns(words: Word[]): Word[] {
  const out = words.map((w) => ({ ...w }));
  for (let i = 1; i < out.length - 1; i++) {
    const [p, w, n] = [out[i - 1], out[i], out[i + 1]];
    if (w.speaker === undefined || w.speaker === n.speaker || w.speaker !== p.speaker) continue;
    // "Never. Three | boats": the word after a full stop starts the other person's sentence.
    if (/[.!?]["”’)]?$/.test(p.text) && !/[.!?,]["”’)]?$/.test(w.text) && /^\p{Ll}/u.test(n.text)) {
      w.speaker = n.speaker;
      if (n.t0 - w.t1 > 0.25) { const len = n.t1 - n.t0, own = len * (w.text.length / (w.text.length + n.text.length)); w.t0 = n.t0; w.t1 = n.t0 + own; n.t0 = w.t1; }
    }
  }
  return out;
}

export function readLines(t: Transcript, exclude: string[] = []): Line[] {
  const words = mendTurns(t.words), out: Line[] = [];
  let w0 = 0;
  words.forEach((w, i) => {
    const next = words[i + 1], ended = /[.!?…]["”’)]?$/.test(w.text) && !/^(?:mr|mrs|ms|dr|st|vs|e\.g|i\.e)\.$/i.test(w.text);
    if (next && !ended && next.t0 - w.t1 < 1.6 && next.speaker === w.speaker) return;
    out.push(lineOf(t, words, w0, i + 1, out.length));
    w0 = i + 1;
  });
  out.forEach((l, i) => {
    l.gap = i ? Math.max(0, l.t0 - out[i - 1].t1) : l.t0;
    l.after = out[i + 1] ? Math.max(0, out[i + 1].t0 - l.t1) : 1;
  });
  markAbandoned(out, words);
  markTakes(out);
  const banned = exclude.map(norm).filter(Boolean);
  for (const l of out) {
    if (wantsOut(l.text)) l.off = { kind: 'asked', why: `The speaker asked to leave this out: “${l.text}”` };
    const hit = banned.find((b) => mentions(l, b));
    if (hit) l.off = { kind: 'excluded', why: `You asked to leave out “${hit}”.` };
  }
  return out;
}
/** A phrase matches when it occurs as written, or when all of its meaningful words do. */
function mentions(l: Line, phrase: string): boolean {
  if (norm(l.text).includes(phrase)) return true;
  const want = stems(phrase), have = new Set([...stems(l.text)]);
  return want.size > 0 && overlap(want, have) === want.size;
}
export const spoken = (words: Word[]): string => { const s = words.map((w) => w.text).join(' '); return s.charAt(0).toUpperCase() + s.slice(1); };

function lineOf(t: Pick<Transcript, 'assetId' | 'id'>, words: Word[], w0: number, w1: number, index: number): Line {
  const own = words.slice(w0, w1), said = own.filter((w) => !w.flags?.some((f) => f === 'filler' || f === 'repeat' || f === 'false-start')), text = spoken(said.length ? said : own), s = norm(text), tags = new Set<Tag>();
  for (const [tag, re] of RULES) if (re.test(s)) tags.add(tag);
  if (/\?["”’)]?$/.test(text)) tags.add('question');
  else if (!/\.["”’)]?$/.test(text) && /^(?:so |and |but |okay,? )?(?:why|how|what|when|where|who|which|do you|did you|have you|are you|is it|can you)\b/.test(s) && own.length <= 16) tags.add('question');
  if (tags.has('ask')) tags.add('question');
  if (new RegExp(`(?:^|[^\\p{L}\\p{N}])[$€£]?(?:${NUMBER})(?![\\p{L}\\p{N}])`, 'u').test(s)) tags.add('number');
  if (INSTRUCTION.test(s) && !tags.has('ask') && !tags.has('question') && own.length >= 3) tags.add('instruction');
  if (REACTION.test(s) && own.length <= 9) tags.add('reaction');
  if (EMOTIVE.test(s) && tags.has('success')) tags.add('reaction');
  // "It's not the washer" and "it's this rubber ring": what was ruled out and what is blamed.
  const not = new RegExp(`\\b(?:it|that|this|problem)(?:'s| is| was)(?: not|n't) (?:actually |just )?(${THING})`, 'u').exec(s), is = new RegExp(`\\b(?:(?:it|that|problem|cause)(?:'s| is| was| must be| has to be| had to be| might be| could be)|turns out(?: to be)?) (?:just |actually |probably |only )?(${THING})`, 'u').exec(s);
  const one = /\bit(?:'s| is| was) (?:just |only )?(one [\p{L}\p{N}' -]{3,30}?)[.!?]?$/u.exec(s);
  if (not) tags.add('correction'); else if ((is || one) && !tags.has('hypothesis') && !tags.has('question') && /^(?:it|that|the (?:problem|cause)|turns out)/.test(s)) tags.add('cause');
  const unsure = own.filter((w) => (w.conf ?? 1) < 0.6 && !w.flags?.includes('edited') && /\p{L}{3,}|\d/u.test(w.text)).map((w) => w.text.replace(/[.,!?]+$/, ''));
  return { id: `${t.assetId}:${own[0].t0.toFixed(2)}`, assetId: t.assetId, transcriptId: t.id, index, w0, w1, t0: own[0].t0, t1: own[own.length - 1].t1, text, speaker: own[0].speaker, gap: 0, after: 0, tags, stems: stems(text), unsure, ...(not ? { not: not[1] } : is && !tags.has('question') ? { is: is[1] } : one ? { is: one[1] } : {}) };
}

/** Part of a sentence as a line of its own, read afresh, with the silence that is really around it. */
export function partOf(l: Line, words: Word[], w0: number, w1: number): Line {
  const x = lineOf({ assetId: l.assetId, id: l.transcriptId }, words, w0, w1, l.index);
  return { ...x, gap: w0 === l.w0 ? l.gap : Math.max(0, words[w0].t0 - words[w0 - 1].t1), after: w1 === l.w1 ? l.after : Math.max(0, words[w1].t0 - words[w1 - 1].t1) };
}
/** "So today we have, um... Sorry. Let me start again." Everything since the last real break goes. */
function markAbandoned(lines: Line[], words: Word[]): void {
  lines.forEach((l, i) => {
    if (!RESTART.test(norm(l.text))) return;
    const prev = lines[i - 1], unfinished = prev && (words[prev.w1 - 1].flags?.includes('filler') || !/[.!?]["”’)]?$/.test(words[prev.w1 - 1].text) || prev.w1 - prev.w0 <= 3);
    // "Let me try that again" can also be about the work itself. It only cancels talk when something was left hanging.
    if (!/\b(?:start|begin|scratch|redo|rephrase|from the top)\b/.test(norm(l.text)) && !unfinished) return;
    l.off = { kind: 'abandoned', why: `A restart: “${l.text}”` };
    for (let j = i - 1; j >= 0 && l.t0 - lines[j].t0 < 14 && lines[j].speaker === l.speaker; j--) {
      lines[j].off = { kind: 'abandoned', why: `Said again after “${l.text}”` };
      if (lines[j].gap > 1.4 || i - j >= 3) break;
    }
  });
}
/** The same sentence said twice by the same person: the last complete one is kept, the others stay available as takes. */
function markTakes(lines: Line[]): void {
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length && lines[j].t0 - lines[i].t1 < 25; j++) {
    const a = lines[i], b = lines[j];
    if (a.off || a.speaker !== b.speaker || a.w1 - a.w0 < 5) continue;
    const x = norm(a.text).match(/[\p{L}\p{N}']+/gu) ?? [], y = norm(b.text).match(/[\p{L}\p{N}']+/gu) ?? [], common = lcs(x, y);
    if (common / Math.max(x.length, y.length) >= 0.8) a.off = { kind: 'take', why: `An earlier take of “${b.text}”` };
  }
}
function lcs(a: string[], b: string[]): number { const d = new Array<number>(b.length + 1).fill(0); for (const x of a) { let diag = 0; for (let j = 1; j <= b.length; j++) { const up = d[j]; d[j] = x === b[j - 1] ? diag + 1 : Math.max(d[j], d[j - 1]); diag = up; } } return d[b.length]; }

/** Groups sentences into subjects. In a conversation a new subject starts when the person who asks the questions raises something new. */
export function readUnits(lines: Line[]): Unit[] {
  const units: Unit[] = [], people = [...new Set(lines.flatMap((l) => (l.speaker ? [l.speaker] : [])))];
  const asks = (s: string) => lines.filter((l) => l.speaker === s && l.tags.has('question')).length / Math.max(1, lines.filter((l) => l.speaker === s).length);
  const host = people.length > 1 ? [...people].sort((a, b) => asks(b) - asks(a))[0] : undefined;
  let cur: Line[] = [];
  const flush = () => { if (cur.length) units.push({ id: `${cur[0].assetId}:u${units.length}`, assetId: cur[0].assetId, lines: cur, speakers: [...new Set(cur.flatMap((l) => (l.speaker ? [l.speaker] : [])))] }); cur = []; };
  for (const l of lines) {
    const prev = cur.at(-1);
    if (prev) {
      const known = new Set(cur.flatMap((x) => [...x.stems])), fresh = l.stems.size - overlap(l.stems, known);
      const turns = host ? l.speaker === host && prev.speaker !== host && l.stems.size > 0 && !l.tags.has('agree') && !(l.tags.has('reaction') && l.w1 - l.w0 < 6) && (l.gap >= 0.8 ? fresh > 0 : fresh === l.stems.size && fresh >= 2 && l.tags.has('question')) : l.gap > 6;
      if (turns || (host && l.tags.has('farewell') && l.speaker === host)) flush();
    }
    cur.push(l);
  }
  flush();
  // Whoever asks to leave something out means the whole exchange, from the question that led to it.
  for (const u of units) {
    const asked = u.lines.findLast((l) => l.off?.kind === 'asked' || l.off?.kind === 'excluded');
    if (!asked) continue;
    const from = host ? 0 : Math.max(0, u.lines.findLastIndex((l, i) => i <= u.lines.indexOf(asked) && l.gap > 1.2));
    u.lines.forEach((l, i) => { if (i >= from && (i <= u.lines.indexOf(asked) || host)) l.off ??= { kind: asked.off!.kind, why: asked.off!.why }; });
    if (u.lines.every((l) => l.off)) u.off = { ...asked.off! };
  }
  return units;
}
/** Whoever asks most of the questions, when there is a conversation. */
export function hostOf(lines: Line[]): string | undefined {
  const people = [...new Set(lines.flatMap((l) => (l.speaker ? [l.speaker] : [])))];
  if (people.length < 2) return undefined;
  const q = (s: string) => lines.filter((l) => l.speaker === s && l.tags.has('question')).length;
  const best = people.sort((a, b) => q(b) - q(a))[0];
  return q(best) ? best : undefined;
}
