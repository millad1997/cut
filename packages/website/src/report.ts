/** What CUT says about the requests it refused. Each sentence has to be true word for word, so it only counts and names what is on record. */
import type { Blocked, SiteSession } from './browser.ts';
import { isGraphQlRead } from './policy.ts';
import { listWords } from './words.ts';

/** Something on the site did not work, and refused writes are the likely reason. */
export interface Stopped {
  /** One sentence: what did not work, what was refused, and how to allow it. That one caused the other is likely, not known, and it says so. */
  sentence: string;
  /** The site it is about, in the form `project.settings.demoSites` holds. */
  origin: string;
  /** A site on this computer or the private network can be marked as a demo CUT may change. A public one cannot. */
  canAllow: boolean;
}

const OPENING = 'opening the page';
/** Refused requests a page may have needed: with `opening`, those it made by itself while it opened, otherwise those that answer to something CUT did. */
export const neededDuring = (blocked: Blocked[], opening = false): Blocked[] => blocked.filter((b) => (b.kind === 'write' || b.kind === 'elsewhere') && (b.during === OPENING) === opening);
/** Words of a page that could not do what it was asked. */
export const saysItFailed = (text: string): boolean => /\b(failed|failure|error|went wrong|could ?n[o'’]t|could not|cannot|unable to|try again|not saved|offline)\b/i.test(text);

const some = (list: string[], max: number): string => { const all = [...new Set(list)]; return all.length <= max ? listWords(all) : `${all.slice(0, max).join(', ')} and ${all.length - max} more`; };

const whatFailed = (needed: Blocked[], host: string): string => {
  const did = needed.map((b) => b.during).filter((d) => d && d !== OPENING).map((d) => `“${d.replace(/^Tap (?=\S)/, '').slice(0, 60)}”`);
  return did.length ? `${some(did, 2)} did not work` : `Part of ${host} did not load`;
};

/** For something that needed a refused write. */
export function stoppedBy(needed: Blocked[], session: Pick<SiteSession, 'site' | 'local' | 'demo'>): Stopped | null {
  const writes = needed.filter((b) => b.kind === 'write');
  if (!writes.length) return null;
  const { host, origin, hostname } = session.site;
  const at = (b: Blocked) => { try { const u = new URL(b.url); return { own: u.host === host, text: `${u.host === host ? '' : u.host}${u.pathname}` }; } catch { return { own: false, text: b.url }; } };
  const own = writes.some((b) => at(b).own);
  const refused = some(writes.map((b) => (b.method === 'message' ? `a message to ${at(b).text}` : `${b.method} ${at(b).text}`)), 2);
  const canAllow = session.local && own && !session.demo;
  const way = !session.local ? 'to show it working, run a copy on this computer and mark that as a demo CUT may change.'
    : canAllow ? `if ${host} is only a demo, mark it as one CUT may change and read it again.`
    // Marking would not help: the page keeps its data at another address, usually another port.
    : `a demo may only change itself, so serve ${hostname} and its data from one address to show it working.`;
  return { origin, canAllow, sentence: `${whatFailed(writes, host)}, probably because CUT ${session.demo ? '' : 'only reads sites and '}refused ${refused}; ${way}` };
}

/** For something that needed data from another host. There is no mark for that: the page has to get its data from its own site. */
export function withoutData(needed: Blocked[], site: URL): string | null {
  const asked = needed.filter((b) => b.kind === 'elsewhere');
  return asked.length ? `${whatFailed(asked, site.host)}, probably because it takes data from ${some(asked.map((b) => { try { return new URL(b.url).host; } catch { return b.url; } }), 2)}, and CUT reads data only from the site’s own domain.` : null;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** What was refused, in numbers. Null when nothing was. */
export function refusals(blocked: Blocked[]): string | null {
  const n = (kind: Blocked['kind'], message = false) => blocked.filter((b) => b.kind === kind && (b.method === 'message') === message).length, parts: string[] = [];
  const add = (k: number, rest: string) => { if (k) parts.push(`${count(k, 'request')} ${rest}`); };
  add(n('write'), 'that could have changed something');
  if (n('write', true)) parts.push(count(n('write', true), 'message on an open connection', 'messages on an open connection'));
  add(n('action'), 'to addresses that do something when they are opened');
  add(n('leaves'), 'that led to another site');
  add(n('tracker'), 'to services that report on visitors');
  add(n('elsewhere'), 'for data from other hosts');
  add(n('inside'), 'that reached into this computer or its network');
  return parts.length ? `CUT refused ${listWords(parts)}.` : null;
}
/** What went through to a demo the user marked. */
export const allowed = (session: Pick<SiteSession, 'demo' | 'site' | 'written'>): string | null => (session.demo && session.written ? `You marked ${session.site.host} as a demo CUT may change, so ${count(session.written, 'request')} that could change something went through to it.` : null);
/** Whether a request to a marked demo counts as a change. */
export const isWrite = (method: string, postData: string | null): boolean => !/^(GET|HEAD|OPTIONS)$/i.test(method) && !isGraphQlRead(postData);
