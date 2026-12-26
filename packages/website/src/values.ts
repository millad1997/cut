/** Picks something sensible to type, using only what the page says about the field. Never personal details. */
import type { PageControl, Snapshot } from './types.ts';
import { normaliseGroups } from './observe.ts';

const TYPICAL: [RegExp, number, number][] = [
  [/°\s*f|fahrenheit/i, 350, 425], [/°\s*c|celsius/i, 180, 220], [/loan|mortgage|principal|house price|home price/i, 250000, 400000], [/salary|income/i, 48000, 62000],
  [/interest|percent|%|rate/i, 5, 8], [/tip/i, 15, 20], [/bill|total|amount|price|cost|budget|spend|[$€£]/i, 84, 120], [/people|guests|persons|servings|portions|players|friends/i, 4, 6],
  [/\bage\b|years old/i, 34, 52], [/height|\bcm\b/i, 175, 162], [/\blbs?\b|pounds/i, 160, 185], [/weight|\bkg\b/i, 72, 85], [/miles|\bkm\b|distance/i, 12, 26], [/year/i, 2020, 2012],
  [/hour|\bhrs?\b/i, 3, 8], [/minute|\bmins?\b/i, 45, 20], [/day/i, 10, 21], [/words/i, 1200, 3000], [/width|length|size|\bm\b/i, 40, 65],
];

const decimals = (step: number) => { const s = String(step); return s.includes('.') ? s.split('.')[1].length : 0; };
function fit(v: number, c: PageControl): number {
  const lo = c.min === '' ? -Infinity : Number(c.min), hi = c.max === '' ? Infinity : Number(c.max), step = Number(c.step) || (c.type === 'range' ? 1 : 0);
  let x = Math.min(hi, Math.max(lo, v));
  if (step) { const base = Number.isFinite(lo) ? lo : 0; x = Number((base + Math.round((x - base) / step) * step).toFixed(decimals(step))); }
  return Math.min(hi, Math.max(lo, x));
}

/** Two different sensible numbers for a field: the first to show, the second to compare. */
export function numbersFor(c: PageControl): [string, string] {
  const about = `${c.name} ${c.placeholder} ${c.inputName}`;
  const hint = /-?\d+(?:\.\d+)?/.exec(c.placeholder.replace(/,/g, ''));
  const known = TYPICAL.find(([re]) => re.test(about));
  const now = parseFloat(c.value);
  let a: number, b: number;
  if (hint) { a = Number(hint[0]); b = a === 0 ? 10 : a * 1.5; }
  else if (Number.isFinite(now) && now !== 0) { a = now >= 20 ? now * 1.5 : now * 2; b = now >= 20 ? now * 0.6 : now * 3; }
  else if (known) [, a, b] = known;
  else if (c.min !== '' && c.max !== '') { const lo = Number(c.min), hi = Number(c.max); a = lo + (hi - lo) * 0.6; b = lo + (hi - lo) * 0.25; }
  else { a = 12; b = 30; }
  // Typing the value that is already there would show nothing.
  if (Number.isInteger(now) || !hint) { a = Math.round(a); b = Math.round(b); }
  let x = fit(a, c);
  let y = fit(b, c);
  if (x === now) x = y;
  if (y === x) y = fit(x * 1.4 + 1, c);
  if (y === x) y = fit(x * 0.6, c);
  // "2.40" stays "2.40": a price typed as "2.4" looks wrong on screen.
  const places = hint?.[0].includes('.') ? hint[0].split('.')[1].length : 0;
  return places ? [x.toFixed(places), y.toFixed(places)] : [String(x), String(y)];
}
/** Text fields that want a number say so through their example or input pattern. */
export const wantsNumber = (c: PageControl): boolean => /^(e\.?g\.?|for example)?[\s:,]*[$€£]?\s*-?\d[\d.,]*\s*%?$/i.test(c.placeholder) || /^\[0-9\]|\\d/.test(c.pattern);

/** Slider positions well apart from where it stands. */
export function slidesFor(c: PageControl): [string, string] {
  const lo = c.min === '' ? 0 : Number(c.min), hi = c.max === '' ? 100 : Number(c.max), now = Number(c.value);
  const high = lo + (hi - lo) * 0.8, low = lo + (hi - lo) * 0.25;
  const [a, b] = Math.abs(now - high) > Math.abs(now - low) ? [high, low] : [low, high];
  return [String(fit(a, c)), String(fit(b, c))];
}

const isSearch = (c: PageControl) => c.role === 'searchbox' || c.type === 'search' || /search|filter|find|look ?up/i.test(`${c.name} ${c.placeholder}`);

/** Words for a text field. For a search box: a word that some, but not all, listed things contain. */
export function wordsFor(c: PageControl, s: Snapshot, about: { description: string; heading: string }): string[] {
  const hint = c.placeholder.replace(/^(e\.?g\.?|for example|try|such as|type|enter|search( for)?( \w+)?)[\s:,]*/i, '').replace(/^.*\b(e\.g\.|like|such as|try)\s+/i, '').replace(/[….]+$/, '').replace(/^["“']|["”']$/g, '').trim();
  if (isSearch(c)) {
    const lists = normaliseGroups(s).filter((g) => g.items.length >= 4 && g.items.some((i) => i.t)).sort((x, y) => y.items.length - x.items.length);
    for (const g of lists) {
      const count = new Map<string, number>();
      for (const i of g.items) for (const w of new Set(i.t.toLowerCase().match(/\p{L}{3,}/gu) ?? [])) count.set(w, (count.get(w) ?? 0) + 1);
      const some = [...count.entries()].filter(([, n]) => n < g.items.length * 0.6);
      const first = some.find(([w]) => w === hint.toLowerCase())?.[0];
      const ranked = some.filter(([, n]) => n >= 2 && n <= g.items.length * 0.4).sort((x, y) => x[1] - y[1]).map(([w]) => w);
      const single = some.filter(([, n]) => n === 1).map(([w]) => w);
      const picks = [...new Set([first, ...ranked, ...single].filter((w): w is string => Boolean(w)))];
      // One word only: a second might match nothing and end the shot on an empty list.
      if (picks.length) return picks.slice(0, 1);
    }
  }
  if (c.list.length) return c.list.slice(0, 2);
  if (hint && hint.length <= 80 && !/^(search|enter|type|your|add|write)\b/i.test(hint)) return [hint];
  // Otherwise borrow the page's own words rather than inventing any.
  const words = c.tag === 'textarea' ? about.description || about.heading : about.heading.split(/\s+/).slice(0, 3).join(' ');
  return words ? [words.slice(0, 120)] : [];
}

/** A date inside the field's limits, counted from the page's own "today". */
export function dateFor(c: PageControl, today: number): string {
  const d = new Date(today + 14 * 86_400_000), p = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const v = c.type === 'time' ? '18:30' : c.type === 'month' ? day.slice(0, 7) : c.type === 'datetime-local' ? `${day}T18:30` : day;
  if (c.min && v < c.min) return c.min;
  if (c.max && v > c.max) return c.max;
  return v;
}
