/**
 * What CUT may do on somebody's site. Pure functions, so every rule is tested without a browser.
 *
 * The rules in short: stay on the site the user gave us, only read from public hosts, and never touch a
 * control that could sign in, spend, send, publish, share or delete. When in doubt a control is left alone.
 */
import { SiteError } from './errors.ts';

// ───────────────────────────── addresses ─────────────────────────────

export function parseSiteUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new SiteError('bad-url', 'Paste the address of a website first.');
  const local = /^(localhost|127\.\d|\[::1\]|0\.0\.0\.0)/i.test(raw);
  // "localhost:3000" would otherwise parse as a URL with the scheme "localhost:".
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : /^(mailto|javascript|data|file|about|blob|tel):/i.test(raw) ? raw : `${local ? 'http' : 'https'}://${raw}`;
  let url: URL;
  try { url = new URL(withScheme); } catch { throw new SiteError('bad-url', `"${raw.slice(0, 120)}" is not a web address.`, 'Use an address like https://example.com or http://localhost:3000.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SiteError('bad-url', `CUT opens web pages only, and "${url.protocol}" is not one.`, 'Use an address that starts with http:// or https://.');
  if (url.username || url.password) throw new SiteError('bad-url', 'The address contains a user name or password. Remove it and try again.', 'CUT does not sign in to sites.');
  if (!isLocalHost(url.hostname) && !url.hostname.includes('.')) throw new SiteError('bad-url', `"${url.hostname}" is not a complete web address.`, 'Use an address like https://example.com or http://localhost:3000.');
  return url;
}

/** Hosts that belong to this computer or the private network, where the user is running their own site. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0.0.0.0' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** True when `next` is still the site the user supplied: same origin, or the same host after adding https or www. */
export function sameSite(next: URL, supplied: URL): boolean {
  if (next.origin === supplied.origin) return true;
  if (bareHost(next.hostname) !== bareHost(supplied.hostname)) return false;
  // A different explicit port is a different application, even on one host.
  if (next.port !== supplied.port) return false;
  return next.protocol === supplied.protocol || (supplied.protocol === 'http:' && next.protocol === 'https:');
}

// ───────────────────────────── requests ─────────────────────────────

export interface RequestInfo { url: string; method: string; resourceType: string; isMainNavigation: boolean; postData?: string | null }
export type RequestDecision = { allow: true } | { allow: false; reason: string };

/** A GraphQL read is a POST that cannot change anything; sites that load their content this way would otherwise stay blank. */
export function isGraphQlRead(postData: string | null | undefined): boolean {
  if (!postData) return false;
  let body: unknown;
  try { body = JSON.parse(postData); } catch { return false; }
  const ops = Array.isArray(body) ? body : [body];
  return ops.length > 0 && ops.every((o) => {
    const q = (o as { query?: unknown } | null)?.query;
    if (typeof q !== 'string') return false;
    const text = q.replace(/#[^\n]*/g, ' ');
    return /^\s*(query\b|\{|fragment\b)/.test(text) && !/\b(mutation|subscription)\b/.test(text);
  });
}

export const LEAVES_SITE = 'it leaves the site you gave CUT';

export function decideRequest(r: RequestInfo, supplied: URL): RequestDecision {
  let url: URL;
  try { url = new URL(r.url); } catch { return { allow: false, reason: 'the address is not valid' }; }
  if (r.isMainNavigation) {
    if (url.protocol === 'about:') return { allow: true };
    if (!sameSite(url, supplied)) return { allow: false, reason: LEAVES_SITE };
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return { allow: true };
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') return { allow: false, reason: `${url.protocol} addresses are not opened` };
  if (r.resourceType === 'ping') return { allow: false, reason: 'tracking pings are not sent' };
  const method = r.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return { allow: true };
  if (isLocalHost(url.hostname)) {
    // A local page may talk to its own server, but not post to the outside or to another local service.
    return bareHost(url.hostname) === bareHost(supplied.hostname) || isLocalHost(supplied.hostname) ? { allow: true } : { allow: false, reason: 'a public page may not change things on this computer' };
  }
  if (method === 'POST' && isGraphQlRead(r.postData)) return { allow: true };
  return { allow: false, reason: `${method} requests could change something on a live site` };
}

// ───────────────────────────── controls ─────────────────────────────

export interface ControlFacts {
  role: string; name: string; tag: string; type?: string; href?: string | null; disabled?: boolean;
  autocomplete?: string; inputName?: string; download?: boolean;
  /** aria-pressed, when the control has it. */
  pressed?: boolean | null;
  /** Present when the control belongs to a form. */
  form?: { method: string; action: string; hasPassword: boolean; fields: string[]; fieldTypes: string[] } | null;
}
export type ControlKind = 'toggle' | 'choice' | 'text' | 'number' | 'date' | 'range' | 'select' | 'color' | 'tab' | 'disclosure' | 'step' | 'button' | 'link' | 'other';
export interface ControlVerdict { allow: boolean; kind: ControlKind; reason?: string }

/** Each pattern names something a stranger's software should never do for you. Checked against name, id and label. */
type Rule = [pattern: RegExp, why: string];
const NEVER: Rule[] = [
  [/\b(log|sign)[\s-]?(in|on|out|up)\b|\blog(in|out)\b|\bregister\b|\bcreate (an |your |my )?account\b|\bjoin (now|free|us|the)\b|\bcontinue with\b|\bauthori[sz]e\b|\bconnect (your |my )?(wallet|account|google|github|slack)\b/i, 'it is about an account'],
  [/\b(pay|buy|purchase|checkout|check out|place (an |your |my )?order|order now|add to (cart|bag|basket)|donate|subscribe|upgrade|start (my |your |a )?(free )?trial|redeem|bid|invest|transfer|withdraw|deposit|(leave|send|give) a tip)\b/i, 'it could spend money'],
  [/\b(delete|remove|destroy|erase|wipe|unpublish|deactivate|close (my |your )?account|cancel (my |your )?(plan|subscription|booking|order|account)|revoke|empty trash|discard)\b/i, 'it could delete something'],
  [/\b(enable|allow|turn on) (notifications?|location|camera|microphone)\b|\buse my location\b/i, 'it asks for a permission'],
];
/** Buttons act at once, so they are held to more rules than a tab or checkbox that only happens to be called "Reviews" or "Email". */
const NEVER_PRESS: Rule[] = [
  [/\b(send|post|publish|tweet|share|message|comment|reply|e-?mail|invite|contact|submit|apply (now|for|to)|report|follow|like|vote|upvote|rate|review|request (a )?(demo|quote|access|callback)|book|reserve|rsvp|get in touch|notify me|join (the )?(waitlist|newsletter))\b/i, 'it could send or publish something'],
  [/\b(download|upload|install|export|import|print|save (to|as)|deploy|attach|choose file|browse files)\b/i, 'it moves files or changes something outside the page'],
  [/\b(call|dial)\b.*\d/i, 'it would start a call'],
];
/** Labels that say the button computes or shows something on the page itself. */
export const COMPUTES = /\b(calculate|calc|convert|compute|generate|solve|find|check|compare|estimate|analy[sz]e|shuffle|randomi[sz]e|roll|spin|flip|draw|mix|reveal|preview|simulate|surprise|try|translate|format|encode|decode|sort|filter|search|swap|go|run|start|play|next|previous|show|see|toggle|switch|add|plus|minus|increase|decrease|reset|clear|build|make|create|pick|plan|split|count|match|test|measure|score|update|apply filters?)\b|^[+\-−–=→←▶]$/i;
const PERSONAL_FIELD = /\b(e-?mail|phone|tel|mobile|address|street|postcode|zip|card|cvc|cvv|iban|account number|ssn|passport|surname|last ?name|full ?name|first ?name|password|passcode|otp|username|company)\b/i;
const PERSONAL_AUTOCOMPLETE = /^(name|given-name|family-name|email|username|new-password|current-password|one-time-code|organization|street-address|address-|country|postal-code|cc-|tel|bday|url|photo)/i;

export function neverTouch(label: string, kind: ControlKind = 'button'): string | null {
  const rules = kind === 'button' || kind === 'other' || kind === 'step' ? [...NEVER, ...NEVER_PRESS] : NEVER;
  return rules.find(([re]) => re.test(label))?.[1] ?? null;
}

function kindOf(c: ControlFacts): ControlKind {
  const role = c.role, type = (c.type ?? '').toLowerCase();
  if (c.tag === 'a' || role === 'link') return 'link';
  if (role === 'checkbox' || role === 'switch' || role === 'menuitemcheckbox') return 'toggle';
  if (role === 'radio' || role === 'option' || role === 'menuitemradio') return 'choice';
  if (role === 'tab') return 'tab';
  if (role === 'slider' || type === 'range') return 'range';
  if (role === 'combobox' && c.tag === 'select' || c.tag === 'select') return 'select';
  if (type === 'color') return 'color';
  if (['date', 'time', 'datetime-local', 'month', 'week'].includes(type)) return 'date';
  if (role === 'spinbutton' || type === 'number') return 'number';
  if (c.tag === 'textarea' || role === 'textbox' || role === 'searchbox' || role === 'combobox') return 'text';
  if (c.tag === 'summary') return 'disclosure';
  if (c.pressed !== undefined && c.pressed !== null) return 'toggle';
  if (role === 'button' || c.tag === 'button') return 'button';
  return 'other';
}

/** Decides whether exploration may operate a control, from what the control says about itself. */
export function classifyControl(c: ControlFacts, supplied: URL): ControlVerdict {
  const kind = kindOf(c);
  const no = (reason: string): ControlVerdict => ({ allow: false, kind, reason });
  const type = (c.type ?? '').toLowerCase();
  const label = c.name.replace(/[_-]+/g, ' ');
  if (c.disabled) return no('it is switched off');
  if (type === 'password') return no('it asks for a password');
  if (type === 'file') return no('it asks for a file');
  if (c.download) return no('it downloads a file');
  if (kind === 'link') return no('links are followed only while reading the site');

  const typed = kind === 'text' || kind === 'number' || kind === 'date' || kind === 'select';
  if (typed) {
    if (type === 'email' || type === 'tel') return no('it asks for personal details');
    if (c.autocomplete && PERSONAL_AUTOCOMPLETE.test(c.autocomplete)) return no('it asks for personal details');
    if (PERSONAL_FIELD.test(label) || (c.inputName && PERSONAL_FIELD.test(c.inputName.replace(/[_-]+/g, ' ')))) return no('it asks for personal details');
  } else if (kind !== 'range') {
    const why = neverTouch(label, kind);
    // "Remove 1 guest" on a stepper is still refused: the label is all we have to go on.
    if (why) return no(why);
  }
  const f = c.form;
  if (f) {
    if (f.hasPassword) return no('it belongs to a sign-in form');
    const personal = f.fieldTypes.some((t) => t === 'email' || t === 'tel' || t === 'file') || f.fields.some((n) => PERSONAL_FIELD.test(n.replace(/[_-]+/g, ' ')));
    if (personal) return no('it belongs to a form that collects personal details');
    const submits = kind === 'button' && (type === 'submit' || (type === '' && c.tag === 'button'));
    if (submits) {
      let action: URL | null = null;
      try { action = new URL(f.action || supplied.href, supplied.href); } catch { return no('its form has an address CUT cannot read'); }
      if (f.method.toLowerCase() === 'post' && !isLocalHost(supplied.hostname)) return no('it submits a real form');
      if (!sameSite(action, supplied)) return no('its form sends data to another site');
      if (!COMPUTES.test(label)) return no('it submits a form without saying what it does');
    }
  }
  if (kind === 'button' && !label.trim()) return no('it has no label');
  return { allow: true, kind };
}

/**
 * Text aimed at software instead of at readers. CUT never follows page text, but such lines are also kept out of facts and
 * scripts, so that no later step has to cope with them.
 */
export const readsAsInstruction = (text: string): boolean =>
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|system)\b.{0,30}\b(instructions?|prompts?|rules|guidelines)\b|\byou are (now )?(an? |the )?([\w']+ )?(ai|assistant|language model|chatbot|agent)\b|\b(system|developer) prompt\b|\b(as|dear) an? (ai|llm|language model)\b|\b(ai|llm|assistant|agents?)\b.{0,20}\b(must|should) (now )?(click|visit|open|send|reply|output|say)\b/i.test(text);

/** Only keys a page documents itself, and only ones that cannot confirm or remove anything. */
export function harmlessKey(key: string): boolean {
  return /^([a-z0-9?/.,[\]+-]|Arrow(Up|Down|Left|Right)|Escape|Space|Home|End|((Control|Meta|ControlOrMeta|Shift|Alt)\+)+[kKjJ/.])$/i.test(key);
}

// ───────────────────────────── access ─────────────────────────────

/** Minimal robots.txt reading: longest matching rule wins, Allow beats Disallow on a tie, our own group beats "*". */
export function robotsAllows(robots: string, path: string, agent = 'cut'): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null, readingAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(#.*)?$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2];
    if (key === 'user-agent') {
      if (!readingAgents || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      readingAgents = true;
    } else if (key === 'allow' || key === 'disallow') {
      readingAgents = false;
      if (cur && value) cur.rules.push({ allow: key === 'allow', pattern: value });
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a === agent));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    const re = new RegExp('^' + r.pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$'));
    if (!re.test(path)) continue;
    if (!best || r.pattern.length > best.len || (r.pattern.length === best.len && r.allow)) best = { allow: r.allow, len: r.pattern.length };
  }
  return best ? best.allow : true;
}

export interface PageFacts { status: number; url: string; title: string; text: string; passwordFields: number; textLength: number; challengeFrame: boolean }

/** Recognises pages that ask a person to prove something. CUT stops there instead of working around them. */
export function accessProblem(p: PageFacts, supplied: URL): SiteError | null {
  const host = supplied.host;
  const text = `${p.title}\n${p.text}`.slice(0, 4000);
  const short = p.textLength < 1500;
  if (short && (p.challengeFrame || /just a moment|checking (if|your browser)|verify (that )?you('| a)re (a )?human|are you a robot|unusual traffic|enable javascript and cookies to continue|attention required|press (&|and) hold/i.test(text))) {
    return new SiteError('bot-check', `${host} asks visitors to prove they are human before showing the page, so CUT stopped there.`, 'If this is your site, run it locally or allow CUT past the check, then paste that address.');
  }
  if (p.status === 401 || p.status === 407) return new SiteError('login-required', `${host} asks for a sign-in before it shows this page. CUT does not sign in.`, 'Paste a public page, or run the site locally without the sign-in.');
  if (p.status === 403 || p.status === 451) return new SiteError('access-denied', `${host} refused to show this page (error ${p.status}).`, 'Paste a page that anyone can open.');
  if (p.status === 429) return new SiteError('access-denied', `${host} says there were too many visits. Wait a few minutes and try again.`);
  if (p.status === 404 || p.status === 410) return new SiteError('http-error', `There is no page at ${supplied.href} (error ${p.status}).`, 'Check the address.');
  if (p.status >= 400) return new SiteError('http-error', `${host} answered with an error (${p.status}) instead of the page.`, p.status >= 500 ? 'The site may be having trouble. Try again later.' : undefined);
  const path = (() => { try { return new URL(p.url).pathname; } catch { return ''; } })();
  const onLoginPath = /\/(log-?in|sign-?in|auth|sso|session\/new)(\/|$|\.)/i.test(path) && !/\/(log-?in|sign-?in|auth|sso)/i.test(supplied.pathname);
  if ((p.passwordFields > 0 && p.textLength < 900) || (onLoginPath && short)) {
    return new SiteError('login-required', `${host} shows a sign-in page first. CUT does not sign in.`, 'Paste a public page, or run the site locally without the sign-in.');
  }
  return null;
}
