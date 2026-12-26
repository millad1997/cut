/** Reads spreadsheets of insights as people actually export them. A blank cell stays unknown; it is never read as zero. */
import type { Observation } from '@cut/core';
import { hashString } from '@cut/core';
import { platformIn } from './providers/pages.ts';
import type { Signal } from './types.ts';
import { cleanText, count, DAY_MS, findDate, isoDay, looksLikeInstruction, machineDate } from './text.ts';
import { compareWeeks, type DayValue } from './windows.ts';

export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, ''), head = s.split(/\r?\n/, 8).join('\n');
  const delim = [',', ';', '\t'].map((d) => [d, head.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

/** "1.2M", "12,345", "3.4%", "0:07". Null when the cell holds no figure. `comma` means the file writes decimals with a comma. */
export function readNumber(raw: string, comma = false): { value: number; unit: string } | null {
  let s = raw.trim().replace(/[\s\u00a0\u202f]/g, '');
  const time = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/);
  if (time) return { value: +(time[1] ?? 0) * 3600 + +time[2] * 60 + +time[3], unit: 'seconds' };
  s = comma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,(?=\d{3}(\D|$))/g, '');
  const m = s.match(/^([+-]?)[£$€]?(\d+(?:\.\d+)?)([kmb]?)(%|s|sec|seconds)?$/i);
  if (!m) return null;
  const value = Number(`${m[1]}${m[2]}`) * ({ '': 1, k: 1e3, m: 1e6, b: 1e9 }[m[3].toLowerCase()] ?? 1);
  return { value: Math.round(value * 1e4) / 1e4, unit: m[4] === '%' ? '%' : m[4] ? 'seconds' : '' };
}
/** 12/25/2026 can only be read one way; 05/06/2026 cannot, so it stays unknown. */
export function readDate(raw: string, now: Date): string | null {
  const d = findDate(raw, now)?.iso; if (d) return `${d}T00:00:00.000Z`;
  const m = raw.match(/^(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/);
  if (m) { const a = +m[1], b = +m[2]; return a > 12 && b <= 12 ? readDate(`${m[3]}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`, now) : b > 12 && a <= 12 ? readDate(`${m[3]}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`, now) : a === b ? readDate(`${m[3]}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`, now) : null; }
  return /[a-z]{3}|T\d\d:/i.test(raw) && /20\d\d/.test(raw) ? machineDate(raw, now) : null;
}

const COLUMN: [keyof Fields, RegExp][] = [
  ['url', /\b(url|link|permalink)\b/], ['date', /\b(date|published|posted|publish time|created|day|week|month|time)$/], ['paid', /\b(paid|sponsor\w*|promoted|organic)\b/], ['creator', /\b(creator|author|account|channel|handle|username)\b/],
  ['platform', /\b(platform|network)\b/], ['market', /\b(country|region|market|location)\b/], ['niche', /\b(industry|niche|category)\b/], ['period', /\b(period|time ?frame|date range|window)\b/],
  ['title', /\b(title|post|video|reel|caption|hashtag|name|topic|keyword|search terms?|phrase|query|sound|song|content|description)\b/],
];
interface Fields { url?: number; date?: number; paid?: number; creator?: number; platform?: number; market?: number; niche?: number; period?: number; title?: number }

export interface CsvResult { observations: Observation[]; signals: Signal[]; notes: string[] }
export function importCsv(text: string, o: { now: Date; platform: Observation['platform'] | null; market?: string | null }): CsvResult {
  if (text.length > 5_000_000) throw new Error('This file is too large to read as a table of insights. Export a shorter period.');
  const rows = parseCsv(text), notes: string[] = [];
  // Exports often start with a few title lines. The header is the first row with two or more filled cells that are not figures.
  const at = rows.findIndex((r) => r.filter(Boolean).length > 1 && r.filter(Boolean).every((c) => !readNumber(c)));
  if (at < 0 || rows.length < at + 2) throw new Error('No table was found in this file. The first row needs column names, such as title, date, views.');
  const header = rows[at], body = rows.slice(at + 1), comma = rows.slice(at).some((r) => r.some((c) => /^\d{1,3}(\.\d{3})*,\d{1,2}%?$/.test(c))) && text.includes(';');
  const f: Fields = {};
  header.forEach((h, i) => { const n = h.toLowerCase().replace(/[_-]/g, ' ').trim(); for (const [k, re] of COLUMN) if (f[k] === undefined && re.test(n) && !(k === 'title' && /\b(views?|likes?|shares?|saves?|count|total|number|posts)\b/.test(n))) { f[k] = i; break; } });
  const used = new Set(Object.values(f)), measures = header.map((h, i) => ({ h: cleanText(h, 80), i })).filter(({ h, i }) => h && !used.has(i) && !/\bid\b/i.test(h) && body.some((r) => readNumber(r[i] ?? '', comma)));
  const retrievedAt = o.now.toISOString(), platformName = (o.platform && o.platform !== 'web' ? o.platform : null);

  if (f.title === undefined && f.date !== undefined && body.length >= 5 && measures.length) return timeSeries(body, f.date, measures, { ...o, comma, retrievedAt });
  if (f.title === undefined) throw new Error(`CUT could not tell which column names the post or topic. Rename one column to “title”. Columns found: ${header.map((h) => cleanText(h, 30)).filter(Boolean).slice(0, 12).join(', ')}.`);

  const observations: Observation[] = []; let blank = 0, unclear = 0, dropped = 0;
  for (const r of body.slice(0, 200)) {
    const get = (k: keyof Fields) => (f[k] === undefined ? '' : cleanText(r[f[k]!] ?? '', 300)), title = get('title');
    if (!title) { blank++; continue; }
    if (looksLikeInstruction(r.join(' '))) { dropped++; continue; }
    const date = get('date'), when = date ? readDate(date, o.now) : null; if (date && !when) unclear++;
    const paid = get('paid').toLowerCase(), organicColumn = f.paid !== undefined && /organic/i.test(header[f.paid]) && !/paid/i.test(header[f.paid]), yes = /^(yes|true|1|y)$/.test(paid), no = /^(no|false|0|n)$/.test(paid);
    const platform = (get('platform') ? platformIn(get('platform')) : platformName ?? platformIn(header.join(' '))), url = /^https?:\/\//i.test(get('url')) ? get('url') : null;
    observations.push({
      id: `obs_${hashString(`csv|${r.join('|')}`).slice(0, 12)}`, title: cleanText(title, 160), idea: cleanText(title, 160), platform: platform === 'web' ? 'other' : platform, market: get('market') || o.market || null, niche: get('niche') || null, language: null,
      sourceId: 'import-csv', url, creator: get('creator') || null, publishedAt: when, retrievedAt, period: null, basis: 'inspected', sponsorship: /paid|sponsor|promoted/.test(paid) || (yes && !organicColumn) || (no && organicColumn) ? 'paid' : /organic/.test(paid) || (yes && organicColumn) ? 'organic' : 'unknown', attributes: {},
      metrics: measures.flatMap(({ h, i }) => { const n = readNumber(r[i] ?? '', comma); return n ? [{ name: h, value: n.value, unit: n.unit }] : []; }), quality: 0.5,
      limitations: ['Figures as you exported them. A total by itself does not show growth.', ...(get('period') ? [`Period stated in the file: ${get('period')}.`] : []), ...(date && !when ? [`The date “${cleanText(date, 30)}” could be read two ways, so it is unknown.`] : [])],
    });
  }
  if (body.length > 200) notes.push(`Only the first 200 of ${body.length.toLocaleString('en-US')} rows were read.`);
  if (blank) notes.push(`${count(blank, 'row')} without a title ${blank === 1 ? 'was' : 'were'} skipped.`);
  if (unclear) notes.push(`${count(unclear, 'date')} could be read two ways and ${unclear === 1 ? 'is' : 'are'} marked unknown.`);
  if (dropped) notes.push(`${count(dropped, 'row')} addressed software instead of describing a post and ${dropped === 1 ? 'was' : 'were'} left out.`);
  return { observations, signals: [], notes };
}

/** One row per day: enough to compare two weeks, for example an export from Google Trends. */
function timeSeries(body: string[][], dateAt: number, measures: { h: string; i: number }[], o: { now: Date; platform: Observation['platform'] | null; comma: boolean; retrievedAt: string }): CsvResult {
  const observations: Observation[] = [], signals: Signal[] = [], platform = o.platform ?? 'search';
  for (const { h, i } of measures.slice(0, 5)) {
    const values = new Map<string, number>(); let missing = 0;
    for (const r of body) { const d = readDate(r[dateAt] ?? '', o.now), n = readNumber(r[i] ?? '', o.comma); if (d && n) values.set(isoDay(d), n.value); else missing++; }
    const dates = [...values.keys()].sort(); if (dates.length < 2) continue;
    const last = Date.parse(dates[dates.length - 1]), week = (from: number): DayValue[] => Array.from({ length: 7 }, (_, k) => isoDay(last - (from + k) * DAY_MS)).filter((d) => values.has(d)).map((d) => ({ day: d, value: values.get(d)!, of: null }));
    const a = week(0), b = week(7), c = compareWeeks(a, b, { minimum: 20, what: ['unit', 'units'] }), id = `obs_${hashString(`series|${h}|${dates[0]}|${last}`).slice(0, 12)}`, old = o.now.getTime() - last > 9 * DAY_MS;
    observations.push({ id, title: `${h}, day by day`, idea: `Interest in ${h}, from your file.`, platform, market: null, niche: null, language: null, sourceId: 'import-csv', url: null, creator: null, publishedAt: null, retrievedAt: o.retrievedAt, period: { from: dates[0], to: dates[dates.length - 1] }, basis: 'inspected', sponsorship: 'unknown', attributes: {}, metrics: [], quality: 0.5, limitations: [...(missing ? [`${count(missing, 'day')} had no readable value and ${missing === 1 ? 'is' : 'are'} left out.`] : []), ...(old ? [`The file ends on ${dates[dates.length - 1]}, so it does not describe the last seven days.`] : [])] });
    const w = (label: string, d: DayValue[], from: number) => ({ label, from: isoDay(last - (from + 6) * DAY_MS), to: isoDay(last - from * DAY_MS), value: d.length === 7 ? d.reduce((s, x) => s + x.value, 0) : null, unit: h, sample: d.length });
    signals.push({ key: `import-${hashString(h).slice(0, 8)}`, name: h, idea: `Interest in ${h}, from your file.`, sourceId: 'import-csv', platform, windows: [w('Last 7 days in the file', a, 0), w('Preceding 7 days in the file', b, 7)], direction: c.direction, growth: c.growth, reason: `${c.reason}${old ? ' The file is not recent, so this describes the past.' : ''}`, popularity: null, creators: null, quality: old ? 0.3 : 0.5, observationIds: [id] });
  }
  if (!signals.length) throw new Error('The dates or figures in this file could not be read.');
  return { observations, signals, notes: [] };
}
