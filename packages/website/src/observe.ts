/**
 * Reads what an action did by comparing snapshots: which text changed, and how many of a set of alike things
 * are still in play. Pure, so the judgement calls are testable without a browser.
 */
import type { Box, GroupItem, ItemGroup, PageText, Snapshot } from './types.ts';
import { saysNoneLeft, statedCount, type Noun } from './words.ts';

export interface OutputChange {
  /** Selector-like path of the smallest block that holds the change. */
  region: string;
  before: string; after: string;
  live: boolean; fontSize: number; rect: Box; score: number;
}

const parentOf = (k: string) => (k.includes(' > ') ? k.slice(0, k.lastIndexOf(' > ')) : k);
const inside = (k: string, root: string) => k === root || k.startsWith(`${root} > `) || k.startsWith(`${root} >>> `);
const textIn = (s: Snapshot, root: string) => s.texts.filter((t) => inside(t.k, root) && t.t);
export const regionText = (s: Snapshot, root: string): string => textIn(s, root).map((t) => t.t).join(' ').trim();
const union = (rs: Box[]): Box => { const x = Math.min(...rs.map((r) => r[0])), y = Math.min(...rs.map((r) => r[1])); return [x, y, Math.max(...rs.map((r) => r[0] + r[2])) - x, Math.max(...rs.map((r) => r[1] + r[3])) - y]; };

/** Header rows often include a corner cell that names the rows ("Friends"). It is not one of the options. */
export function normaliseGroups(s: Snapshot): ItemGroup[] {
  return s.groups.map((g) => {
    if (g.kind !== 'list') return g;
    const m = s.groups.find((x) => x.kind === 'matrix' && x.cols >= 3 && g.items.length === x.cols + 1 && x.colLabels.filter(Boolean).length >= x.cols - 1 && x.colLabels.every((c, i) => !c || g.items[i + 1]?.t.startsWith(c.replace(/…$/, ''))));
    return m ? { ...g, items: g.items.slice(1), rows: 1, cols: m.cols } : g;
  });
}
/** What a table calls its rows: the text in the corner cell. */
export function cornerLabel(s: Snapshot, matrix: ItemGroup): string {
  const head = s.groups.find((x) => x.kind === 'list' && x.items.length === matrix.cols + 1 && matrix.colLabels.every((c, i) => !c || x.items[i + 1]?.t.startsWith(c.replace(/…$/, ''))));
  return head?.items[0].t ?? '';
}

/** Text that changed on its own while nobody touched the page: clocks, tickers, rotating quotes. */
export function ambientKeys(a: Snapshot, b: Snapshot): Set<string> {
  const before = new Map(a.texts.map((t) => [t.k, t.t]));
  const out = new Set<string>();
  for (const t of b.texts) if (before.get(t.k) !== t.t) out.add(t.k);
  const after = new Set(b.texts.map((t) => t.k));
  for (const t of a.texts) if (!after.has(t.k)) out.add(t.k);
  return out;
}

/** Blocks whose words changed, most result-like first. `operated` are the keys of the controls that were used. */
export function outputChanges(prev: Snapshot, now: Snapshot, o: { operated?: string[]; ambient?: Set<string> } = {}): OutputChange[] {
  const operated = o.operated ?? [];
  const before = new Map(prev.texts.map((t) => [t.k, t])), after = new Map(now.texts.map((t) => [t.k, t]));
  const changed = new Map<string, PageText>();
  for (const [k, t] of after) if (before.get(k)?.t !== t.t) changed.set(k, t);
  for (const [k, t] of before) if (!after.has(k)) changed.set(k, t);
  const itemKeys = now.groups.concat(prev.groups).filter((g) => g.items.length > 5 || g.kind === 'matrix').map((g) => g.container);
  const regions = new Map<string, PageText[]>();
  for (const [k, t] of changed) {
    if (o.ambient?.has(k) || operated.some((c) => inside(k, c))) continue;
    let region = t.live || k;
    if (!t.live) {
      // Parts of one readout ("72" + "kg") belong together when their parent holds little else.
      const p = parentOf(k);
      const near = Math.max(textIn(now, p).length, textIn(prev, p).length);
      const siblings = [...changed.keys()].filter((x) => parentOf(x) === p).length;
      if (siblings > 1 && near <= 6) region = p;
    }
    regions.set(region, [...(regions.get(region) ?? []), t]);
  }
  const out: OutputChange[] = [];
  for (const [region, parts] of regions) {
    const b = regionText(prev, region), a = regionText(now, region);
    if (a === b) continue;
    const live = parts.some((p) => p.live !== ''), field = parts.some((p) => p.field);
    const inList = itemKeys.some((k) => inside(region, k));
    const rects = parts.filter((p) => after.has(p.k)).map((p) => p.r);
    const fontSize = Math.max(...parts.map((p) => p.fs));
    const score = (live ? 3 : 0) + (/\d/.test(a) ? 1.2 : 0) + Math.min(2, fontSize / 20) + (a && a.length <= 90 ? 1 : a.length > 260 ? -1.5 : 0) + (a ? 0 : -1.5) + (field ? 0.3 : 0) - (inList ? 2.5 : 0);
    out.push({ region, before: b, after: a, live, fontSize, rect: rects.length ? union(rects) : parts[0].r, score: Math.round(score * 100) / 100 });
  }
  return out.sort((x, y) => y.score - x.score);
}

// ───────────────────────────── how many are left ─────────────────────────────

const GOOD = /(^|[\s_-])(ok|good|available|match|matches|matched|best|free|yes|active|win|winner|open|possible|fits?|works|valid|common|overlap|success|highlight(ed)?|selected|chosen|on|hit)($|[\s_-])/i;
const BAD = /(^|[\s_-])(bad|busy|no|conflict|unavailable|blocked|out|off|disabled|dim(med)?|muted|taken|invalid|excluded|eliminated|crossed|fail(ed)?|impossible|hidden|closed|clash)($|[\s_-])/i;

const colourOf = (sig: string): [number, number, number] | null => { const m = /^rgba?\((\d+),(\d+),(\d+)/.exec(sig.split('|')[0]); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
/** Green reads as yes and red as no, but only as a weak hint next to stronger signs. */
function hueHint(sig: string): number {
  const c = colourOf(sig);
  if (!c) return 0;
  const [r, g, b] = c, d = Math.max(r, g, b) - Math.min(r, g, b);
  if (d < 40) return 0;
  if (g === Math.max(r, g, b) && g - r > 20) return 0.25;
  if (r === Math.max(r, g, b) && r - g > 60 && b < r - 40) return -0.25;
  return 0;
}

/** Above zero: the item was singled out. Below: it was ruled out. Zero: it looks as it did at the start. */
export function polarity(start: GroupItem | undefined, now: GroupItem): number {
  if (start && start.sig === now.sig) return 0;
  const f = now.flags, was = start?.flags;
  let p = 0;
  if (f.disabled && !was?.disabled) p -= 1;
  if (f.struck && !was?.struck) p -= 1;
  if (f.dim && !was?.dim) p -= 0.8;
  if (was && ((was.disabled && !f.disabled) || (was.dim && !f.dim))) p += 0.6;
  const added = now.cls.split(/\s+/).filter((c) => !start?.cls.split(/\s+/).includes(c)).join(' ');
  if (GOOD.test(added)) p += 0.7;
  if (BAD.test(added)) p -= 0.7;
  p += hueHint(now.sig) - (start ? hueHint(start.sig) : 0);
  if (start) p += Math.max(-0.6, Math.min(0.6, (now.emph - start.emph) * 1.5));
  return Math.abs(p) < 0.12 ? 0 : p;
}

export interface Remaining {
  key: string; sel: string; label: string;
  /** How the page shows it: others disappear, others are ruled out, the ones left are marked, or whole columns are marked. */
  how: 'filtered' | 'ruled-out' | 'marked' | 'columns';
  total: number; left: number;
  /** What the ones still in play say, and where they are. */
  names: string[]; keys: string[];
  /** Number of items in each distinct look, largest first. */
  states: number[];
}

/** How many items of one group are still in play, compared with the page before anything was done. */
export function remainingIn(start: ItemGroup, now: ItemGroup): Remaining | null {
  const base = { key: now.key, sel: now.sel, label: now.label };
  if (now.kind === 'matrix') return markedColumns(start, now);
  const total = start.items.length;
  if (total < 3) return null;
  const same = start.items.length === now.items.length && start.items.every((i, n) => i.name === now.items[n].name);
  if (!same) {
    // Only a filter when what is shown is a part of what was there. Anything else is a new list.
    const had = new Set(start.items.map((i) => i.t || i.name));
    if (now.items.some((i) => !had.has(i.t || i.name)) || now.items.length > total) return null;
    return { ...base, how: 'filtered', total, left: now.items.length, names: now.items.map((i) => i.name), keys: now.items.map((i) => i.k), states: [now.items.length] };
  }
  const p = now.items.map((i, n) => polarity(start.items[n], i));
  const looks = new Map<string, number>();
  for (const i of now.items) looks.set(i.sig, (looks.get(i.sig) ?? 0) + 1);
  const states = [...looks.values()].sort((a, b) => b - a);
  const out = p.filter((v) => v < 0).length, on = p.filter((v) => v > 0).length;
  if (!out && !on) return null;
  const pick = (test: (v: number) => boolean) => now.items.filter((_, n) => test(p[n]));
  const left = out ? pick((v) => v >= 0) : pick((v) => v > 0);
  return { ...base, how: out ? 'ruled-out' : 'marked', total, left: left.length, names: left.map((i) => i.name), keys: left.map((i) => i.k), states };
}

/** For grids that mark the answer inside the cells: a look that appeared, fills whole columns and is found nowhere else. */
function markedColumns(start: ItemGroup, now: ItemGroup): Remaining | null {
  if (now.rows < 2 || now.cols < 3) return null;
  const old = new Set(start.items.map((i) => i.sig));
  const bySig = new Map<string, GroupItem[]>();
  for (const i of now.items) if (!old.has(i.sig)) bySig.set(i.sig, [...(bySig.get(i.sig) ?? []), i]);
  let best: { cols: number[]; emph: number } | null = null;
  for (const [sig, items] of bySig) {
    const cols = [...new Set(items.map((i) => i.col!))];
    const full = cols.every((c) => now.items.filter((i) => i.col === c).every((i) => i.sig === sig));
    if (!full || cols.length >= now.cols) continue;
    const emph = items.reduce((n, i) => n + i.emph, 0) / items.length;
    if (!best || emph > best.emph) best = { cols, emph };
  }
  if (!best) return null;
  const names = best.cols.map((c) => now.colLabels[c] || `column ${c + 1}`);
  return { key: now.key, sel: now.sel, label: now.label, how: 'columns', total: now.cols, left: best.cols.length, names, keys: best.cols.flatMap((c) => now.items.filter((i) => i.col === c).map((i) => i.k)), states: [...bySig.values()].map((v) => v.length).sort((a, b) => b - a) };
}

export type OutcomeType = 'one' | 'none' | 'several' | 'value' | 'changed' | 'nothing';
export interface Outcome {
  type: OutcomeType;
  /** Words on the page that state the result, before and after. */
  text: string; before: string; region: string; live: boolean;
  /** Set when CUT counted the items itself. */
  counted?: { left: number; of: number; names: string[]; key: string; sel: string; keys: string[]; how: Remaining['how'] };
  /** What the page's sentence says the number is, if it says one. */
  stated: number | null;
  /** False when the page's words and the counted items disagree; no count may be claimed then. */
  consistent: boolean;
}

const typeFor = (n: number): OutcomeType => (n === 0 ? 'none' : n === 1 ? 'one' : 'several');

/**
 * Picks the groups that can be the answer. Several things react when a switch is flipped, and most only mirror the switches:
 * the rows that were turned on, the cells of one person. What answers is a group that gets smaller as more is asked of it.
 * `series` holds, per step, how many were left in that group; `all` means every step added a condition.
 */
export function answering(remaining: Remaining[], series: (key: string) => (number | null)[], all: boolean): Remaining[] {
  const scored = remaining.flatMap((r) => {
    const s = series(r.key).map((n) => n ?? r.total);
    const drops = s.filter((n, i) => i > 0 && n < s[i - 1]).length, rises = s.filter((n, i) => i > 0 && n > s[i - 1]).length;
    if (all && s.length > 1 && (rises > 0 || drops === 0)) return [];
    if (!all && s.length > 1 && drops + rises === 0) return [];
    return [{ r, points: drops + rises + (r.names.some(Boolean) ? 0.5 : 0) - (r.how === 'columns' ? 0.25 : 0) }];
  });
  return scored.sort((a, b) => b.points - a.points || b.r.total - a.r.total).map((x) => x.r);
}

/** What the action led to, judged from the counted items first and the page's own sentence second. `remaining` has the likeliest group first. */
export function judgeOutcome(outputs: OutputChange[], remaining: Remaining[], nounOf: (key: string) => Noun | null): Outcome {
  const top = outputs.find((o) => o.after) ?? outputs[0];
  const words = { text: top?.after ?? '', before: top?.before ?? '', region: top?.region ?? '', live: top?.live ?? false };
  const says = (r: Remaining | undefined) => (words.text ? statedCount(words.text, r ? nounOf(r.key) : null) : null);
  // When several groups react (header and cells), the one that agrees with the page's own words is the one it is about.
  const r = remaining.find((x) => x.left === says(x)) ?? remaining[0];
  const stated = says(r);
  if (r && r.left < r.total || r && stated === r.left) {
    const consistent = stated === null || stated === r.left;
    return { ...words, type: consistent ? typeFor(r.left) : 'changed', counted: { left: r.left, of: r.total, names: r.names, key: r.key, sel: r.sel, keys: r.keys, how: r.how }, stated, consistent };
  }
  if (!words.text && !outputs.length) return { ...words, type: 'nothing', stated: null, consistent: true };
  if (saysNoneLeft(words.text)) return { ...words, type: 'none', stated, consistent: true };
  return { ...words, type: /\d/.test(words.text) ? 'value' : 'changed', stated, consistent: true };
}
