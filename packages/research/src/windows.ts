/** Comparing the last seven days with the seven before. A direction is only named when the data can carry it. */
import type { Trend } from '@cut/core';
import { count } from './text.ts';

/** One day of data. `of` is how much was looked at that day, when the source is a sample. */
export interface DayValue { day: string; value: number; of: number | null }
export interface Comparison { direction: Trend['direction']; growth: number | null; reason: string; recent: number; previous: number }

const T95 = [0, 12.7, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36]; // two-sided 95% by degrees of freedom

/**
 * `recent[i]` and `previous[i]` must be the same weekday one week apart, which removes the weekly rhythm.
 * Rates are used when `of` is known, so a busier news day does not look like growth.
 */
export function compareWeeks(recent: DayValue[], previous: DayValue[], o: { minimum: number; what: [one: string, many: string] }): Comparison {
  const sum = (d: DayValue[]) => d.reduce((a, x) => a + x.value, 0), a = sum(recent), b = sum(previous);
  const unknown = (reason: string, growth: number | null = null): Comparison => ({ direction: 'unknown', growth, reason, recent: a, previous: b });
  if (recent.length !== previous.length || recent.length < 5) return unknown('The two weeks are not equally covered, so they were not compared.');
  if (!a && !b) return unknown(`No matching ${o.what[1]} in either week.`);
  if (a < o.minimum || b < o.minimum) return unknown(`${a ? `Only ${count(a, ...o.what)}` : `No ${o.what[1]}`} in the last seven days and ${b.toLocaleString('en-US')} in the seven before. That is too few to call a direction.`);
  const rate = (d: DayValue[]) => (d.some((x) => x.of === null) ? sum(d) / d.length : sum(d) / Math.max(1, d.reduce((s, x) => s + x.of!, 0)));
  const r = rate(recent), p = rate(previous), growth = r / p - 1;
  const each = (x: DayValue) => (x.of === null ? x.value : x.value / Math.max(1, x.of));
  const diff = recent.map((x, i) => (each(x) - each(previous[i])) / p), mean = diff.reduce((s, x) => s + x, 0) / diff.length;
  const half = T95[diff.length - 1] * Math.sqrt(diff.reduce((s, x) => s + (x - mean) ** 2, 0) / (diff.length - 1) / diff.length);
  const pct = `${growth >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(growth * 100))}%`;
  if (mean - half > 0 && growth >= 0.15) return { direction: 'rising', growth, reason: `The last seven days are ${pct} on the seven before, more than the usual day-to-day change.`, recent: a, previous: b };
  if (mean + half < 0 && growth <= -0.15) return { direction: 'fading', growth, reason: `The last seven days are ${pct} on the seven before, more than the usual day-to-day change.`, recent: a, previous: b };
  if (mean - half > -0.3 && mean + half < 0.3) return { direction: 'steady', growth, reason: `The last seven days are ${pct} on the seven before, which is close to level.`, recent: a, previous: b };
  return unknown(`The last seven days are ${pct} on the seven before, but single days vary too much to call a direction.`, growth);
}
