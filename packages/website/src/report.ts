/** What CUT says about the requests it refused. Each sentence has to be true word for word, so it only counts and names what is on record. */
import type { Blocked, SiteSession } from './browser.ts';
import { isLocalHost } from './policy.ts';
import type { Snapshot } from './types.ts';
import { listWords } from './words.ts';

/** Something on the site did not work, and refused writes are the likely reason. */
export interface Stopped {
  /** One sentence: what did not work, what was refused, and how to allow it. That one caused the other is likely, not known, and it says so. */
  sentence: string;
  /** The site it is about, in the form the demo permission is kept. */
  origin: string;
  /** A site on this computer or the private network can be marked as a demo CUT may change. A public one cannot. */
  canAllow: boolean;
}

const OPENING = 'opening the page';
/** Refused requests a page may have needed: with `opening`, those it made by itself while it opened, otherwise those that answer to something CUT did. */
export const neededDuring = (blocked: Blocked[], opening = false): Blocked[] => blocked.filter((b) => (b.kind === 'write' || b.kind === 'elsewhere') && (b.during === OPENING) === opening);
/** One request, whenever it was made. */
export const sameRequest = (b: Blocked): string => `${b.method} ${b.url}`;
/** Addresses that only count what visitors do. Nothing on the page waits for them. */
const COUNTS = /(^|[^a-z])(clicks?|track(ing|er)?|analytics|telemetry|beacons?|metrics|page-?views?|impressions?|heartbeat|rum)([^a-z]|$)/i;
/**
 * The refused requests that really explain why a control did nothing. One that was also refused for a control that worked, while the page
 * opened, or when CUT pressed on plain text explains nothing: the page sends it whatever happens.
 */
export const toBlame = (held: Blocked[], elsewhere: Blocked[]): Blocked[] => { const also = new Set(elsewhere.map(sameRequest)); return held.filter((b) => !also.has(sameRequest(b)) && !COUNTS.test(pathOf(b.url))); };

const WAITING = /^\W*(loading|please wait|one moment|just a moment|wird geladen|lädt|laden|chargement|cargando|caricamento|carregando|wczytywanie|загрузка|読み込み中|加载中|로딩)(\W*|.{0,40}(…|\.\.\.))$/iu;
const NOT_THERE = /\b((could ?n[o'’]t|could not|can ?not|can['’]t|unable to|failed to) (be )?(load|fetch|get|connect|reach|open|show|display)(ed)?|(loading|load|fetch|request|connection) failed|error (while )?(loading|fetching|connecting)|(network|server|connection|loading) error|something went wrong)\b|\b(konnte|konnten) nicht geladen|laden fehlgeschlagen|erreur de chargement|error al cargar|errore di caricamento/i;
/** Whether a page says for itself that something is missing: it holds no words beside its heading, still says that it is loading, or shows an error. A short page is not an empty one. */
export function looksUnloaded(s: Pick<Snapshot, 'texts' | 'controls' | 'canvases'>, media = 0): boolean {
  const said = s.texts.filter((t) => !t.field);
  if (said.some((t) => (t.t.length <= 60 && WAITING.test(t.t)) || (t.t.length <= 160 && NOT_THERE.test(t.t)))) return true;
  return media === 0 && s.canvases.length === 0 && s.controls.length === 0 && said.every((t) => t.level > 0);
}
/** Words of a page that could not do what it was asked. */
export const saysItFailed = (text: string): boolean => /\b(failed|failure|error|went wrong|could ?n[o'’]t|could not|cannot|unable to|try again|not saved|offline)\b/i.test(text);

const pathOf = (url: string): string => { try { return new URL(url).pathname; } catch { return url; } };
const some = (list: string[], max: number): string => { const all = [...new Set(list)]; return all.length <= max ? listWords(all) : `${all.slice(0, max).join(', ')} and ${all.length - max} more`; };

const whatFailed = (needed: Blocked[], host: string): string => {
  const did = needed.map((b) => b.during).filter((d) => d && d !== OPENING).map((d) => `“${d.replace(/^Tap (?=\S)/, '').slice(0, 60)}”`);
  return did.length ? `${some(did, 2)} did not work` : `Part of ${host} did not load`;
};

/** For something that needed a refused write. */
export function stoppedBy(needed: Blocked[], session: Pick<SiteSession, 'site' | 'local' | 'demo'>): Stopped | null {
  const all = needed.filter((b) => b.kind === 'write'), deletes = (b: Blocked) => /^(DELETE|PURGE)$/.test(b.method);
  if (!all.length) return null;
  const { host, origin, hostname } = session.site;
  // A deletion stays refused however the site is marked, so it is only spoken of when there is nothing else.
  const writes = all.some((b) => !deletes(b)) ? all.filter((b) => !deletes(b)) : all, gone = writes.every(deletes);
  const at = (b: Blocked) => { try { const u = new URL(b.url); return { own: u.host === host, text: `${u.host === host ? '' : u.host}${u.pathname}` }; } catch { return { own: false, text: b.url }; } };
  const own = writes.some((b) => at(b).own);
  const refused = some(writes.map((b) => (b.method === 'message' ? `a message to ${at(b).text}` : `${b.method} ${at(b).text}`)), 2);
  const canAllow = session.local && own && !session.demo && !gone;
  const way = gone ? 'CUT deletes nothing, on a demo either.'
    : !session.local ? 'to show it working, run a copy on this computer and mark that as a demo CUT may change.'
    : canAllow ? `if ${host} is only a demo, mark it as one CUT may change and read it again.`
    // Marking would not help: the page keeps its data at another address, usually another port.
    : `a demo may only change itself, so serve ${hostname} and its data from one address to show it working.`;
  return { origin, canAllow, sentence: `${whatFailed(writes, host)}, probably because CUT ${session.demo ? '' : 'only reads sites and '}refused ${refused}; ${way}` };
}

/** For something that needed another host. There is no mark for that. Pages on the internet may read elsewhere, so there it is about live connections. */
export function withoutData(needed: Blocked[], site: URL): string | null {
  const asked = needed.filter((b) => b.kind === 'elsewhere');
  if (!asked.length) return null;
  const from = some(asked.map((b) => { try { return new URL(b.url).host; } catch { return b.url; } }), 2);
  return `${whatFailed(asked, site.host)}, probably because it ${isLocalHost(site.hostname) ? `takes data from ${from}, and CUT lets a local page read data only from its own domain.` : `keeps a live connection to ${from}, and CUT opens those only to the site’s own domain.`}`;
}
/** For controls that did nothing while something was refused that cannot be the reason. */
export const didNothing = (names: string[]): string | null => (names.length ? `${some(names.map((n) => `“${n.slice(0, 60)}”`), 2)} changed nothing on the page when CUT used ${new Set(names).size === 1 ? 'it' : 'them'}.` : null);
/** Every page CUT opened without being told to. Somebody whose site acts on a mere visit has to be able to find out. */
export const openedNote = (opened: string[]): string | null => (opened.length ? `CUT also opened ${listWords([...new Set(opened)])} by itself to read ${new Set(opened).size === 1 ? 'it' : 'them'}.` : null);

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** What was refused, in numbers. Null when nothing was. */
export function refusals(blocked: Blocked[]): string | null {
  const n = (kind: Blocked['kind'], message = false) => blocked.filter((b) => b.kind === kind && (b.method === 'message') === message).length, parts: string[] = [];
  const add = (k: number, rest: string) => { if (k) parts.push(`${count(k, 'request')} ${rest}`); };
  add(n('write'), 'that could have changed something');
  if (n('write', true)) parts.push(`${blocked.some((b) => b.more) ? 'at least ' : ''}${count(n('write', true), 'message on an open connection', 'messages on an open connection')}`);
  add(n('action'), 'to addresses that do something when they are opened');
  add(n('leaves'), 'that led to another site');
  add(n('tracker'), 'to services that report on visitors');
  add(n('elsewhere'), 'for data from other hosts');
  add(n('inside'), 'that reached into this computer or its network');
  return parts.length ? `CUT refused ${listWords(parts)}.` : null;
}
/** What went through to a demo the user marked. */
export function allowed(session: Pick<SiteSession, 'site' | 'written' | 'sent'> & { asksOnDemo?: number }): string | null {
  const what = [...(session.written + (session.asksOnDemo ?? 0) ? [count(session.written + (session.asksOnDemo ?? 0), 'request')] : []), ...(session.sent ? [count(session.sent, 'message')] : [])];
  return what.length ? `You marked ${session.site.host} as a demo CUT may change, so ${listWords(what)} that could change something went through to it.` : null;
}
