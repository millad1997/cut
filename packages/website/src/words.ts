/** Counting words. A noun is only reported with where it came from, so a writer never says "eight weekends" on a guess. */

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const IRREGULAR: Record<string, string> = { people: 'person', children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse', geese: 'goose', knives: 'knife', lives: 'life', shelves: 'shelf', loaves: 'loaf', leaves: 'leaf', halves: 'half', movies: 'movie', cookies: 'cookie', ties: 'tie', pies: 'pie', shoes: 'shoe', dice: 'die', criteria: 'criterion', recipes: 'recipe', buses: 'bus', courses: 'course', houses: 'house', horses: 'horse', nurses: 'nurse', exercises: 'exercise', purchases: 'purchase', cases: 'case', phases: 'phase', phrases: 'phrase', bases: 'base', caches: 'cache', axes: 'axis' };
const NOT_PLURAL = new Set(['is', 'was', 'has', 'does', 'this', 'its', 'his', 'us', 'yes', 'as', 'less', 'plus', 'minus', 'works', 'fits', 'stays', 'drops', 'crosses', 'needs', 'makes', 'gives', 'takes', 'keeps', 'shows', 'always', 'across', 'news', 'status', 'focus', 'bonus', 'access', 'address', 'process', 'business', 'class', 'glass', 'pass', 'press', 'miss', 'seconds', 'minutes', 'hours', 'days', 'mins', 'secs', 'hrs', 'percent', 'gas', 'bus', 'canvas', 'details', 'settings', 'options', 'items', 'results', 'choices', 'controls', 'buttons', 'cards', 'chips', 'rows', 'cols', 'columns', 'cells', 'tabs', 'tags', 'filters', 'inputs', 'lists', 'wraps', 'flex', 'boxes', 'actions', 'links', 'sections']);

export const numberWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);
export function parseNumber(word: string): number | null {
  const w = word.toLowerCase().replace(/,/g, '');
  if (/^\d+$/.test(w)) return Number(w);
  const i = NUMBER_WORDS.indexOf(w);
  return i >= 0 ? i : null;
}

export function singular(noun: string): string {
  const n = noun.toLowerCase();
  if (IRREGULAR[n]) return IRREGULAR[n];
  if (/[^aeiou]ies$/.test(n)) return n.slice(0, -3) + 'y';
  if (/(ch|sh|x|ss|zz)es$/.test(n)) return n.slice(0, -2);
  if (/[^s]s$/.test(n) && !/(us|is)$/.test(n)) return n.slice(0, -1);
  return n;
}
export function plural(noun: string): string {
  const n = noun.toLowerCase();
  for (const [p, s] of Object.entries(IRREGULAR)) if (s === n) return p;
  if (/[^aeiou]y$/.test(n)) return n.slice(0, -1) + 'ies';
  if (/(ch|sh|x|s|z)$/.test(n)) return n + 'es';
  return n + 's';
}
export const looksPlural = (w: string): boolean => { const n = w.toLowerCase(); return n in IRREGULAR || (/^[a-z]{4,}s$/.test(n) && !NOT_PLURAL.has(n) && !/(ss|us|is)$/.test(n)); };

export interface Noun {
  /** Plural, lower case. */
  many: string;
  one: string;
  /** How CUT knows: the page counts them itself, labels them, repeats the word in every item, or only the markup hints at it. */
  from: 'page-count' | 'label' | 'items' | 'markup';
  /** False when the word is only a hint and must not be used in a script. */
  sure: boolean;
}

const COUNTED = /\b(\d{1,3}|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+((?:[a-z'-]+\s+){0,2}[a-z'-]+)/gi;

/** Every "<number> … <plural noun>" the page itself states. */
export function countedNouns(texts: string[]): { n: number; noun: string }[] {
  const out: { n: number; noun: string }[] = [];
  for (const t of texts) for (const m of t.matchAll(COUNTED)) {
    const n = parseNumber(m[1]);
    const noun = m[2].toLowerCase().split(/\s+/).find(looksPlural);
    if (n !== null && noun) out.push({ n, noun });
  }
  return out;
}

export function nounFor(o: { count: number; label: string; hints: string[]; names: string[]; texts: string[]; avoid?: string[] }): Noun | null {
  const score = new Map<string, { n: number; from: Noun['from'] }>();
  const vote = (noun: string, n: number, from: Noun['from']) => {
    const many = looksPlural(noun) ? noun.toLowerCase() : plural(noun);
    if (o.avoid?.includes(many)) return;
    const had = score.get(many);
    score.set(many, { n: (had?.n ?? 0) + n, from: had && had.n >= n ? had.from : from });
  };
  const counted = countedNouns(o.texts).filter((c) => c.n === o.count);
  for (const noun of new Set(counted.map((c) => c.noun))) vote(noun, 3, 'page-count');
  const words = o.label.replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  // "Guests" or "Pick your weekends" names the things; "Who is coming?" does not.
  for (const w of words) if (looksPlural(w)) vote(w, words.length <= 2 ? 3 : 2.5, 'label');
  if (o.names.length >= 3) {
    const tokens = o.names.map((n) => new Set(n.toLowerCase().match(/[a-z]{4,}/g) ?? []));
    for (const w of tokens[0]) if (tokens.every((t) => t.has(w)) && !NOT_PLURAL.has(w) && !/^(with|from|free|busy|available|select|toggle|show|open|flat|time)$/.test(w)) vote(w, 2, 'items');
  }
  const said = new Set(o.texts.join(' ').toLowerCase().match(/[a-z]{4,}/g) ?? []);
  for (const h of o.hints) if (looksPlural(h) || said.has(plural(h))) if (said.has(h) || said.has(plural(h)) || said.has(singular(h))) vote(h, said.has(looksPlural(h) ? h : plural(h)) ? 2 : 1, 'markup');
  const best = [...score.entries()].sort((a, b) => b[1].n - a[1].n);
  if (!best.length) return null;
  const [many, { n, from }] = best[0];
  // Two different words with equal support means CUT does not know.
  const tie = best[1] && best[1][1].n === n;
  return { many, one: singular(many), from, sure: n >= 2 && !tie };
}

/** Wording that can only mean an empty result, unlike "No errors". */
export const saysNoneLeft = (text: string): boolean => /\b(no (match|matches|results?|overlap|options?|solutions?)|nothing (found|works|fits|matches)|none (of|left|works?|match(es)?))\b/i.test(text);

/** How many a sentence says there are: "Only 1 dish works" → 1, "No dates match" → 0, "3 of 8" → 3. Null when it does not say. */
export function statedCount(text: string, noun?: Noun | null): number | null {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  const value = (w: string) => (/^(no|none|nothing|zero)$/.test(w) ? 0 : /^(a single|single)$/.test(w) ? 1 : parseNumber(w));
  const NUM = '(\\d{1,4}|no|a single|single|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
  if (noun) {
    const forms = [...new Set([noun.many, noun.one])].map((f) => f.replace(/[^a-z-]/g, '')).join('|');
    const m = new RegExp(`\\b${NUM}\\s+(?:[a-z'-]+\\s+){0,2}?(?:${forms})\\b`).exec(t);
    if (m) return value(m[1]);
  }
  const of = /\b(\d{1,4})\s*(?:of|\/|out of)\s*\d{1,4}\b/.exec(t);
  if (of) return Number(of[1]);
  if (/\b(only|just|exactly) (one|1)\b/.test(t)) return 1;
  if (saysNoneLeft(t) || /^(no|none|nothing)\b/.test(t)) return 0;
  const lead = new RegExp(`^(?:only |just |found )?${NUM}\\s+[a-z]`).exec(t);
  return lead ? value(lead[1]) : null;
}

export const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);
export function listWords(items: string[], max = 4): string {
  const a = items.slice(0, max);
  if (items.length > max) return `${a.join(', ')} and ${items.length - max} more`;
  return a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}
export const slug = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
/** "1 dish" / "7 dishes" */
export const countOf = (n: number, noun: Pick<Noun, 'one' | 'many'>): string => `${n} ${n === 1 ? noun.one : noun.many}`;
