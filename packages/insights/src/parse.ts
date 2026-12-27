/** Reading spreadsheets and pasted text from anywhere. Nothing here interprets the text beyond its shape. */
import type { Problem } from './types.ts';

const MAX_BYTES = 20 * 1024 * 1024, MAX_ROWS = 50_000, MAX_CELL = 4000;

/** Excel's "Unicode text" is UTF-16; everything else is read as UTF-8. */
export function decodeBytes(b: Uint8Array): string {
  if (b.length > MAX_BYTES) throw new Error('This file is larger than 20 MB. Export a shorter period and try again.');
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(enc).decode(b);
}
/** Removes the byte-order mark and invisible control characters, and settles line endings. */
export const cleanText = (s: string): string => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');

function split(text: string, d: string, limit = Infinity): { rows: { line: number; cells: string[] }[]; openQuote: number | null } {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cur = '', quoted = false, line = 1, start = 1, openedAt = 0;
  const endRow = () => { cells.push(cur); if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim().slice(0, MAX_CELL)) }); cells = []; cur = ''; };
  for (let i = 0; i < text.length && rows.length < limit; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c;
    } else if (c === '"' && !cur.trim()) { quoted = true; cur = ''; openedAt = line; }
    else if (c === d) { cells.push(cur); cur = ''; }
    else if (c === '\n') { endRow(); start = line; }
    else cur += c;
  }
  if (rows.length < limit && (cur || cells.length)) endRow();
  return { rows, openQuote: quoted ? openedAt : null };
}

/** Headings hold no decimal commas, so a separator that is missing from the first line is probably part of the numbers. */
export function detectDelimiter(text: string): string | null {
  let best: string | null = null, bestScore = 0;
  for (const d of ['\t', ',', ';', '|']) {
    const rows = split(text, d, 25).rows;
    const w = rows.map((r) => r.cells.length).sort((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 1;
    if (w < 2) continue;
    const score = (rows.filter((r) => r.cells.length === w).length / rows.length) * Math.min(w, 12) * (rows[0].cells.length === w ? 1 : 0.5);
    if (score > bestScore + 1e-9) { bestScore = score; best = d; }
  }
  return best;
}

export interface Table { delimiter: string; rows: { line: number; cells: string[] }[]; problems: Problem[] }
export function parseDelimited(text: string, delimiter?: string): Table {
  if (text.length > MAX_BYTES) throw new Error('This file is larger than 20 MB. Export a shorter period and try again.');
  const src = cleanText(text), d = delimiter ?? detectDelimiter(src) ?? ',', problems: Problem[] = [];
  let { rows, openQuote } = split(src, d);
  if (openQuote !== null) problems.push({ level: 'error', row: openQuote, message: `A quotation mark opened on line ${openQuote} is never closed, so everything after it was read as one cell. Fix the file and import it again.` });
  if (rows.length > MAX_ROWS) { problems.push({ level: 'warn', message: `Only the first ${MAX_ROWS.toLocaleString('en')} rows were read.` }); rows = rows.slice(0, MAX_ROWS); }
  return { delimiter: d, rows, problems };
}

export const isMissing = (s: string): boolean => /^(|-+|–|—|n\/?a|null|none|nil|unknown|not available|undefined|nan|#n\/a|\?)$/i.test(s.trim());

export type Decimal = '.' | ',';
const NUM = /^[+-]?[\d.,'’\s\u00a0\u202f]*\d[\d.,'’\s\u00a0\u202f]*$/;
/** Which mark a file uses for decimals, judged from cells that can only be read one way. */
export function detectDecimal(cells: string[], delimiter?: string): { decimal: Decimal; certain: boolean; conflict: boolean } {
  let dot = 0, comma = 0;
  for (const raw of cells) {
    const s = raw.replace(/[%\s\u00a0\u202f'’]|[kmb]$/gi, '');
    if (!/^[+-]?[\d.,]+$/.test(s)) continue;
    const d = s.lastIndexOf('.'), c = s.lastIndexOf(',');
    if (d >= 0 && c >= 0) { if (d > c) dot++; else comma++; continue; }
    const mark = d >= 0 ? '.' : c >= 0 ? ',' : '';
    if (!mark) continue;
    const parts = s.split(mark);
    const groups = parts.slice(1).every((p) => p.length === 3) && /^[+-]?[1-9]\d{0,2}$/.test(parts[0]);
    if (parts.length > 2 && groups) { if (mark === '.') comma++; else dot++; }
    else if (parts.length === 2 && !groups) { if (mark === '.') dot++; else comma++; }
  }
  if (dot && comma) return { decimal: dot >= comma ? '.' : ',', certain: false, conflict: true };
  if (dot || comma) return { decimal: dot ? '.' : ',', certain: true, conflict: false };
  return { decimal: delimiter === ';' ? ',' : '.', certain: false, conflict: false };
}

export interface Num { value: number; percent: boolean; rounded: boolean; ambiguous: boolean }
/** Reads one number. Returns null for anything that is not clearly a number, including "<1". */
export function parseNumber(raw: string, decimal: Decimal, o: { count?: boolean; certain?: boolean } = {}): Num | null {
  if (raw.length > 60) return null;
  let s = raw.trim().replace(/−/g, '-');
  const percent = /%\s*$/.test(s);
  s = s.replace(/%\s*$/, '').trim();
  const suffix = /\s*([kmb])$/i.exec(s)?.[1]?.toLowerCase();
  if (suffix) s = s.replace(/\s*[kmb]$/i, '');
  if (!NUM.test(s)) return null;
  s = s.replace(/['’\s\u00a0\u202f]/g, '');
  const thousands = decimal === '.' ? ',' : '.';
  const three = new RegExp(`^[+-]?\\d{1,3}(\\${thousands}\\d{3})+$`), dec3 = new RegExp(`^[+-]?\\d{1,3}\\${decimal}\\d{3}$`);
  let ambiguous = false;
  // "1.234" in a column of counts can only be 1234, whatever the rest of the file uses.
  if (o.count && !suffix && dec3.test(s)) { ambiguous = true; s = s.replace(decimal, ''); }
  else {
    if (!o.certain && three.test(s) && (s.match(/[.,]/g) ?? []).length === 1 && !o.count) ambiguous = true;
    const [whole, ...rest] = s.split(decimal);
    if (rest.length > 1) return null;
    if (whole.includes(thousands) && !three.test(whole)) return null;
    if (rest[0]?.includes(thousands)) return null;
    s = whole.replaceAll(thousands, '') + (rest.length ? `.${rest[0]}` : '');
  }
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return { value: suffix ? Math.round(v * { k: 1e3, m: 1e6, b: 1e9 }[suffix]! * 1000) / 1000 : v, percent, rounded: Boolean(suffix), ambiguous };
}

/** Seconds from "0:07", "1:02:03", "7s", "1m 5s", "PT1M5S" or a plain number in `unit`. */
export function parseDuration(raw: string, decimal: Decimal = '.', unit: 'seconds' | 'minutes' | 'hours' = 'seconds'): number | null {
  if (raw.length > 60) return null;
  const s = raw.trim().toLowerCase();
  const clock = /^(?:(\d+):)?(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(s);
  if (clock) {
    const [, h, m, sec, ms] = clock;
    if (Number(sec) > 59 || (h && Number(m) > 59)) return null;
    return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(sec) + (ms ? Number(`0.${ms}`) : 0);
  }
  const words = /^(?:pt)?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hours?)\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:m|min|mins|minutes?)\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:s|sec|secs|seconds?))?$/.exec(s);
  if (words && (words[1] || words[2] || words[3])) { const n = (x?: string) => Number((x ?? '0').replace(',', '.')); return n(words[1]) * 3600 + n(words[2]) * 60 + n(words[3]); }
  const n = parseNumber(s, decimal);
  if (!n || n.percent || n.value < 0) return null;
  return n.value * { seconds: 1, minutes: 60, hours: 3600 }[unit];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export type DateOrder = 'dmy' | 'mdy';
/** Works out whether 03/04 means March or April from the other dates in the column. Null when nothing settles it. */
export function detectDateOrder(cells: string[]): DateOrder | null {
  let dmy = false, mdy = false;
  for (const c of cells) {
    const m = /^(\d{1,2})([/.-])(\d{1,2})\2\d{2,4}/.exec(c.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dmy = true; else if (Number(m[3]) > 12) mdy = true; else if (m[2] === '.') dmy = true;
  }
  return dmy === mdy ? null : dmy ? 'dmy' : 'mdy';
}

/** Milliseconds for a wall-clock time in a named zone, or in this computer's zone when none is given. */
function wallClock(y: number, mo: number, d: number, h: number, mi: number, s: number, zone?: string): number {
  if (!zone) return new Date(y, mo - 1, d, h, mi, s).getTime();
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
  };
  return utc - offset(utc - offset(utc));
}

export type ParsedDate = { iso: string; precision: 'time' | 'day' } | { ambiguous: true } | null;
export function parseDate(raw: string, order: DateOrder | null, zone?: string): ParsedDate {
  const s = raw.trim().slice(0, 60);
  let y = 0, mo = 0, d = 0, rest = '';
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/.exec(s);
  if (m) { [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]; rest = m[4]; }
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(.*)$/.exec(s))) {
    const a = Number(m[1]), b = Number(m[2]);
    const o = a > 12 ? 'dmy' : b > 12 ? 'mdy' : a === b ? 'dmy' : order;
    if (!o) return { ambiguous: true };
    [d, mo] = o === 'dmy' ? [a, b] : [b, a];
    y = Number(m[3]) + (m[3].length === 2 ? 2000 : 0); rest = m[4];
  } else if ((m = /^(?:[a-z]{3,9},?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(.*)$/i.exec(s))) { mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1; d = Number(m[2]); y = Number(m[3]); rest = m[4]; }
  else if ((m = /^(?:[a-z]{3,9},?\s+)?(\d{1,2})(?:st|nd|rd|th)?\.?\s+([a-z]{3,9})\.?,?\s+(\d{4})(.*)$/i.exec(s))) { d = Number(m[1]); mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; y = Number(m[3]); rest = m[4]; }
  else return null;
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || y < 2000 || y > 2100) return null;
  const t = /^[T,\s]*(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(z|utc|gmt|[+-]\d{2}:?\d{2})?$/i.exec(rest.trim() ? rest : '');
  if (!rest.trim()) return { iso: new Date(wallClock(y, mo, d, 12, 0, 0, zone)).toISOString(), precision: 'day' };
  if (!t) return null;
  let h = Number(t[1]);
  if (t[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/pm/i.test(t[4]) ? 12 : 0); }
  if (h > 23 || Number(t[2]) > 59) return null;
  const sec = Number(t[3] ?? 0);
  if (t[5]) {
    const off = /^[+-]/.test(t[5]) ? (t[5][0] === '-' ? -1 : 1) * (Number(t[5].slice(1, 3)) * 60 + Number(t[5].slice(-2))) : 0;
    return { iso: new Date(Date.UTC(y, mo - 1, d, h, Number(t[2]), sec) - off * 60_000).toISOString(), precision: 'time' };
  }
  return { iso: new Date(wallClock(y, mo, d, h, Number(t[2]), sec, zone)).toISOString(), precision: 'time' };
}
