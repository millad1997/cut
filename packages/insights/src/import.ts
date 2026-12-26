/**
 * Bringing numbers in: platform exports, hand-made sheets, pasted text and JSON. Nothing is stored here.
 * `previewImport` shows how every column was read and what is wrong with it; the store commits a preview the user accepted.
 */
import { hashString, type Platform } from '@cut/core';
import { makeMetric, matchMetric, metricDef, normHeader, OTHER } from './metrics.ts';
import { cleanText, detectDateOrder, detectDecimal, detectDelimiter, isMissing, parseDate, parseDelimited, parseDuration, parseNumber, type DateOrder, type Decimal } from './parse.ts';
import { ageOf, type Metric, type Post, type Problem, type Snapshot, type Sponsorship } from './types.ts';

export type DraftPost = Omit<Post, 'id' | 'createdAt' | 'creative'>;
export interface ImportRow { row: number; post: DraftPost; snapshot: Omit<Snapshot, 'id' | 'postId' | 'metrics'>; metrics: Metric[] }
/** `post.url`, `snapshot.takenAt`, `snapshot.hours`, `metric.views`, `metric.other:my column` or `ignore`. */
export type ColumnTarget = string;
export interface Column { header: string; target: ColumnTarget; how: 'recognised' | 'chosen' | 'unknown'; samples: string[]; meaning: string }
export interface ImportOptions {
  text: string;
  /** Shown as the source of every number: a file name, or "Pasted text". */
  name: string;
  format?: 'auto' | 'table' | 'pairs' | 'json';
  /** The user's corrections, by column heading. */
  mapping?: Record<string, ColumnTarget>;
  /** Used where the file says nothing. `postId` attaches everything to one existing post. */
  defaults?: Partial<Pick<DraftPost, 'platform' | 'sponsorship' | 'trial' | 'audience' | 'durationSec' | 'projectId' | 'brand' | 'cutId' | 'url' | 'title' | 'uploadedAt'>> & { takenAt?: string; postId?: string };
  decimal?: Decimal; dateOrder?: DateOrder; percentAs?: 'percent' | 'fraction'; delimiter?: string;
  /** IANA name, for files whose times carry no zone. Defaults to this computer's zone. */
  timeZone?: string;
}
export interface ImportPreview {
  format: 'table' | 'pairs' | 'json'; delimiter: string | null; decimal: Decimal; name: string;
  columns: Column[]; rows: ImportRow[]; skipped: number; problems: Problem[];
  /** Answers CUT needs before it can store anything. */
  needs: ('platform' | 'dateOrder')[];
  postId: string | null;
  looksLikeRetention: boolean;
  /** Same text and same answers give the same hash. */
  hash: string; canCommit: boolean;
}

const FIELDS: Record<string, string[]> = {
  'post.url': ['url', 'link', 'video link', 'permalink', 'post url', 'post link', 'video url', 'share link'],
  'post.externalId': ['post id', 'video id', 'content', 'media id', 'id'],
  'post.title': ['title', 'video title', 'description', 'caption', 'post', 'post title', 'name', 'video name'],
  'post.platform': ['platform', 'network', 'app'],
  'post.durationSec': ['duration', 'length', 'video length', 'video duration', 'duration seconds', 'length seconds', 'runtime'],
  'post.audience': ['audience', 'target audience'],
  'post.sponsorship': ['organic', 'paid', 'organic or paid', 'organic paid', 'paid status', 'sponsorship', 'boosted', 'promoted', 'sponsored'],
  'post.trial': ['trial', 'trial reel', 'trial reels'],
  'post.uploadedAt': ['post time', 'publish time', 'video publish time', 'posted', 'posted at', 'posted on', 'upload time', 'uploaded', 'uploaded at', 'published', 'published at', 'publish date', 'upload date', 'date posted', 'post date', 'date published'],
  'post.cutId': ['cut id', 'cut'], 'post.brand': ['brand'],
  'snapshot.takenAt': ['snapshot date', 'snapshot', 'as of', 'measured at', 'recorded at', 'checked at', 'date checked', 'taken at', 'numbers read on', 'snapshot time'],
  'snapshot.hours': ['hours since posting', 'hours since post', 'post age hours', 'age hours', 'post age', 'hours after posting'],
};
const FIELD_OF = new Map(Object.entries(FIELDS).flatMap(([t, names]) => names.map((n) => [n, t] as const)));
const MEANING: Record<string, string> = {
  'post.url': 'Link to the post', 'post.externalId': 'The platform’s ID for the post', 'post.title': 'Title or caption', 'post.platform': 'Platform', 'post.durationSec': 'Length of the video', 'post.audience': 'Audience',
  'post.sponsorship': 'Organic or paid', 'post.trial': 'Trial Reel or not', 'post.uploadedAt': 'When it was posted', 'post.cutId': 'Which cut in CUT', 'post.brand': 'Brand',
  'snapshot.takenAt': 'When these numbers were read', 'snapshot.hours': 'Hours between posting and reading', ignore: 'Not used',
};
const RETENTION_X = /^(time|seconds?|second|position|video position|elapsed video time ratio|timestamp|elapsed|percent of video|video percentage|video progress)$/;
export const RETENTION_Y = /retention|still watching|watch ?ratio|viewers? remaining|audience remaining/i;

export function safeUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s) || s.length > 2000) return null;
  try { const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`); return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') ? u.href : null; } catch { return null; }
}
const host = (u: URL) => u.hostname.replace(/^(www|m|vm|vt)\./, '');
export function platformOf(url: string | null): Platform | null {
  if (!url) return null;
  const h = host(new URL(url));
  return h === 'tiktok.com' ? 'tiktok' : h === 'instagram.com' ? 'reels' : h === 'youtube.com' || h === 'youtu.be' ? 'shorts' : null;
}
export function idFromUrl(url: string | null): string | null {
  if (!url) return null;
  const u = new URL(url), h = host(u);
  if (h === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
  if (h === 'youtube.com') return /^\/shorts\/([\w-]+)/.exec(u.pathname)?.[1] ?? u.searchParams.get('v');
  if (h === 'tiktok.com') return /\/video\/(\d+)/.exec(u.pathname)?.[1] ?? null;
  if (h === 'instagram.com') return /\/(?:reels?|p)\/([\w-]+)/.exec(u.pathname)?.[1] ?? null;
  return null;
}
/** Everything that identifies a post, strongest first. A second import that shares any of these is the same post. */
export function postKeys(p: Pick<DraftPost, 'platform' | 'url' | 'externalId' | 'title' | 'uploadedAt'> & { cutId?: string | null }): string[] {
  const keys: string[] = [];
  const fromUrl = idFromUrl(p.url);
  if (fromUrl) keys.push(`${p.platform}|id|${fromUrl}`);
  if (p.externalId && p.externalId !== fromUrl) keys.push(`${p.platform}|id|${p.externalId}`);
  if (p.url && !fromUrl) { const u = new URL(p.url); keys.push(`${p.platform}|url|${host(u)}${u.pathname.replace(/\/$/, '')}`); }
  if (p.title && p.uploadedAt) keys.push(`${p.platform}|title|${p.title.toLowerCase().replace(/\s+/g, ' ').slice(0, 200)}|${p.uploadedAt.slice(0, 10)}`);
  if (p.cutId && p.uploadedAt) keys.push(`${p.platform}|cut|${p.cutId}|${p.uploadedAt.slice(0, 10)}`);
  return keys;
}

export function parsePlatform(raw: string): Platform | null {
  const s = raw.toLowerCase();
  return /tik\s?tok/.test(s) ? 'tiktok' : /instagram|reels?|\big\b/.test(s) ? 'reels' : /youtube|shorts?|\byt\b/.test(s) ? 'shorts' : null;
}
const yesNo = (raw: string): boolean | null => (/^(yes|y|true|1|x|✓)$/i.test(raw.trim()) ? true : /^(no|n|false|0)$/i.test(raw.trim()) ? false : null);
function parseSponsorship(raw: string, header: string): Sponsorship {
  const yn = yesNo(raw), organicColumn = normHeader(header) === 'organic';
  if (yn !== null) return yn === organicColumn ? 'organic' : 'paid';
  return /\borganic\b|not paid|unpaid/i.test(raw) ? 'organic' : /\b(paid|boost(ed)?|ads?|sponsored|promoted|partnership)\b/i.test(raw) ? 'paid' : 'unknown';
}

type Grid = { headers: string[]; rows: { line: number; cells: string[] }[] };

/** Objects become rows; nested values are named by their own key, or by the full path when two would collide. */
function fromJson(text: string): Grid {
  let raw: unknown;
  try { raw = JSON.parse(cleanText(text)); } catch (e) { throw new Error(`This is not valid JSON: ${(e as Error).message}`); }
  const box = raw as Record<string, unknown>;
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? ['posts', 'data', 'rows', 'items', 'videos'].map((k) => box[k]).find(Array.isArray) ?? [raw] : [];
  const flat = (list as unknown[]).map((item) => {
    const out = new Map<string, string>();
    const visit = (o: unknown, path: string[]) => {
      if (o && typeof o === 'object' && !Array.isArray(o) && path.length < 4) { for (const [k, v] of Object.entries(o)) visit(v, [...path, k]); return; }
      if (!path.length || Array.isArray(o)) return;
      const leaf = path[path.length - 1];
      out.set(out.has(leaf) ? path.join('.') : leaf, o === null || o === undefined ? '' : String(o).slice(0, 4000));
    };
    visit(item, []);
    return out;
  });
  const headers = [...new Set(flat.flatMap((m) => [...m.keys()]))].slice(0, 300);
  return { headers, rows: flat.map((m, i) => ({ line: i + 1, cells: headers.map((h) => m.get(h) ?? '') })) };
}

const known = (label: string, platform?: Platform | null) => FIELD_OF.has(normHeader(label)) || matchMetric(label, platform) !== null;
const VALUE = /^[+-]?\d[\d.,'’:\s\u00a0\u202f]*\s*(?:[kmb%]|s|sec|h|m|min)?$/i;

/** "Views: 1,234", "Views 1,234", "1,234 views", or labels and numbers on alternating lines as phones copy them. */
function fromPairs(text: string, platform: Platform | null, problems: Problem[]): Grid {
  const lines = cleanText(text).split('\n').map((s) => s.trim()).slice(0, 2000);
  const pairs = new Map<string, { value: string; line: number }>();
  const put = (label: string, value: string, line: number) => {
    const l = label.trim().replace(/[:=]$/, '');
    if (pairs.has(l)) problems.push({ level: 'warn', row: line, message: `“${l}” appears more than once. The first value was kept.` }); else pairs.set(l, { value: value.trim(), line });
  };
  const live = lines.map((s, i) => ({ s, line: i + 1 })).filter((x) => x.s);
  const firstValue = live.findIndex((x) => VALUE.test(x.s)), firstLabel = live.findIndex((x) => known(x.s, platform));
  const valueFirst = firstValue >= 0 && firstLabel === firstValue + 1;
  const ignored: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const { s, line } = live[i];
    const next = live[i + 1];
    if (valueFirst && VALUE.test(s) && next && known(next.s, platform)) { put(next.s, s, line); i++; continue; }
    if (!valueFirst && known(s, platform) && next && !known(next.s, platform) && (VALUE.test(next.s) || isMissing(next.s))) { put(s, next.s, line); i++; continue; }
    const marks = [...s.matchAll(/[:=\t,;|]/g)].map((m) => m.index).find((at) => known(s.slice(0, at), platform) && s.slice(at + 1).trim());
    if (marks !== undefined) { put(s.slice(0, marks), s.slice(marks + 1), line); continue; }
    const tail = /^(.{2,80}?)\s+([+-]?\d\S*(?:\s?[kmb%])?|-|--|n\/a)$/i.exec(s);
    if (tail && known(tail[1], platform)) { put(tail[1], tail[2], line); continue; }
    const head = /^([+-]?\d[\d.,:]*\s?[kmb%]?)\s+(.{2,80})$/i.exec(s);
    if (head && known(head[2], platform)) { put(head[2], head[1], line); continue; }
    const unknown = /^([^:=\t]{2,60})[:=\t]\s*(\S.{0,40})$/.exec(s);
    if (unknown && VALUE.test(unknown[2])) { put(unknown[1], unknown[2], line); continue; }
    ignored.push(line);
  }
  if (ignored.length) problems.push({ level: 'info', message: `${ignored.length === 1 ? 'One line was' : `${ignored.length} lines were`} not a label with a value and ${ignored.length === 1 ? 'was' : 'were'} left out (line ${ignored.slice(0, 5).join(', ')}${ignored.length > 5 ? ' and others' : ''}).` });
  return { headers: [...pairs.keys()], rows: pairs.size ? [{ line: 1, cells: [...pairs.values()].map((v) => v.value) }] : [] };
}

export function previewImport(o: ImportOptions): ImportPreview {
  const problems: Problem[] = [], needs = new Set<'platform' | 'dateOrder'>(), d = o.defaults ?? {};
  const src = cleanText(o.text).trim();
  let format: ImportPreview['format'] = o.format && o.format !== 'auto' ? o.format : /^[[{]/.test(src) ? 'json' : 'table';
  let delimiter: string | null = null, grid: Grid = { headers: [], rows: [] }, broken = false;
  if (format === 'json') { try { grid = fromJson(src); } catch (e) { problems.push({ level: 'error', message: (e as Error).message }); } }
  else {
    delimiter = o.delimiter ?? detectDelimiter(src);
    const table = delimiter && format === 'table' ? parseDelimited(src, delimiter) : null;
    const score = (cells: string[]) => cells.filter((c) => known(c, d.platform) || (o.mapping && c in o.mapping)).length;
    // Headings have something underneath and more than one column. "Shares -" on the last line of a pasted list is neither.
    const top = (table?.rows.slice(0, 10) ?? []).filter((r, i) => i === 0 || (i < table!.rows.length - 1 && r.cells.length > 1));
    const best = top.reduce((b, r, i) => (score(r.cells) > score(top[b].cells) ? i : b), 0);
    const downward = table && table.rows.filter((r) => known(r.cells[0], d.platform)).length > Math.max(1, table.rows.length ? score(top[best].cells) : 0);
    if (table && table.rows.length > 1 && !downward && (score(top[best].cells) > 0 || o.format === 'table' || top[0].cells.some((c) => RETENTION_Y.test(c)))) {
      problems.push(...table.problems);
      // Rows after an unclosed quotation mark ended up inside one cell. Adding the rest would quietly lose them.
      broken = table.problems.some((x) => x.level === 'error');
      const width = top[best].cells.length;
      grid = { headers: top[best].cells.map((h, i) => h || `Column ${i + 1}`), rows: table.rows.slice(table.rows.indexOf(top[best]) + 1) };
      const ragged = grid.rows.filter((r) => r.cells.length !== width);
      if (ragged.length) problems.push({ level: 'warn', row: ragged[0].line, message: `${ragged.length === 1 ? 'One row has' : `${ragged.length} rows have`} a different number of cells from the headings (first on line ${ragged[0].line}). Missing cells are treated as unknown.` });
    } else { format = 'pairs'; delimiter = null; grid = fromPairs(src, d.platform ?? null, problems); }
  }

  const seen = new Set<string>();
  const cellsOf = (i: number) => grid.rows.map((r) => r.cells[i] ?? '').filter((c) => !isMissing(c));
  const columns: Column[] = grid.headers.map((header, i) => {
    const chosen = o.mapping && Object.hasOwn(o.mapping, header) ? o.mapping[header] : undefined;
    const samples = cellsOf(i).slice(0, 3);
    const m = matchMetric(header, d.platform);
    let target = chosen ?? FIELD_OF.get(normHeader(header)) ?? (m ? `metric.${m.name}` : '');
    let how: Column['how'] = chosen ? 'chosen' : target ? 'recognised' : 'unknown';
    if (!target && /^date$|^time$/.test(normHeader(header))) {
      if (samples.length && !samples.every((s) => /^(lifetime|total)$/i.test(s))) problems.push({ level: 'warn', column: header, message: `“${header}” could be when the post went up or when the numbers were read. Choose one, or it stays unused.` });
      target = 'ignore';
    }
    if (!target) target = samples.length && samples.every((s) => parseNumber(s, '.') || parseNumber(s, ',') || parseDuration(s) !== null) ? `metric.${OTHER}${normHeader(header).slice(0, 60)}` : 'ignore';
    if (target !== 'ignore' && !target.startsWith(`metric.${OTHER}`)) {
      if (seen.has(target)) { problems.push({ level: 'warn', column: header, message: `“${header}” means the same as an earlier column, so it is not used. Change the mapping if this is the one you want.` }); target = 'ignore'; how = 'unknown'; }
      else seen.add(target);
    }
    const name = target.replace(/^metric\./, '');
    const meaning = MEANING[target] ?? (target.startsWith('metric.') ? (d.platform ? metricDef(d.platform, name) : null)?.definition ?? m?.definition ?? 'Not a number CUT knows. Kept as reported and left out of comparisons.' : target);
    return { header, target, how, samples, meaning };
  });
  const at = (target: string) => columns.findIndex((c) => c.target === target);
  const numeric = columns.flatMap((c, i) => (c.target.startsWith('metric.') ? cellsOf(i) : []));
  const dec = detectDecimal(numeric, delimiter ?? undefined);
  const decimal: Decimal = o.decimal ?? (format === 'json' ? '.' : dec.decimal), certain = Boolean(o.decimal) || format === 'json' || dec.certain;
  if (dec.conflict && !o.decimal && format !== 'json') problems.push({ level: 'warn', message: 'Some numbers use a point for decimals and others a comma. Check the values below, or say which one this file uses.' });

  const order: Record<string, DateOrder | null> = {};
  for (const t of ['post.uploadedAt', 'snapshot.takenAt']) order[t] = o.dateOrder ?? (at(t) >= 0 ? detectDateOrder(cellsOf(at(t))) : null);
  order['post.uploadedAt'] ??= order['snapshot.takenAt']; order['snapshot.takenAt'] ??= order['post.uploadedAt'];
  const asFraction = new Map<number, boolean>();
  columns.forEach((c, i) => {
    const m = c.target.startsWith('metric.') ? matchMetric(c.header, d.platform) ?? metricDef(d.platform ?? 'tiktok', c.target.slice(7)) : null;
    if (m?.unit !== 'percent') return;
    const vals = cellsOf(i).map((v) => parseNumber(v, decimal)).filter((v) => v !== null);
    if (!vals.length || vals.some((v) => v.percent || v.value > 1) || vals.every((v) => v.value === 0)) return;
    const fraction = o.percentAs ? o.percentAs === 'fraction' : !/%|percent/i.test(c.header);
    asFraction.set(i, fraction);
    if (!o.percentAs) problems.push({ level: 'warn', column: c.header, message: `Every value in “${c.header}” is 1 or less. CUT read ${cellsOf(i)[0]} as ${fraction ? `${Math.round(vals[0].value * 10000) / 100}%` : `${vals[0].value}%`}. Say so if that is wrong.` });
  });

  const rows: ImportRow[] = [], byKey = new Map<string, number>();
  let skipped = 0;
  for (const r of grid.rows) {
    const get = (t: string) => { const i = at(t); const v = i < 0 ? '' : r.cells[i] ?? ''; return isMissing(v) ? '' : v; };
    const bad = (level: Problem['level'], message: string, column?: string) => { problems.push({ level, message, row: r.line, column }); };
    if (r.cells.some((c) => /^(grand )?totals?$/i.test(c)) && !get('post.url')) { skipped++; bad('info', 'This is a totals row, not a post, so it was left out.'); continue; }
    if (!r.cells.some((c) => !isMissing(c))) { skipped++; continue; }

    const url = get('post.url') ? safeUrl(get('post.url')) : d.url ? safeUrl(d.url) : null;
    if (get('post.url') && !url) bad('warn', `“${get('post.url').slice(0, 60)}” is not a web link, so it was left out.`);
    const platform = (get('post.platform') ? parsePlatform(get('post.platform')) : null) ?? platformOf(url) ?? d.platform ?? null;
    if (!platform) { needs.add('platform'); skipped++; bad('error', 'CUT cannot tell which platform this row is from. Choose one for the whole file, or add a Platform column.'); continue; }

    const date = (t: string, fallback?: string | null) => {
      const raw = get(t);
      if (!raw) return fallback ? parseDate(fallback, null) : null;
      const p = parseDate(raw, order[t], o.timeZone);
      if (p && 'ambiguous' in p) { needs.add('dateOrder'); bad('warn', `“${raw}” could be two different dates. Say whether the day or the month comes first.`); return null; }
      if (!p) bad('warn', `“${raw.slice(0, 40)}” is not a date CUT can read, so it is treated as unknown.`);
      return p;
    };
    const up = date('post.uploadedAt', d.uploadedAt), uploaded = up && 'iso' in up ? up : null;
    const tk = date('snapshot.takenAt', d.takenAt); let taken = tk && 'iso' in tk ? tk : null;
    const hoursGiven = get('snapshot.hours') ? parseNumber(get('snapshot.hours'), decimal)?.value ?? null : null;
    if (!taken && uploaded && hoursGiven !== null && hoursGiven >= 0) taken = { iso: new Date(Date.parse(uploaded.iso) + hoursGiven * 3_600_000).toISOString(), precision: uploaded.precision };
    let age = ageOf(uploaded?.iso ?? null, uploaded?.precision ?? null, taken?.iso ?? null, taken?.precision ?? null);
    // Hours typed in by hand are the measurement itself; they are exact even when the posting time is not.
    if (hoursGiven !== null && hoursGiven >= 0) { const t0 = '2000-01-01T00:00:00.000Z'; age = ageOf(t0, 'time', new Date(Date.parse(t0) + hoursGiven * 3_600_000).toISOString(), 'time'); }
    if (uploaded && taken && Date.parse(taken.iso) < Date.parse(uploaded.iso) - 24 * 3_600_000) bad('warn', 'The numbers are dated before the post went up, so the age of this reading is unknown.');

    const durCol = columns[at('post.durationSec')];
    const dur = get('post.durationSec') ? parseDuration(get('post.durationSec'), decimal, durCol && /\bmin/i.test(durCol.header) ? 'minutes' : 'seconds') : null;
    if (get('post.durationSec') && !dur) bad('warn', `“${get('post.durationSec').slice(0, 40)}” is not a length CUT can read, so the length is unknown.`);
    const trialRaw = get('post.trial');
    const post: DraftPost = {
      platform, url, externalId: get('post.externalId').slice(0, 120) || idFromUrl(url), title: (get('post.title') || d.title || '').slice(0, 500) || null,
      projectId: d.projectId ?? null, brand: get('post.brand') || d.brand || null, cutId: get('post.cutId') || d.cutId || null,
      durationSec: dur || d.durationSec || null, audience: get('post.audience') || d.audience || null,
      sponsorship: get('post.sponsorship') ? parseSponsorship(get('post.sponsorship'), columns[at('post.sponsorship')].header) : d.sponsorship ?? 'unknown',
      trial: platform !== 'reels' ? false : trialRaw ? yesNo(trialRaw) ?? (/trial/i.test(trialRaw) ? true : null) : d.trial ?? null,
      uploadedAt: uploaded?.iso ?? null, uploadedPrecision: uploaded?.precision ?? null,
    };
    if (!d.postId && !postKeys(post).length) { skipped++; bad('error', 'Nothing in this row says which post it is. It needs a link, a post ID, or a title with the date it was posted.'); continue; }

    const metrics: Metric[] = [];
    columns.forEach((c, i) => {
      if (!c.target.startsWith('metric.')) return;
      const raw = r.cells[i] ?? '', wanted = c.target.slice(7);
      const def = c.how === 'chosen' ? metricDef(platform, wanted) : matchMetric(c.header, platform) ?? metricDef(platform, wanted);
      const add = (value: number | null) => metrics.push(makeMetric(platform, def?.name ?? wanted, value, { source: o.name, asReportedName: c.header, unit: /%/.test(raw) ? 'percent' : undefined }));
      if (isMissing(raw)) { add(null); return; }
      if (def?.unit === 'seconds') {
        const v = parseDuration(raw, decimal, /hour|\bhrs?\b|\(h\)/i.test(c.header) ? 'hours' : /minute|\bmins?\b/i.test(c.header) ? 'minutes' : 'seconds');
        if (v === null) bad('warn', `“${raw.slice(0, 40)}” is not a length of time, so this value is unknown.`, c.header);
        add(v); return;
      }
      const n = parseNumber(raw, decimal, { count: def?.unit === 'count', certain });
      if (!n) { bad('warn', /^[<>~≈]/.test(raw) ? `“${raw.slice(0, 40)}” is a limit, not a number, so this value is unknown.` : `“${raw.slice(0, 40)}” is not a number, so this value is unknown.`, c.header); add(null); return; }
      if (def?.unit === 'count' && (n.percent || n.value < 0)) { bad('warn', `“${raw}” cannot be a count, so this value is unknown.`, c.header); add(null); return; }
      if (n.ambiguous) bad('warn', `“${raw}” was read as ${n.value.toLocaleString('en', { maximumFractionDigits: 6 })}. Set the decimal mark if that is wrong.`, c.header);
      if (n.rounded) bad('info', `“${raw}” is a rounded number, so small differences in it mean nothing.`, c.header);
      const value = def?.unit === 'percent' && !n.percent && asFraction.get(i) ? n.value * 100 : n.value;
      if (def?.unit === 'percent' && (value < 0 || (value > 100 && def.name !== 'avg_percentage_viewed'))) { bad('warn', `“${raw}” is not a possible percentage here, so this value is unknown.`, c.header); add(null); return; }
      add(value);
    });
    if (!metrics.some((m) => m.value !== null)) bad('info', 'This row has no readable numbers. The post is kept, with every value unknown.');

    const row: ImportRow = { row: r.line, post, snapshot: { takenAt: taken?.iso ?? null, takenPrecision: taken?.precision ?? null, hoursSincePosting: age.hours, bucket: age.bucket }, metrics };
    const key = `${d.postId ?? postKeys(post)[0]}|${row.snapshot.takenAt ?? row.snapshot.hoursSincePosting ?? ''}`;
    const twin = byKey.get(key);
    if (twin !== undefined) { bad('warn', `This is the same post and the same reading as line ${rows[twin].row}. The later line is used.`); rows[twin] = row; skipped++; } else { byKey.set(key, rows.length); rows.push(row); }
  }
  if (!grid.rows.length && !problems.some((p) => p.level === 'error')) problems.push({ level: 'error', message: 'No numbers were found in this.' });
  const undated = rows.filter((r) => r.snapshot.hoursSincePosting === null).length;
  if (undated) problems.push({ level: 'warn', message: `${undated === rows.length ? 'Nothing says' : `${undated} of ${rows.length} rows do not say`} how old the post was when these numbers were read. Without that they are kept, but not compared with other posts. Give the date they were read, and when the post went up, to fix this.` });
  const looksLikeRetention = grid.headers.some((h) => RETENTION_Y.test(h)) && grid.headers.some((h) => RETENTION_X.test(normHeader(h)));
  if (looksLikeRetention) problems.push({ level: 'error', message: 'This looks like a retention graph for one post, not a list of posts. Open the post and add it there.' });
  const mapped = columns.map((c) => [c.header, c.target]);
  return {
    format, delimiter, decimal, name: o.name, columns, rows, skipped, problems, needs: [...needs], postId: d.postId ?? null, looksLikeRetention,
    hash: hashString(JSON.stringify([src, mapped, decimal, o.dateOrder ?? null, o.percentAs ?? null, d])), canCommit: rows.length > 0 && !looksLikeRetention && !broken,
  };
}
