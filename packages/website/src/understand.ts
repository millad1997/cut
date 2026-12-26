/** Works out what a page is: its name, its words, its look and its controls. Site text is only ever quoted, never obeyed. */
import { hashString, type Target } from '@cut/core';
import { Targets } from './actions.ts';
import type { SitePage, SiteSession } from './browser.ts';
import { throwIfAborted } from './errors.ts';
import { clearView } from './explore.ts';
import { classifyControl, mayOpen, neverTouch, readsAsInstruction, sameSite, turnsNoticeDown, type ControlKind } from './policy.ts';
import type { Box, PageControl, PageModel, PageText, Snapshot } from './types.ts';

export type CopyRole = 'headline' | 'heading' | 'lead' | 'body' | 'list' | 'quote' | 'price' | 'label';
export interface CopyBlock {
  text: string; role: CopyRole; level: number; rect: Box; selector: string; url: string;
  /** What a detail belongs to in a list of terms: "Open" for "10 pm to 4 am". */
  term?: string;
}
export interface SiteControl {
  target: Target; kind: ControlKind; control: PageControl;
  allowed: boolean; reason?: string;
  /** Looks seen in each state: background, text and border colour, opacity. */
  states?: Partial<Record<'default' | 'hover' | 'focus' | 'selected' | 'disabled', { background: string; color: string; border: string; opacity: string }>>;
}
export interface SiteClaim { text: string; url: string; selector: string; rect: Box }
export interface VisitedPage { url: string; title: string; fingerprint: string; headings: string[]; copy: CopyBlock[]; claims: SiteClaim[]; docHeight: number }

export interface SiteUnderstanding {
  url: string; title: string; lang: string;
  productName: string; description: string; headline: string;
  /** Read from the page's own wording. Empty when the page does not say. */
  audience: string; problem: string; promise: string;
  /** False when the page does not fit a phone; it is then filmed at desktop width. */
  phoneReady: boolean; phoneNote: string;
  page: PageModel;
  copy: CopyBlock[]; claims: SiteClaim[]; controls: SiteControl[];
  colors: string[]; fonts: string[];
  /** Cookie notices and the like, closed before anything is tried or filmed. */
  prelude: { target: Target; label: string }[];
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9"“£$€])/).map(clean).filter(Boolean);

/** The name people would call it, taken from metadata first and the page title second. */
export function productName(p: Pick<PageModel, 'siteName' | 'appName' | 'structured' | 'title' | 'ogTitle' | 'url'>, texts: string[]): string {
  const tidy = (s: string) => clean(s).slice(0, 60);
  if (p.siteName) return tidy(p.siteName);
  if (p.appName) return tidy(p.appName);
  const ld = p.structured.find((s) => /WebSite|WebApplication|SoftwareApplication|Product|Organization|LocalBusiness/i.test(s.type));
  if (ld) return tidy(ld.name);
  // "The Corner Shop, High Street": the page itself uses the short form.
  const [first, ...rest] = p.title.split(/,\s+/);
  if (rest.length && first.length >= 3 && first.length <= 40 && !/[|:]/.test(first) && texts.some((t) => t.includes(first) && !t.includes(p.title))) return tidy(first);
  const parts = p.title.split(/\s+[|–—·•-]\s+|:\s+/).map(clean).filter(Boolean);
  if (parts.length > 1) {
    const page = texts.join('\n').toLowerCase();
    // The name is usually the short part, and the page repeats it on its own (a logo, a footer).
    const alone = new Set(texts.map((t) => t.toLowerCase()));
    const score = (s: string) => (alone.has(s.toLowerCase()) ? 3 : 0) + (page.includes(s.toLowerCase()) ? 1 : 0) - s.split(' ').length * 0.4;
    return tidy([...parts].sort((a, b) => score(b) - score(a))[0]);
  }
  if (parts[0] && parts[0].length <= 40) return tidy(parts[0]);
  return new URL(p.url).hostname.replace(/^www\./, '');
}

const CLAIM = /\b(\d+(\.\d+)?\s?(%|x|×|times|hours?|minutes?|seconds?|days?)\b|fast(er|est)|best|easiest|simplest|cheapest|leading|only|first|trusted|loved by|used by|guarantee[ds]?|never|always|every(one|thing)?|instant(ly)?|in seconds|save[sd]?|free|secure|award|no\. ?1|#1|unlimited|automatic(ally)?|without)\b/i;
const PAIN = /\b(tired of|sick of|struggl\w+|frustrat\w+|hard(er)? to|can['’]t|cannot|never (matched|works?|fits?|agree)|waste[sd]?|too (many|much|long)|no more|stop \w+ing|without the|confus\w+|messy|chaos|problem|annoying|forget|otherwise)\b/i;

export function findClaims(copy: CopyBlock[]): SiteClaim[] {
  const out: SiteClaim[] = [];
  for (const c of copy) {
    if (c.role === 'label' || c.role === 'price' || c.role === 'quote') continue;
    for (const s of sentences(c.text)) if (s.length >= 12 && s.length <= 220 && CLAIM.test(s) && !/^(find|type|pick|choose|select|tap|click|try|see|get|enter|add|search)\b/i.test(s) && !s.endsWith('?') && !out.some((x) => x.text === s)) out.push({ text: s, url: c.url, selector: c.selector, rect: c.rect });
  }
  return out.slice(0, 24);
}

/** Visible copy with the job each piece does on the page. Text on controls is left out: it is an instruction, not a statement. */
export function readCopy(s: Snapshot): CopyBlock[] {
  const top = Math.max(0, ...s.texts.filter((t) => t.level).map((t) => t.fs));
  const head = s.texts.find((t) => t.level === 1) ?? s.texts.filter((t) => t.fs === top)[0];
  const out: CopyBlock[] = [];
  let leadTaken = false;
  for (const t of [...s.texts].sort((a, b) => a.r[1] - b.r[1] || a.r[0] - b.r[0])) {
    if (t.ofControl || t.field || !t.t || readsAsInstruction(t.t)) continue;
    let role: CopyRole = t.level ? 'heading' : t.tag === 'li' || t.role === 'listitem' ? 'list' : /blockquote/.test(t.k) || t.tag === 'q' ? 'quote' : /^[^\p{L}]*[$£€]\s?\d|\d\s?[$£€]$/u.test(t.t) && t.t.length < 24 ? 'price' : t.t.length < 24 && !/[.!?]$/.test(t.t) ? 'label' : 'body';
    const term = t.tag === 'dd' ? s.texts.filter((x) => x.tag === 'dt' && x.r[1] <= t.r[1] + 4).sort((a, b) => b.r[1] - a.r[1])[0]?.t : undefined;
    if (term) role = 'body';
    if (t === head) role = 'headline';
    else if (role === 'body' && !term && !leadTaken && head && t.r[1] >= head.r[1]) { role = 'lead'; leadTaken = true; }
    out.push({ text: t.t, role, level: t.level, rect: t.r, selector: t.k, url: s.url, ...(term ? { term } : {}) });
  }
  return out;
}

function readAudience(texts: string[]): string {
  for (const t of texts) {
    const who = /\bfor ((?:people|anyone|those|everyone|teams|parents) (?:who|that|with) [^.!?,;:]{3,50})/i.exec(t);
    if (who) return clean(who[1]);
    const m = /\b(?:made|built|designed|perfect|ideal|great|tools?|app|planner|software)?\s*for ((?:busy |small |new |home |young )?(?:[a-z-]+ ){0,2}(?:teams|people|friends|families|parents|teachers|students|developers|designers|freelancers|founders|businesses|agencies|creators|runners|cooks|bakers|travellers|travelers|writers|managers|groups|makers|gardeners|musicians|photographers|beginners|kids|couples))\b/i.exec(t);
    if (m && !/^(people|kids|groups|friends)$/i.test(m[1])) return clean(m[1]);
  }
  return '';
}

export function readStory(description: string, copy: CopyBlock[]): { audience: string; problem: string; promise: string } {
  const headline = copy.find((c) => c.role === 'headline')?.text ?? '', lead = copy.find((c) => c.role === 'lead')?.text ?? '';
  const lines = copy.filter((c) => c.role !== 'label' && c.role !== 'price' && c.role !== 'quote').flatMap((c) => sentences(c.text));
  const problem = lines.find((l) => l.endsWith('?') && l.length < 120) ?? lines.find((l) => PAIN.test(l) && l.length < 160) ?? '';
  return { audience: readAudience([description, headline, lead, ...lines]), problem, promise: description || lead || headline };
}

/** The first selector that still means the same control after a reload. */
export function steadyTarget(c: PageControl, reloaded: PageControl[]): Target {
  const twin = reloaded.filter((x) => x.role === c.role && x.name === c.name);
  const again = twin.length === 1 ? twin[0] : reloaded.find((x) => x.k === c.k && x.role === c.role);
  const selector = (again ? c.sels.find((s) => again.sels.includes(s)) : undefined) ?? c.sels[0];
  const peers = reloaded.filter((x) => x.role === c.role && x.name === c.name);
  const nth = peers.length > 1 && again ? peers.indexOf(again) : -1;
  return { selector, role: c.role, name: c.name, ...(nth >= 0 ? { nth } : {}) };
}

/** A button that says nothing about what it does. Beside a field for a message it sends the message. */
const VAGUE = /^\W*(go|ok|okay|enter|done|yes|los|fertig|weiter|→|➤|▶|»)?\W*$/i;
export function readControls(s: Snapshot, reloaded: Snapshot, site: URL, demo = false): SiteControl[] {
  const talks = new Set(s.controls.filter((c) => /^(textbox|searchbox|combobox)$/.test(c.role) && neverTouch(`${c.name} ${c.placeholder}`)).map((c) => c.scope));
  return s.controls.filter((c) => c.role !== 'link').map((control) => {
    let v = classifyControl({ ...control, form: control.form, pressed: control.pressed, download: control.download }, site, demo);
    if (demo && v.allow && v.kind === 'button' && VAGUE.test(control.name) && talks.has(control.scope)) v = { allow: false, kind: v.kind, reason: 'it could send what the field beside it holds' };
    return { target: steadyTarget(control, reloaded.controls), kind: v.kind, control, allowed: v.allow, ...(v.reason ? { reason: v.reason } : {}) };
  });
}

async function findNotice(sp: SitePage, session: SiteSession): Promise<SiteUnderstanding['prelude']> {
  const n = await sp.lib('notice');
  if (!n) return [];
  const b = n.buttons.find((x) => turnsNoticeDown(x.name) === 2) ?? n.buttons.find((x) => turnsNoticeDown(x.name) === 1);
  if (!b) { session.note('A cookie notice covers part of the page and only offers to accept. CUT did not accept it for you, so it stays in the picture.'); return []; }
  return [{ target: { selector: b.sel, name: b.name }, label: `Close the cookie notice (${b.name})` }];
}

export async function understand(session: SiteSession, sp: SitePage, page: PageModel, reload: (prelude: SiteUnderstanding['prelude']) => Promise<Snapshot>): Promise<{ site: SiteUnderstanding; snapshot: Snapshot; steady: Set<string> }> {
  const prelude = await findNotice(sp, session);
  await clearView(sp, new Targets(sp), prelude);
  const snapshot = await sp.snapshot();
  const reloaded = await reload(prelude);
  if (snapshot.texts.some((t) => readsAsInstruction(t.t)) || readsAsInstruction(page.description)) session.note('The page contains text written as instructions for software. CUT did not follow it and left it out of the facts.');
  if (readsAsInstruction(page.description)) page.description = '';
  const copy = readCopy(snapshot);
  const texts = snapshot.texts.map((t) => t.t).filter((t) => !readsAsInstruction(t));
  const wide = Math.max(page.layoutWidth, page.scrollWidth, snapshot.docW);
  const phoneReady = !sp.view.mobile || wide <= sp.view.width * 1.12;
  return {
    snapshot, steady: steadyWords(snapshot, reloaded),
    site: {
      url: page.url, title: page.title, lang: page.lang, productName: productName(page, texts), description: page.description, headline: copy.find((c) => c.role === 'headline')?.text ?? '',
      ...readStory(page.description, copy),
      phoneReady, phoneNote: phoneReady ? '' : page.hasViewportMeta ? `The page is ${wide} px wide on a ${sp.view.width} px phone, so it was filmed at desktop width.` : 'The page is not set up for phones, so it was filmed at desktop width.',
      page, copy, claims: findClaims(copy), controls: readControls(snapshot, reloaded, session.site, session.demo), colors: page.colors.map((c) => c.color), fonts: page.fonts.map((f) => f.family), prelude,
    },
  };
}

/** Moves over a few controls to record how each looks at rest, hovered, focused, selected and disabled. */
export async function readStates(sp: SitePage, controls: SiteControl[]): Promise<void> {
  const parse = (state: string) => { const [bg, , color, opacity, border] = state.split('/')[6].split('|'); return { background: bg, color, border, opacity }; };
  const seen = new Set<string>();
  for (const c of controls) {
    const look = `${c.kind}|${c.control.cls}`;
    if (seen.has(look) || seen.size >= 6) continue;
    seen.add(look);
    const sel = c.target.selector, at = await sp.lib('describe', sel);
    if (!at) continue;
    const name = c.control.disabled ? 'disabled' as const : c.control.checked || c.control.pressed || c.control.selected ? 'selected' as const : 'default' as const;
    c.states = { [name]: parse(at.state) };
    if (c.control.disabled) continue;
    const read = async () => { await sp.lib('tick', 2000); const d = await sp.lib('describe', sel); return d ? parse(d.state) : undefined; };
    await sp.mouse.move(at.box[0] + at.box[2] / 2, at.box[1] + at.box[3] / 2);
    c.states.hover = await read();
    await sp.mouse.move(0, 0);
    await sp.page.evaluate((s) => (window as any).__cut.el(s)?.focus({ preventScroll: true }), sel);
    c.states.focus = await read();
    await sp.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  }
}

/** Same-site pages a visitor would look at next: navigation first, no accounts, carts, files or anchors, and nothing that may act when it is opened. See mayOpen. */
export function pagesWorthVisiting(p: PageModel, site: URL, max = 4, demo = false): string[] {
  const here = new URL(p.url), seen = new Set([here.origin + here.pathname]), out: string[] = [];
  for (const l of [...p.links].sort((a, b) => Number(b.nav) - Number(a.nav))) {
    let u: URL;
    try { u = new URL(l.url); } catch { continue; }
    const key = u.origin + u.pathname;
    if (seen.has(key) || !sameSite(u, site) || !/^https?:$/.test(u.protocol)) continue;
    if (/\.(pdf|zip|dmg|exe|pkg|png|jpe?g|gif|svg|mp4|mp3|csv|xml|json|rss)$/i.test(u.pathname) || /\/(log-?in|log-?out|sign-?(in|up|out)|cart|checkout|account|auth|admin|privacy|terms|legal|cookies?|imprint)(\/|$|\.)/i.test(u.pathname)) continue;
    if (!mayOpen({ ...l, url: u }, site, demo)) continue;
    seen.add(key);
    out.push(key + u.search);
    if (out.length >= max) break;
  }
  return out;
}

export async function visit(session: SiteSession, sp: SitePage, url: string, signal?: AbortSignal): Promise<VisitedPage> {
  throwIfAborted(signal);
  const model = await sp.open(url), s = await sp.snapshot(), copy = readCopy(s);
  return { url: model.url, title: model.title, fingerprint: textFingerprint(s.texts), headings: copy.filter((c) => c.role === 'headline' || c.role === 'heading').map((c) => c.text), copy, claims: findClaims(copy), docHeight: s.docH };
}

/** What a page says every time it is opened. A clock or a ticker is not among it. */
export const steadyWords = (a: Pick<Snapshot, 'texts'>, b: Pick<Snapshot, 'texts'>): Set<string> => { const again = new Set(b.texts.filter((t) => !t.field).map((t) => t.t)); return new Set(a.texts.filter((t) => !t.field && again.has(t.t)).map((t) => t.t)); };
/** Words that used to stand there each time and are gone: something changed where the page keeps its data. */
export const wordsGone = (steady: Set<string>, now: Pick<Snapshot, 'texts'>): string[] => { const there = new Set(now.texts.map((t) => t.t)); return [...steady].filter((t) => !there.has(t)); };

export const textFingerprint = (texts: PageText[]): string => hashString(texts.filter((t) => !t.field).map((t) => t.t).join('\n'));
