/** Turns counts and names into words a person would say. Every number and noun comes in from the evidence; nothing here knows a product. */
import type { CountedSet } from '../evidence.ts';
import { cap, numberWord } from '../words.ts';

/** "six", "24". Small numbers read better as words in a sentence. */
export const say = (n: number): string => (n <= 12 ? numberWord(n) : String(n));
/** "four guests", "one route", "24 options". */
export const many = (n: number, s: CountedSet | null, fallback: [string, string] = ['option', 'options']): string => {
  const [one, more] = s?.sure ? [s.one, s.many] : fallback;
  return `${say(n)} ${n === 1 ? one : more}`;
};
export const Many = (n: number, s: CountedSet | null, fallback?: [string, string]): string => cap(many(n, s, fallback));
export const oneOf = (s: CountedSet | null, fallback = 'option'): string => (s?.sure ? s.one : fallback);
export const allOf = (s: CountedSet | null, fallback = 'options'): string => (s?.sure ? s.many : fallback);

/** "an evening", "a route", "an Olga". */
export const aOr = (w: string): string => `${/^(?:[aeio]|u(?!ni|se|sa))/i.test(w) ? 'an' : 'a'} ${w}`;
/** What kind of thing the options are, for the closing remark only. */
type Domain = 'time' | 'food' | 'place' | 'watch' | 'other';
const DOMAIN: [Domain, RegExp][] = [
  ['time', /^(weekend|date|day|slot|evening|night|morning|afternoon|time|hour|week|month|session|meeting|appointment)$/],
  ['food', /^(dish|meal|recipe|restaurant|dinner|lunch|breakfast|snack|cuisine|menu|dessert|pizza)$/],
  ['place', /^(place|city|town|destination|hotel|route|walk|hike|trail|venue|flight|campsite|beach|park|cafe|bar|room)$/],
  ['watch', /^(movie|film|show|game|book|album|song|podcast|episode)$/],
];
const domainOf = (s: CountedSet | null): Domain => (s?.sure ? DOMAIN.find(([, re]) => re.test(s.one))?.[0] ?? 'other' : 'other');

/** "Harbour", "Harbour and Old town". Long names are left on screen instead of being said. */
export function namesOf(names: string[], max = 3): string | null {
  if (!names.length || names.length > max || names.some((n) => n.length > 28)) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
/** The closing remark. It comments on the outcome and never adds to it. */
export function signOff(left: number, options: CountedSet | null, people: boolean): string {
  const d = domainOf(options);
  if (left === 1) return d === 'time' || d === 'place' ? "Okay, who's booking it?" : d === 'food' ? "Okay, who's cooking?" : d === 'watch' ? "Okay, who's bringing snacks?" : 'Okay. That one, then.';
  if (left === 0) return people ? (d === 'time' ? 'Back to the group chat.' : 'So, who gives in?') : 'So something has to go.';
  return people ? 'Now they only have to agree.' : 'Now you only have to pick.';
}
/** What one does with the option that is left. */
export const useOf = (options: CountedSet | null): string => ({ time: 'book', place: 'book', food: 'cook', watch: 'put on', other: 'pick' })[domainOf(options)];
/** Sentence case, a full stop unless it already ends in one. */
export const sentence = (s: string): string => { const t = cap(s.replace(/\s+/g, ' ').trim()); return /[.!?…]["”’]?$/.test(t) ? t : `${t}.`; };
export const bare = (s: string): string => s.replace(/[.]+$/, '');
export const quoted = (s: string): string => `“${s.trim().replace(/^["“']+|["”']+$/g, '')}”`;
/** The product's short name: titles often carry a tagline or an address after the name. */
export const shortName = (name: string): string => name.split(/\s*(?:[|·:]|[–—]|, | - )\s*/)[0].trim() || name.trim();
