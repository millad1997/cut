/**
 * Reads the visible text of an untrusted page. One pass over the characters, no regular expression over the whole page,
 * nothing executed. Hidden elements are skipped because they are the usual place for text aimed at software.
 */
import { cleanText, decodeEntities, findDate, machineDate } from './text.ts';

export interface Block { level: number; text: string; date: string | null }
export interface Page { title: string; blocks: Block[]; published: string | null; modified: string | null }

const RAW = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'textarea', 'select', 'canvas', 'video', 'audio', 'math']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'tr', 'table', 'thead', 'tbody', 'blockquote', 'figure', 'figcaption', 'main', 'header', 'footer', 'aside', 'nav', 'br', 'hr', 'body', 'form', 'button', 'details', 'summary', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** Furniture around the article. */
const ASIDE = new Set(['nav', 'footer', 'aside', 'form', 'button']);

function attributes(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-zA-Z_:][\w:.-]{0,60})(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1].toLowerCase()] ??= decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}
const isHidden = (a: Record<string, string>): boolean => 'hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])|font-size\s*:\s*0(?![.\d])|(left|top|text-indent)\s*:\s*-\d{3,}/i.test(a.style ?? '');

export function readHtml(html: string, now: Date): Page {
  const lower = html.toLowerCase(), blocks: Block[] = [], dates = { published: '', modified: '' };
  let title = '', text = '', level = 0, date: string | null = null, i = 0, inTitle = false;
  /** Set while inside something hidden: the tag that opened it and how deep it nests. */
  let skip: { tag: string; depth: number } | null = null;
  const flush = () => { const t = cleanText(decodeEntities(text), 1200); if (t && t !== '|') blocks.push({ level, text: t, date }); text = ''; date = null; };

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { if (!skip) text += html.slice(i); break; }
    if (lt > i && !skip) { if (inTitle) title += html.slice(i, lt); else text += html.slice(i, lt); }
    if (html.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt + 4); i = e < 0 ? html.length : e + 3; continue; }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]{0,20})/.exec(html.slice(lt, lt + 24));
    if (!m) { if (!skip) text += '<'; i = lt + 1; continue; }
    let j = lt + m[0].length, quote = '';
    const from = j, limit = Math.min(html.length, lt + 20_000);
    for (; j < limit; j++) { const c = html[j]; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break; }
    const tag = m[2].toLowerCase(), closing = m[1] === '/', inside = html.slice(from, j);
    i = j + 1;

    if (skip) {
      if (tag === skip.tag && !VOID.has(tag)) { skip.depth += closing ? -1 : 1; if (skip.depth === 0) skip = null; }
      continue;
    }
    if (!closing && tag === 'script' && /application\/ld\+json/i.test(inside)) {
      const e = lower.indexOf('</script', i), body = html.slice(i, e < 0 ? i : Math.min(e, i + 200_000));
      try { linkedDates(JSON.parse(body), dates, 0); } catch { /* not valid JSON: ignore */ }
    }
    if (RAW.has(tag)) { if (!closing && !inside.endsWith('/')) { const e = lower.indexOf(`</${tag}`, i); i = e < 0 ? html.length : e; } continue; }
    const a = !closing && inside.length ? attributes(inside) : {};
    if (!closing && !VOID.has(tag) && (ASIDE.has(tag) || isHidden(a))) { flush(); skip = { tag, depth: 1 }; continue; }
    if (tag === 'title') { inTitle = !closing && !title; continue; }
    if (tag === 'meta') {
      const k = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase();
      if (/^(article:published_time|datepublished|date|dc\.date|og:published_time)$/.test(k)) dates.published ||= a.content ?? '';
      if (/^(article:modified_time|og:updated_time|datemodified|last-modified)$/.test(k)) dates.modified ||= a.content ?? '';
      continue;
    }
    if (tag === 'time' && a.datetime) date ??= machineDate(a.datetime, now);
    if ((tag === 'td' || tag === 'th') && closing) text += ' | ';
    if (BLOCK.has(tag)) { flush(); level = !closing && /^h[1-6]$/.test(tag) ? Number(tag[1]) : 0; }
  }
  flush();
  const head = blocks.slice(0, 40).map((b) => b.text).find((t) => /\b(updated|last updated|published|posted)\b/i.test(t) && findDate(t, now));
  const said = head ? findDate(head, now)!.iso : null, updated = head && /updated/i.test(head);
  return {
    title: cleanText(decodeEntities(title), 200), blocks,
    published: machineDate(dates.published, now) ?? (said && !updated ? `${said}T00:00:00.000Z` : null),
    modified: machineDate(dates.modified, now) ?? (said && updated ? `${said}T00:00:00.000Z` : null),
  };
}
function linkedDates(v: unknown, out: { published: string; modified: string }, depth: number): void {
  if (!v || typeof v !== 'object' || depth > 6) return;
  if (Array.isArray(v)) { for (const x of v.slice(0, 50)) linkedDates(x, out, depth + 1); return; }
  const o = v as Record<string, unknown>;
  if (typeof o.datePublished === 'string') out.published ||= o.datePublished;
  if (typeof o.dateModified === 'string') out.modified ||= o.dateModified;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'hasPart']) linkedDates(o[k], out, depth + 1);
}

/** robots.txt for one agent: the longest matching rule wins, and Allow wins a tie (RFC 9309). */
export function robotsAllow(robots: string, agent: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let g: (typeof groups)[number] | null = null, naming = false;
  for (const raw of robots.split(/\r?\n/).slice(0, 5000)) {
    const m = raw.replace(/#.*$/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') { if (!naming) { g = { agents: [], rules: [] }; groups.push(g); } g!.agents.push(m[2].toLowerCase()); naming = true; }
    else { naming = false; if (g && (k === 'allow' || k === 'disallow') && m[2]) g.rules.push({ allow: k === 'allow', path: m[2] }); }
  }
  const me = agent.toLowerCase(), mine = groups.filter((x) => x.agents.some((a) => a !== '*' && me.includes(a))), use = mine.length ? mine : groups.filter((x) => x.agents.includes('*'));
  let best = { length: -1, allow: true };
  for (const r of use.flatMap((x) => x.rules)) if (r.path.length <= 500 && globMatch(r.path, path) && (r.path.length > best.length || (r.path.length === best.length && r.allow))) best = { length: r.path.length, allow: r.allow };
  return best.allow;
}
function globMatch(rule: string, path: string): boolean {
  const end = rule.endsWith('$'), parts = (end ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const p of parts.slice(1)) { const k = path.indexOf(p, at); if (k < 0) return false; at = k + p.length; }
  return !end || at === path.length || (parts.length > 1 && path.endsWith(parts[parts.length - 1]));
}
