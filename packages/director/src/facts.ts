/**
 * The fact guard. Nothing a cut says may go beyond its evidence: not a number, an outcome, a name, a superlative, a price or a
 * time saved, and not by tucking the claim into a question. It works on wording, not understanding, so it is strict on the things
 * wording can prove and says plainly what it could not find. English only; see `writeLines` for other languages.
 */
import type { Evidence } from '@cut/core';

const RESULT = 'Result: ', SAID = 'Said: ', CLAIMED = 'Claimed, not shown: ';
/** Fields of `Evidence.data` that describe the source rather than CUT's own bookkeeping. */
const DATA_KEYS = /^(facts?|before|after|from|to|count|total|result|outcome|answer|question|value|values|label|labels|names?|options?|text|quote|speaker|price|unit|remaining|selected|product|title)$/i;

/** Plain sentences the wording may rely on. Outcomes, quotations and unproven claims keep a marker, so they are not mistaken for one another. */
export function factsFrom(evidence: Evidence[]): string[] {
  const out: string[] = [];
  const mark = (e: Evidence) => (e.basis === 'attributed' ? CLAIMED : e.roles.includes('payoff') || e.roles.includes('proof') ? RESULT : e.basis === 'quoted' ? SAID : '');
  for (const e of evidence) {
    const m = mark(e);
    out.push(m + e.claim.trim());
    for (const loc of [e.source, ...e.context]) if (loc.quote?.trim()) out.push(`${e.basis === 'attributed' ? CLAIMED : SAID}“${loc.quote.trim()}”`);
    for (const [k, v] of Object.entries(e.data)) {
      if (!DATA_KEYS.test(k)) continue;
      const values = (Array.isArray(v) ? v : [v]).filter((x) => (typeof x === 'string' && x.trim() && x.length <= 200) || (typeof x === 'number' && Number.isFinite(x)) || typeof x === 'boolean');
      if (!values.length) continue;
      if (/^facts?$/i.test(k)) for (const x of values) out.push(m + String(x)); else out.push(`${m}${k}: ${values.join(', ')}`);
    }
  }
  return [...new Set(out)];
}

// ───────────────────────────── reading quantities ─────────────────────────────

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 };
const wordValue = (w: string): number | null => { const a = ONES.indexOf(w); if (a >= 0) return a; const b = TENS.indexOf(w); return b > 1 ? b * 10 : null; };

/** Words that name the same kind of thing for the purpose of checking a count. */
const KINDS: Record<string, string> = Object.fromEntries(([
  ['person', 'person people friend guest member attendee participant teammate colleague human'],
  ['date', 'date weekend day slot option saturday sunday'],
  ['time', 'try attempt take go'],
] as const).flatMap(([kind, words]) => words.split(' ').map((w) => [w, kind])));
export function stem(w: string): string {
  const x = w.toLowerCase().replace(/['’]s$/, '').replace(/[^\p{L}\p{N}]/gu, '');
  if (x === 'people') return 'person';
  if (x.length > 4 && x.endsWith('ies')) return `${x.slice(0, -3)}y`;
  if (x.length > 4 && /(ches|shes|sses|xes|zes)$/.test(x)) return x.slice(0, -2);
  if (x.length > 3 && x.endsWith('s') && !/(ss|us|is)$/.test(x)) return x.slice(0, -1);
  return x;
}
const kindOf = (w: string): string => { const s = stem(w); return KINDS[s] ?? s; };

interface Quantity { value: number; unit: '' | '%' | '$' | 'x' | 'clock'; nouns: string[]; raw: string }
/** Words that end the noun phrase after a number: "six find a weekend" counts people, not weekends. */
const PHRASE_END = new Set('a an and or to in on at for with is are was were be who which that can could will would we you they i then than now per but so if as by from have has had do does did'.split(' '));
const SKIP_NOUN = new Set('of the a an and or to in on at for with is are was were be it its my your our their his her this that these those left more other possible common different free available whole full only just single exact same new open who which can we they you i then than now per out up so but if as by from all every each works work remain remains remaining'.split(' '));

const clean = (s: string) => s.replace(/https?:\/\/\S+|\bwww\.\S+/gi, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, ' - ');

export function quantities(text: string): Quantity[] {
  const s = clean(text);
  const out: Quantity[] = [];
  const tokens = [...s.matchAll(/[$€£]?\d[\d,]*(?:\.\d+)?(?::\d{2})?\s?(?:%|percent\b|(?:x|k|m|bn|am|pm|a\.m\.|p\.m\.|st|nd|rd|th|s|ms)\b)?|[\p{L}][\p{L}'-]*|[.,!?;:()"]/giu)].map((m) => m[0].trim());
  const nounsAfter = (i: number): string[] => {
    const found: string[] = [];
    for (let j = i; j < Math.min(tokens.length, i + 4); j++) {
      const t = tokens[j].toLowerCase();
      if (/^[.,!?;:()"]$/.test(t) || /^\W?\d/.test(t) || PHRASE_END.has(t)) break;
      if (!SKIP_NOUN.has(t) && wordValue(t) === null && t.length > 2) found.push(kindOf(t));
    }
    // "weekends left: 1" puts the noun first.
    if (!found.length && tokens[i - 2] === ':') for (let j = i - 3; j >= Math.max(0, i - 6); j--) { const t = tokens[j].toLowerCase(); if (/^[.,!?;:]$/.test(t)) break; if (!SKIP_NOUN.has(t) && t.length > 2) found.push(kindOf(t)); }
    return found;
  };
  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i], t = raw.toLowerCase().trim();
    const m = /^([$€£])?(\d[\d,]*(?:\.\d+)?)(?::(\d{2}))?\s?(%|percent|x|k|m|bn|am|pm|a\.m\.|p\.m\.|st|nd|rd|th|s|ms)?$/.exec(t);
    if (m) {
      const n = Number(m[2].replace(/,/g, '')), suffix = m[4] ?? '';
      const half = /^[ap]/.test(suffix) ? suffix[0] : /^(am|pm|a\.m\.|p\.m\.)$/.exec(tokens[i + 1]?.toLowerCase() ?? '')?.[0][0];
      if (m[3] || half) { out.push({ value: ((n % 12) + (half === 'p' ? 12 : half === 'a' ? 0 : n >= 12 ? 12 : 0)) * 60 + Number(m[3] ?? 0), unit: 'clock', nouns: [], raw }); continue; }
      const value = n * (suffix === 'k' ? 1000 : suffix === 'm' && m[1] ? 1e6 : suffix === 'bn' ? 1e9 : 1);
      const unit = m[1] ? '$' : suffix === '%' || suffix === 'percent' || tokens[i + 1]?.toLowerCase() === 'percent' ? '%' : suffix === 'x' ? 'x' : '';
      const nouns = nounsAfter(i + 1);
      out.push({ value, unit, nouns: suffix === 's' ? ['second', ...nouns] : unit === '$' ? [] : nouns, raw: [raw, ...(unit ? [] : tokens.slice(i + 1, i + 3).filter((x) => /^\p{L}/u.test(x)))].join(' ') });
      continue;
    }
    if (t === 'twice' || t === 'double' || t === 'doubled') { out.push({ value: 2, unit: 'x', nouns: [], raw }); continue; }
    if (t === 'triple' || t === 'tripled' || t === 'thrice') { out.push({ value: 3, unit: 'x', nouns: [], raw }); continue; }
    if (t === 'dozen' || t === 'dozens') { out.push({ value: 12, unit: '', nouns: nounsAfter(i + 1), raw }); continue; }
    if (t === 'single' && /^(a|the|every)?$/.test(tokens[i - 1]?.toLowerCase() ?? '')) { const none = /^not$/i.test(tokens[i - 2] ?? ''); out.push({ value: none ? 0 : 1, unit: '', nouns: nounsAfter(i + 1), raw: [none ? 'not a' : '', raw, tokens[i + 1]].join(' ').trim() }); continue; }
    const parts = t.split('-');
    if (!parts.every((p) => wordValue(p) !== null || p in SCALE)) continue;
    // "twenty five", "two hundred and six"
    let j = i, total = 0, group = 0, hasAny = false;
    const words: string[] = [];
    while (j < tokens.length) {
      const w = tokens[j].toLowerCase();
      if (w === 'and' && hasAny && j + 1 < tokens.length && wordValue(tokens[j + 1].toLowerCase()) !== null && group >= 100) { words.push(w); j++; continue; }
      const ps = w.split('-');
      if (!ps.every((p) => wordValue(p) !== null || p in SCALE)) break;
      if (hasAny && !ps.some((p) => p in SCALE) && !(group % 100 >= 20 && group % 10 === 0 && wordValue(ps[0])! < 10) && !(group >= 100 && group % 100 === 0)) break;
      for (const p of ps) { if (p in SCALE) { if (SCALE[p] === 100) group = (group || 1) * 100; else { total += (group || 1) * SCALE[p]; group = 0; } } else group += wordValue(p)!; }
      hasAny = true; words.push(tokens[j]); j++;
    }
    const value = total + group;
    if (value === 1 && words.length === 1) {
      if (/^not$/i.test(tokens[i - 1] ?? '')) { out.push({ value: 0, unit: '', nouns: nounsAfter(j), raw: `not ${tokens[i]}` }); i = j - 1; continue; }
      if (isPronounOne(tokens, i)) continue;
    }
    const isPercent = tokens[j]?.toLowerCase() === 'percent' || tokens[j] === '%';
    out.push({ value, unit: isPercent ? '%' : /^times$/i.test(tokens[j] ?? '') && /^(faster|better|more|as|quicker|cheaper)$/i.test(tokens[j + 1] ?? '') ? 'x' : '', nouns: nounsAfter(j), raw: [...words, ...tokens.slice(j, j + 2).filter((x) => /^\p{L}/u.test(x))].join(' ') });
    i = j - 1;
  }
  return out;
}
/** "The one planning it", "no one", "this one", "one of those": not a count. */
function isPronounOne(tokens: string[], i: number): boolean {
  const before = (tokens[i - 1] ?? '').toLowerCase(), after = (tokens[i + 1] ?? '').toLowerCase(), prev2 = (tokens[i - 2] ?? '').toLowerCase();
  if (/^(no|any|every|some|each|which|this|that|another|good|right|wrong|last|first|next|big|only)$/.test(before) && !(before === 'only' && prev2 !== 'the' && prev2 !== "you're")) return true;
  if (/^(who|whom|whose|that|which|of|thing|more|by|another|at|day|person|to)$/.test(after)) return true;
  return before === 'the' && (!after || /^[.,!?;:]$/.test(after) || /ing$/.test(after));
}

// ───────────────────────────── outcomes ─────────────────────────────

const RESULT_NOUN = 'dates?|weekends?|days?|slots?|options?|results?|match(?:es)?|times?|luck|answers?|overlap|solutions?|ways?';
const NONE = new RegExp(`\\b(?:none|nothing|nobody|no one|zero|not (?:one|any|a single)|neither|no (?:\\w+ )?(?:${RESULT_NOUN})|0 (?:\\w+ )?(?:${RESULT_NOUN}))\\b|(?:remaining|left|available|matches|results?|common)\\w*\\s*[:=]\\s*(?:0|none|zero)\\b`, 'i');
const FAIL = /\b(?:fail(?:s|ed|ure|ing)?|broken?|breaks|does ?n['o]t work|did ?n['o]t work|is ?n['o]t working|not work(?:ing)?|still (?:buzz|hum|broken|noisy|wrong|there)\w*|could ?n['o]t|unable|no luck|impossible|wrong|error|gave up|got worse|makes? it worse)\b/i;
/** Certain enough that they need proof even when the source is merely silent about it. */
const STRONG_WIN = /\b(?:fixed|solved|cured|booked|nailed it|success(?:ful|fully)?|succeed(?:s|ed)?|problem gone|sorted(?: it)? out|finally (?:works?|worked|fixed|done)|it'?s (?:a date|settled|booked|official|sorted|happening)|we have a (?:date|winner|match|plan)|who'?s booking|book it|that'?s the (?:one|date|winner|weekend)|see you there|mission accomplished|good as new)\b/i;
const WIN = /\b(?:works?|worked|working|found|gone|clean(?:er)?|clear(?:er)?|quiet|agree[sd]?|match(?:es|ed)?|makes? it|can make|passes|passed|survive[sd]?|remain(?:s|ed|ing)?|left|available|everyone(?:'s| is| can)|shared|in common|highlighted|win(?:s|ner|ning)?|won)\b/i;
const NEGATED = /\b(?:not|never|no|none|nothing|nobody|zero|0|without|can't|cannot|couldn't|doesn't|don't|didn't|isn't|aren't|wasn't|won't)\b/i;
interface Outcome { none: boolean; fail: boolean; win: boolean }
function outcome(facts: string[]): Outcome {
  const o: Outcome = { none: false, fail: false, win: false };
  for (const f of facts) for (const s of f.split(/(?<=[.!?;])\s+/)) {
    const none = NONE.test(s), fail = FAIL.test(s);
    o.none ||= none; o.fail ||= fail;
    if (!none && !fail && (WIN.test(s) || STRONG_WIN.test(s)) && !NEGATED.test(s)) o.win = true;
    // "The hum is gone and nothing buzzes" style sentences still report a success.
    else if (fail === false && /\b(?:gone|fixed|disappear(?:s|ed)|no longer)\b/i.test(s)) o.win = true;
  }
  return o;
}

const contentStems = (s: string): string[] => (clean(s).match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !WIN.test(w) && !SKIP_NOUN.has(w.toLowerCase())).map(stem);
/** Whether a line gives the ending away: it states an outcome, or uses a word that only the result contains. Asking about it is fine. */
export function givesAway(line: string, facts: string[]): boolean {
  const states = clean(line).split(/(?<=[.!?])\s+/).some((s) => !SITUATION.test(s) && !(OPEN_QUESTION.test(s) && /\?\s*$/.test(s)) && (NONE.test(s) || FAIL.test(s) || STRONG_WIN.test(s) || WIN.test(s)));
  const known = new Set(facts.filter((f) => !f.startsWith(RESULT)).flatMap(contentStems)), ending = new Set(facts.filter((f) => f.startsWith(RESULT)).flatMap((f) => contentStems(f.slice(RESULT.length))).filter((w) => !known.has(w)));
  return states || contentStems(line).some((w) => ending.has(w));
}

// ───────────────────────────── the guard ─────────────────────────────

/** Things people say with "no" that assert nothing about the product. */
const NO_IDIOM = /^(?:idea|way|wonder|problem|worries|thanks|matter|need|more|longer|one|pressure|really|joke|kidding|chance|offen[cs]e|big)$/;
const ABSOLUTE = /\b(everyone|everybody|nobody|no one|always|never|every time|every single|anyone|guaranteed?|zero effort|completely|perfect(?:ly)?|totally)\b/gi;
const ABSOLUTE_FAMILY: Record<string, RegExp> = { all: /\b(?:all|every|everyone|everybody|each|any|anyone)\b/i, none: /\b(?:no|nobody|no one|none|never|zero|nothing|0)\b/i };
const SUPERLATIVE = /\b(best|worst|fastest|easiest|simplest|cheapest|smartest|quickest|cleanest|biggest|greatest|safest|strongest|number one|leading|most (?!of\b|people\b)\w+|the only (?:app|tool|site|website|way|product|platform)|first ever|first of its kind|unlike any(?:thing)?|world'?s|award[- ]winning|top[- ]rated|better than|faster than|easier than|cheaper than|\d+ times (?:faster|better)|ever made)\b|#1\b/gi;
const COMPARATIVE = /\b(?:cheaper|pricier|faster|quicker|slower|better|worse|easier|harder|safer|louder|quieter|cleaner)\b/gi;
const EST = /\b(\w{3,}est)\b/gi;
const NOT_EST = new Set('latest test guest rest west east request suggest interest honest modest forest harvest contest invest digest nest chest quest protest arrest manifest conquest best latest earnest priest crest behest bequest detest attest ingest infest'.split(' '));
const PROMISE: [RegExp, string][] = [
  [/\b(?:for free|it'?s free|free (?:to use|trial|app|tool|forever|plan|version)|totally free|costs? nothing|no (?:cost|charge|fee))\b/i, 'a price'],
  [/\b(?:instantly|instant|in (?:just )?(?:seconds|minutes|a (?:second|minute|flash|snap)|no time)|overnight|immediately)\b/i, 'a speed'],
  [/\bsav(?:e|es|ed|ing) (?:you |me |us |your team )?(?:\w+ )?(?:time|hours?|minutes?|days?|weeks?|money|\$)/i, 'a saving'],
  [/\b(?:thousands|millions|hundreds|dozens|tons) of\b|\b(?:users|customers|teams|people|creators) (?:love|trust|swear by|are (?:obsessed|switching|raving))|\b(?:loved|trusted|used) by\b/i, 'how many people use or love it'],
  [/\b(?:proven|scientifically|studies show|research shows|experts (?:say|agree))\b/i, 'outside proof'],
];
const ATTRIBUTED = /\b(?:says?|said|claims?|claimed|promises?|according to|calls? it|told|they say|supposedly)\b|"/i;
const SITUATION = /^\s*(?:pov\b|when (?:you|your|you're|the|everyone|nobody|someone)|if you|imagine|you know (?:the|that|when)|that (?:moment|feeling|friend)|ever (?:tried|been|had|noticed))/i;
const OPEN_QUESTION = /^\s*(?:okay,? |ok,? |so,? |but )?(?:can|could|will|would|is|are|does|do|did|has|have|should)\b(?! you (?:know|realize|realise|believe))/i;
const DAYS_MONTHS: Record<string, string> = Object.fromEntries('monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december'.split(' ').flatMap((d) => [[d, d.slice(0, 3)], [d.slice(0, 3), d.slice(0, 3)]]));
const NOT_NAMES = new Set("i i'm i've i'd i'll ok okay tv pov diy faq tiktok reels instagram youtube shorts english".split(' '));
/** Given names common enough to recognise at the start of a sentence, where every word has a capital. */
const GIVEN = new Set('aaron adam aisha alex alice amir amy ana andrea andrew angela anna anthony ari ben beth brian carlos carol charlie chloe chris claire dan dana daniel dave david dev diego elena eli ella emily emma eric erin eva fatima felix finn frank gabriel george greg hana hannah harry helen henry ian isaac isabel ivan jacob jake james jamie jane jason jen jenny jess jessica jill joe john jon jordan jose josh juan julia karen kate katie ken kevin kim kyle laura lee leila leo liam lina linda lisa liz lucas lucy luis luke maria marie martin mary matt max maya megan mei mia michael mike mina mohammed nadia nate nick nina noah nora olivia omar oscar owen paul pedro peter priya rachel raj ravi rebecca robert rosa ruth ryan sam samir sana sara sarah scott sean simon sofia sophie steve tara ted theo tim tina tom tony tyler uma vera victor wei yara yuki zach zoe'.split(' '));

export function guardLine(line: string, facts: string[]): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const text = clean(line), sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  const shown = facts.filter((f) => !f.startsWith(CLAIMED)), claimed = facts.filter((f) => f.startsWith(CLAIMED)).map((f) => f.slice(CLAIMED.length));
  const attributes = ATTRIBUTED.test(text);
  /** Facts this line may lean on: proven ones, plus the site's own claims when the line says whose claim it is. */
  const base = attributes ? [...shown, ...claimed] : shown;
  const all = clean(base.join(' \n ')), allLower = all.toLowerCase();
  const onlyClaimed = (test: (fact: string) => boolean) => !attributes && claimed.some((c) => test(clean(c)));
  const say = (p: string) => { if (!problems.includes(p)) problems.push(p); };
  const because = (what: string, inClaim: boolean) => (inClaim ? `${what} is only the site’s own claim. Say who says it, or leave it out.` : `${what} is not in the source.`);

  // Numbers, including the ones in questions.
  const known = base.flatMap(quantities), inClaims = claimed.flatMap(quantities);
  for (const s of sentences) {
    const open = OPEN_QUESTION.test(s) && /\?\s*$/.test(s);
    for (const q of quantities(s)) {
      if (/^\s*(?:step|part|tip|no\.?|number)\s*$/i.test(s.slice(0, Math.max(0, s.toLowerCase().indexOf(q.raw.toLowerCase()))))) continue;
      // "Can we find one date?" asks; it does not say there is one.
      if (open && q.value === 1 && !q.unit) continue;
      const sameThing = known.filter((k) => k.unit === q.unit && k.nouns.some((n) => q.nouns.includes(n)));
      // "Not one works" says what "None of the seven dishes works" shows, although no zero stands there.
      const ok = sameThing.length ? sameThing.some((k) => k.value === q.value) : known.some((k) => k.value === q.value && k.unit === q.unit && !conflicts(k, q)) || (q.value === 0 && !q.unit && outcome(shown).none);
      if (ok) continue;
      const other = sameThing[0];
      say(other ? `“${q.raw.trim()}” does not match the source, which has “${other.raw.trim()}”.` : because(`“${q.raw.trim()}”`, inClaims.some((k) => k.value === q.value && k.unit === q.unit)));
    }
  }

  // Outcomes. The marked result decides; without one, everything known does.
  const results = shown.filter((f) => f.startsWith(RESULT));
  const end = outcome(results.length ? results : shown), any = outcome(shown);
  for (const s of sentences) {
    if (SITUATION.test(s) || (OPEN_QUESTION.test(s) && /\?\s*$/.test(s))) continue;
    const none = NONE.test(s), fail = FAIL.test(s), negated = NEGATED.test(s);
    // "Three weekends left" on the way to none is a stage the source did go through.
    const stage = /\b(?:left|remain\w*|available|survive\w*)\b/i.test(s) && !STRONG_WIN.test(s) && quantities(s).some((q) => q.nouns.length && known.some((k) => k.value === q.value && k.nouns.some((n) => q.nouns.includes(n))));
    const wins = !none && !fail && !stage && (STRONG_WIN.test(s) || (WIN.test(s) && !negated));
    if (wins && (end.none || end.fail) && !end.win) say('This says it worked out, but the source shows that it did not.');
    else if (STRONG_WIN.test(s) && !none && !end.win) say('Nothing in the source shows that this succeeded.');
    if (((none && !any.none) || (fail && !any.fail && !any.none)) && any.win) say('This says it failed or found nothing, but the source shows a result.');
    for (const m of s.matchAll(/\bno ([\p{L}-]+)(?: ([\p{L}-]+))?/giu)) {
      const noun = m[1].toLowerCase();
      const result = new RegExp(`^(?:${RESULT_NOUN})$`, 'i');
      if (NO_IDIOM.test(noun) || result.test(noun) || result.test(m[2] ?? '')) continue;
      const k = stem(noun);
      if (![...allLower.matchAll(/\b(?:no|without|zero|not|0|never)\b[^.]{0,40}/g)].some((x) => x[0].split(/\W+/).some((w) => stem(w) === k))) say(`“no ${m[1]}” is not something the source shows.`);
    }
  }

  // Absolutes, superlatives and promises.
  for (const s of sentences) {
    if (SITUATION.test(s)) continue;
    for (const m of s.matchAll(ABSOLUTE)) {
      const w = m[1].toLowerCase(), family = /^(nobody|no one|never)$/.test(w) ? ABSOLUTE_FAMILY.none : /^(everyone|everybody|always|every|anyone)/.test(w) ? ABSOLUTE_FAMILY.all : null;
      if (!allLower.includes(w) && !family?.test(all)) say(`“${m[1]}” claims more than the source shows.`);
    }
  }
  const supers = [...text.matchAll(SUPERLATIVE)].map((m) => m[0]).concat([...text.matchAll(EST)].map((m) => m[1]).filter((w) => !NOT_EST.has(w.toLowerCase())));
  for (const w of new Set(supers.map((x) => x.trim()))) if (!allLower.includes(w.toLowerCase())) say(because(`“${w}”`, onlyClaimed((c) => c.toLowerCase().includes(w.toLowerCase()))));
  // "The 12-pack is cheaper" needs a fact that says cheaper, about the same thing.
  for (const s of sentences) for (const m of s.matchAll(COMPARATIVE)) {
    const saying = base.flatMap((f) => clean(f).split(/(?<=[.!?;])\s+/)).filter((f) => new RegExp(`\\b${m[0]}\\b`, 'i').test(f)), mine = quantities(s).map((q) => q.value);
    if (!saying.length) say(because(`“${m[0]}”`, onlyClaimed((c) => c.toLowerCase().includes(m[0].toLowerCase()))));
    else if (mine.length && !saying.some((f) => { const theirs = quantities(f).map((q) => q.value); return !theirs.length || mine.some((v) => theirs.includes(v)); })) say(`The source does not say “${m[0]}” about ${s.trim().replace(/[.!?]$/, '')}.`);
  }
  for (const [re, what] of PROMISE) {
    const m = re.exec(text);
    if (m && !allLower.includes(m[0].toLowerCase()) && !re.test(all)) say(because(`“${m[0].trim()}” promises ${what} that`, onlyClaimed((c) => re.test(c))).replace('that is', 'and that is'));
  }

  // Names, days and months.
  const factWords = new Set((all.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []).map((w) => canonical(w)));
  for (const s of sentences) {
    const words = [...s.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)].map((m) => m[0]);
    words.forEach((w, i) => {
      if (!/^\p{Lu}/u.test(w)) return;
      const low = w.toLowerCase().replace(/'s$/, ''), c = canonical(w);
      if (NOT_NAMES.has(w.toLowerCase()) || factWords.has(c) || /^i'/.test(low)) return;
      const calendar = low in DAYS_MONTHS && low.length > 2;
      if (i === 0 && !GIVEN.has(low) && !(calendar && low.length > 3) && !/'s$/.test(w.toLowerCase())) return;
      if (i === 0 && /^(what|who|that|it|here|there|where|how|he|she|let)$/.test(low)) return;
      // Title Case lines and shouted words are style, not names.
      if (i > 0 && !GIVEN.has(low) && !calendar && words.length > 2 && words.filter((x) => /^\p{Lu}/u.test(x)).length > words.length * 0.6) return;
      say(because(`The name “${w.replace(/'s$/i, '')}”`, onlyClaimed((x) => x.toLowerCase().includes(low))));
    });
  }
  return { ok: !problems.length, problems };
}
/** "May" and "Mar" are also words, so months are compared by their first three letters only when they are written as dates. */
const canonical = (w: string): string => { const l = w.toLowerCase().replace(/'s$/, ''); return DAYS_MONTHS[l] ?? l; };
/** The value matches but is attached to a different, known kind of thing: "eight friends" when there are eight weekends. */
function conflicts(fact: Quantity, q: Quantity): boolean {
  const kinds = new Set(Object.values(KINDS));
  const a = fact.nouns.filter((n) => kinds.has(n)), b = q.nouns.filter((n) => kinds.has(n));
  return a.length > 0 && b.length > 0 && !a.some((n) => b.includes(n));
}
