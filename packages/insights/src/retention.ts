/**
 * Retention graphs. A curve exists only if somebody measured it point by point. An average (watch time, percentage viewed)
 * is one number that countless different curves share, so CUT refuses to turn one into a picture.
 */
import { newId } from '@cut/core';
import { matchMetric, normHeader } from './metrics.ts';
import { cleanText, detectDecimal, detectDelimiter, isMissing, parseDelimited, parseDuration, parseNumber, type Decimal } from './parse.ts';
import { RETENTION_Y } from './import.ts';
import type { Problem, RetentionCurve } from './types.ts';

export type XUnit = 'seconds' | 'percent' | 'ratio';
export interface RetentionOptions {
  text: string; name: string;
  /** Length of the video that was posted. Needed when the graph is measured in percent of the video. */
  durationSec?: number | null;
  postId?: string | null; takenAt?: string | null; views?: number | null;
  /** Overrides for when CUT reads the columns wrongly. */
  xUnit?: XUnit; yUnit?: 'percent' | 'ratio'; decimal?: Decimal; delimiter?: string;
}
export type RetentionResult =
  | { ok: true; curve: RetentionCurve; detected: { x: XUnit; y: 'percent' | 'ratio'; xColumn: string; yColumn: string }; problems: Problem[] }
  | { ok: false; code: 'aggregate-only' | 'too-few-points' | 'needs-duration' | 'needs-unit' | 'not-a-curve'; reason: string; problems: Problem[] };

const AVERAGES = new Set(['avg_watch_time', 'avg_view_duration', 'avg_percentage_viewed', 'watch_time_total', 'completion_rate', 'skip_rate', 'chose_to_view']);
const WHY_NOT = 'That is one number for the whole video. Many different curves give the same average, so CUT will not draw one from it. In the platform’s app or studio, open the post’s retention graph and export it, or type in a few points from it (time and percentage still watching).';
export const refuseAggregate = (what: string): string => `This has ${what}, not a retention graph. ${WHY_NOT}`;

const X_NAME = /^(time|times|seconds?|sec|position|video position|elapsed|elapsed video time ratio|timestamp|video progress|progress|percent of video|percentage of video|video percentage|elapsed time|moment|t|x)$/;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };

export function parseRetention(o: RetentionOptions): RetentionResult {
  const problems: Problem[] = [];
  const no = (code: Extract<RetentionResult, { ok: false }>['code'], reason: string): RetentionResult => ({ ok: false, code, reason, problems });
  const src = cleanText(o.text).trim();
  let headers: string[] = [], rows: { line: number; cells: string[] }[] = [], delimiter = '', headed = true;
  if (/^[[{]/.test(src)) {
    let raw: any;
    try { raw = JSON.parse(src); } catch (e) { return no('not-a-curve', `This is not valid JSON: ${(e as Error).message}`); }
    const list: unknown = Array.isArray(raw) ? raw : raw?.points ?? raw?.retention ?? raw?.rows;
    if (!Array.isArray(list)) return no(Object.keys(raw ?? {}).some((k) => AVERAGES.has(matchMetric(k)?.name ?? '')) ? 'aggregate-only' : 'not-a-curve', Object.keys(raw ?? {}).some((k) => AVERAGES.has(matchMetric(k)?.name ?? '')) ? refuseAggregate('an average') : 'No list of points was found in this file.');
    const objects = list.every((x) => x && typeof x === 'object' && !Array.isArray(x));
    headed = objects;
    headers = objects ? [...new Set(list.flatMap((x) => Object.keys(x as object)))] : ['time', 'retention'];
    rows = list.map((x, i) => ({ line: i + 1, cells: (objects ? headers.map((h) => (x as Record<string, unknown>)[h]) : Array.isArray(x) ? x : []).map((v) => (v === null || v === undefined ? '' : String(v))) }));
  } else {
    delimiter = o.delimiter ?? detectDelimiter(src) ?? (/^\S+[ ]+\S+$/m.test(src) && src.split('\n').filter((l) => l.trim()).every((l) => l.trim().split(/\s+/).length === 2) ? ' ' : ',');
    const table = parseDelimited(src, delimiter);
    problems.push(...table.problems);
    const heading = table.rows.findIndex((r) => r.cells.some((c) => RETENTION_Y.test(c)) || (r.cells.length > 1 && X_NAME.test(normHeader(r.cells[0]))));
    if (heading >= 0 && heading < 10) { headers = table.rows[heading].cells; rows = table.rows.slice(heading + 1); }
    else { headers = (table.rows[0]?.cells ?? []).map((c, i) => (parseNumber(c, '.') || parseNumber(c, ',') || parseDuration(c) !== null ? ['time', 'retention'][i] ?? `Column ${i + 1}` : c)); headed = headers.every((h, i) => h === table.rows[0]?.cells[i]); rows = headed ? table.rows.slice(1) : table.rows; }
  }
  const norm = headers.map(normHeader);
  const average = headers.map((h) => matchMetric(h)).find((m) => m && AVERAGES.has(m.name));
  const relative = headers.findIndex((h) => /relative/i.test(h) && RETENTION_Y.test(h));
  let x = norm.findIndex((h) => X_NAME.test(h)), y = headers.findIndex((h, i) => i !== x && RETENTION_Y.test(h) && !/relative/i.test(h));
  if (y < 0) y = norm.findIndex((h, i) => i !== x && /^(viewers|watching|audience|percent|percentage|value|y)$/.test(h));
  if (average && (x < 0 || y < 0)) return no('aggregate-only', refuseAggregate(average.label.toLowerCase()));
  if (y < 0 && relative >= 0) return no('not-a-curve', 'This only has relative retention, which compares the video with others of the same length. CUT needs absolute retention: the share of viewers still watching.');
  if (x < 0 || y < 0) return no(average ? 'aggregate-only' : 'not-a-curve', 'CUT needs two columns: where in the video (a time, or percent of the video), and the percentage of viewers still watching there.');
  if (relative >= 0) problems.push({ level: 'info', column: headers[relative], message: `“${headers[relative]}” compares this video with others, so it was left out.` });

  const cell = (r: { cells: string[] }, i: number) => r.cells[i] ?? '';
  const numbers = rows.flatMap((r) => [cell(r, x), cell(r, y)]).filter((c) => !c.includes(':'));
  const decimal = o.decimal ?? detectDecimal(numbers, delimiter).decimal;
  const clock = rows.some((r) => /^\d+:\d/.test(cell(r, x)) || /\d\s*s(ec)?$/i.test(cell(r, x)));
  const raw: { t: number; p: number; pctSign: boolean; xPct: boolean; line: number }[] = [];
  for (const r of rows) {
    if (isMissing(cell(r, x)) && isMissing(cell(r, y))) continue;
    const xn = parseNumber(cell(r, x), decimal);
    const t = clock ? parseDuration(cell(r, x), decimal) : xn?.value ?? null, p = parseNumber(cell(r, y), decimal);
    if (t === null || !p || t < 0 || p.value < 0) { problems.push({ level: 'warn', row: r.line, message: `Line ${r.line} has no usable ${t === null || t < 0 ? 'time' : 'percentage'}. It was left out, not filled in.` }); continue; }
    raw.push({ t, p: p.value, pctSign: p.percent, xPct: Boolean(xn?.percent), line: r.line });
  }
  if (raw.length < 5) return average && raw.length < 2 ? no('aggregate-only', refuseAggregate(average.label.toLowerCase())) : no('too-few-points', `This has ${raw.length === 1 ? 'one usable point' : `${raw.length} usable points`}. CUT needs at least five measured points, because joining up fewer would mostly be guesswork.`);

  const maxT = Math.max(...raw.map((r) => r.t)), maxP = Math.max(...raw.map((r) => r.p));
  // Without headings of their own, columns are called by their place, never by a name the user did not write.
  const xh = headers[x], xName = headed ? `“${xh}”` : x === 0 ? 'the first column' : `column ${x + 1}`, dur = o.durationSec ?? null;
  let xUnit: XUnit | null = o.xUnit ?? (clock || /\bsec|\(s\)/i.test(xh) ? 'seconds' : /ratio/i.test(xh) ? 'ratio' : /%|percent/i.test(xh) || raw.some((r) => r.xPct) || (/position/i.test(xh) && (maxT > 95 || !dur)) ? 'percent' : null);
  if (!xUnit) {
    if (dur && Math.abs(maxT - dur) <= Math.max(1, dur * 0.08) && !(maxT > 95 && maxT <= 100.5)) xUnit = 'seconds';
    else if (maxT <= 1.0001) xUnit = 'ratio';
    else if (dur && maxT <= dur * 1.05 && /^(times?|timestamp|elapsed time)$/.test(norm[x])) xUnit = 'seconds';
    else if (maxT > 95 && maxT <= 100.5 && dur && Math.abs(dur - maxT) > 10) xUnit = 'percent';
    else return no('needs-unit', `CUT cannot tell whether ${xName} is seconds or percent of the video. It runs up to ${maxT}${dur ? ` and the video is ${dur} seconds long` : ''}. Choose one.`);
    problems.push({ level: 'info', column: xh, message: `${xName.charAt(0).toUpperCase()}${xName.slice(1)} was read as ${xUnit === 'seconds' ? 'seconds' : 'a share of the video'}.` });
  }
  if (xUnit === 'percent' && maxT <= 1.0001) xUnit = 'ratio';
  if (xUnit !== 'seconds' && !dur) return no('needs-duration', 'This graph is measured in percent of the video. Give the length of the video that was posted so CUT can place it on the timeline.');
  if (xUnit !== 'seconds' && maxT > (xUnit === 'percent' ? 100.5 : 1.005)) return no('needs-unit', `${xName.charAt(0).toUpperCase()}${xName.slice(1)} goes past the end of the video when read as a share of it. It may be in seconds.`);
  const yUnit = o.yUnit ?? (raw.some((r) => r.pctSign) || /%|percent/i.test(headers[y]) ? 'percent' : maxP <= 5 ? 'ratio' : 'percent');

  const kx = xUnit === 'seconds' ? 1 : dur! / (xUnit === 'percent' ? 100 : 1), ky = yUnit === 'ratio' ? 100 : 1;
  const sorted = raw.map((r) => ({ t: Math.round(r.t * kx * 1000) / 1000, pct: Math.round(r.p * ky * 1000) / 1000, line: r.line }));
  if (sorted.some((r, i) => i > 0 && r.t < sorted[i - 1].t)) problems.push({ level: 'info', message: 'The points were out of order and have been sorted by time.' });
  sorted.sort((a, b) => a.t - b.t);
  const points: { t: number; pct: number }[] = [];
  for (const r of sorted) {
    if (points.length && r.t === points[points.length - 1].t) { if (r.pct !== points[points.length - 1].pct) problems.push({ level: 'warn', row: r.line, message: `Two different percentages are given for ${r.t} s. The first was kept.` }); continue; }
    points.push({ t: r.t, pct: r.pct });
  }
  if (points.length < 5) return no('too-few-points', `Only ${points.length} different moments are measured. CUT needs at least five.`);
  const last = points[points.length - 1].t, durationSec = dur ?? last;
  if (!dur) problems.push({ level: 'warn', message: `The length of the video was not given, so CUT used the last measured point, ${last} s.` });
  if (last > durationSec * 1.05 + 0.5) problems.push({ level: 'warn', message: `The graph runs to ${last} s but the video is ${durationSec} s long. Check that this graph belongs to this post.` });
  const notes: string[] = [];
  if (maxP * ky > 100) notes.push('It goes above 100% in places. That happens when people replay a part, and the numbers are kept as measured.');
  if (points[0].t > 0.5) notes.push(`Nothing was measured before ${points[0].t} s, so the start is left blank.`);
  if (last < durationSec - Math.max(1, durationSec * 0.08)) notes.push(`Nothing was measured after ${last} s, so the end is left blank.`);
  // Rounded percentages make steps that look like drops; the step size is part of the noise estimate.
  const resolutionPct = [1, 0.5, 0.1, 0.01].find((q) => points.every((p) => Math.abs(p.pct / q - Math.round(p.pct / q)) < 1e-6)) ?? 0.001;
  return {
    ok: true, problems, detected: { x: xUnit, y: yUnit, xColumn: headers[x], yColumn: headers[y] },
    curve: { id: newId('curve'), postId: o.postId ?? null, takenAt: o.takenAt ?? null, durationSec, points, spacingSec: Math.round(median(points.slice(1).map((p, i) => p.t - points[i].t)) * 1000) / 1000, resolutionPct, views: o.views ?? null, source: o.name, asReportedName: headed ? headers[y] : '', notes },
  };
}

/** Percentage watching at a moment, read between neighbouring measurements. Null outside what was measured. */
export function retentionAt(curve: RetentionCurve, sec: number): number | null {
  const p = curve.points;
  if (sec < p[0].t - 1e-9 || sec > p[p.length - 1].t + 1e-9) return null;
  let i = 0;
  while (i < p.length - 2 && sec > p[i + 1].t) i++;
  const a = p[i], b = p[i + 1];
  return a.pct + (b.pct - a.pct) * Math.min(1, Math.max(0, (sec - a.t) / (b.t - a.t)));
}
