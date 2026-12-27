/**
 * Code that runs inside the page. Each exported function is sent to the browser as source text, so it must be
 * self-contained: no imports at runtime, no references to anything outside itself.
 *
 * The page is never trusted: nothing read here is executed or followed, only returned as data.
 */
import type { ControlFacts } from './policy.ts';
import type { Activity, Box, GroupItem, ItemGroup, PageControl, PageModel, PageText, Snapshot, TrackedBox } from './types.ts';

/** Methods available in the page as `window.__cut`. */
export interface PageLib {
  snapshot(): Snapshot;
  model(): PageModel;
  tick(ms: number): { finite: number; infinite: number; videos: number };
  /** Moves playing videos forward by `ms`, picture by picture. A video that cannot be placed exactly is left to play. */
  seekVideos(ms: number): Promise<void>;
  /** Lets held videos play by themselves again. */
  releaseVideos(): void;
  activity(): Activity;
  boxes(targets: { id: string; sel: string }[]): TrackedBox[];
  selectorsFor(sel: string): string[];
  /** What an element is now, or null when nothing (or nothing visible) matches. */
  describe(sel: string): { role: string; name: string; tag: string; type: string; value: string; min: number; max: number; box: Box; state: string } | null;
  /** Finds visible controls by role and accessible name, returning a selector for each. */
  findByName(role: string, name: string): string[];
  /**
   * What an operation would act on right now, for the policy to judge: the control itself, a smaller control that sits where the
   * finger lands, and for Enter the button it stands for. Without a selector, whatever has the focus. Empty when there is none.
   */
  facts(sel: string | null, at?: { x?: number; y?: number; enter?: boolean }): ControlFacts[];
  /** Keys the page documents, with what it says about them. */
  keys(): PageModel['keys'];
  /** What a tap at the middle of an element would land on: null when it is the element itself. */
  coveredBy(sel: string, x: number, y: number): string | null;
  /** Where a person would put a finger on a wide control: on its tick or its label. Null when the middle is as good. */
  pressPoint(sel: string): [number, number] | null;
  scrollInfo(sel: string | null): { y: number; max: number; top: number; height: number; vh: number };
  scrollToY(y: number): void;
  revealInside(sel: string): void;
  matches(sel: string): { count: number; visible: number; text: string };
  pageText(): string;
  /** For short in-page snippets; elements cannot cross to Node. */
  el(sel: string): Element | null;
  /** A cookie or consent notice in front of the page, and its buttons. */
  notice(): { text: string; buttons: { sel: string; name: string }[] } | null;
  count(sel: string): number;
  fingerprint(sels: string[]): { text: string; dom: string; style: string };
}

/**
 * Runs before any page script. Removes the ways a page could act outside itself, makes chance repeatable,
 * and turns native smooth scrolling (which runs on real time) into scrolling driven by the page's own clock.
 */
export function guardPage(seed: number): void {
  const w = window as any;
  Object.defineProperty(w, '__cutTimers', { value: { set: w.setTimeout.bind(w), clear: w.clearTimeout.bind(w) }, enumerable: false });
  try { delete w.PaymentRequest; w.PaymentRequest = undefined; } catch { /* already absent */ }
  w.open = () => null;
  w.print = () => undefined;
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  type Pos = [Element, number, number];
  const native: Record<'into' | 'to' | 'by' | 'wto' | 'wby', (...args: any[]) => void> = { into: Element.prototype.scrollIntoView, to: Element.prototype.scrollTo, by: Element.prototype.scrollBy, wto: w.scrollTo, wby: w.scrollBy };
  const scrollers = (el: Element | null): Element[] => {
    const out: Element[] = [];
    for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1) out.push(e);
    const root = document.scrollingElement;
    if (root && !out.includes(root)) out.push(root);
    return out;
  };
  const glide = (from: Element | null, jump: () => void) => {
    const before: Pos[] = scrollers(from).map((e) => [e, e.scrollLeft, e.scrollTop]);
    jump();
    const moves = before.map(([e, x, y]) => ({ e, x, y, x1: e.scrollLeft, y1: e.scrollTop })).filter((m) => m.x !== m.x1 || m.y !== m.y1);
    for (const m of moves) native.to.call(m.e, { left: m.x, top: m.y, behavior: 'instant' } as ScrollToOptions);
    if (!moves.length) return;
    const t0 = performance.now(), dur = 450;
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / dur), k = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      for (const m of moves) native.to.call(m.e, { left: m.x + (m.x1 - m.x) * k, top: m.y + (m.y1 - m.y) * k, behavior: 'instant' } as ScrollToOptions);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const isSmooth = (o: unknown): o is ScrollToOptions => typeof o === 'object' && o !== null && (o as ScrollToOptions).behavior === 'smooth';
  Element.prototype.scrollIntoView = function (this: Element, o?: boolean | ScrollIntoViewOptions) {
    if (!isSmooth(o)) return native.into.call(this, o as ScrollIntoViewOptions);
    glide(this, () => native.into.call(this, { ...o, behavior: 'instant' } as ScrollIntoViewOptions));
  } as any;
  Element.prototype.scrollTo = function (this: Element, ...args: any[]) {
    if (!isSmooth(args[0])) return native.to.apply(this, args);
    glide(this, () => native.to.call(this, { ...args[0], behavior: 'instant' }));
  } as any;
  Element.prototype.scrollBy = function (this: Element, ...args: any[]) {
    if (!isSmooth(args[0])) return native.by.apply(this, args);
    glide(this, () => native.by.call(this, { ...args[0], behavior: 'instant' }));
  } as any;
  w.scrollTo = (...args: any[]) => (isSmooth(args[0]) ? glide(null, () => native.wto.call(w, { ...args[0], behavior: 'instant' })) : native.wto.apply(w, args));
  w.scrollBy = (...args: any[]) => (isSmooth(args[0]) ? glide(null, () => native.wby.call(w, { ...args[0], behavior: 'instant' })) : native.wby.apply(w, args));
}

export function installPageLib(): void {
  const w = window as any;
  if (w.__cut) return;
  const MAX_ELEMENTS = 12_000, MAX_ITEMS = 240, MAX_GROUPS = 80;
  const clean = (s: string | null | undefined) => (s ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  // ── the page kept calm for filming ──
  const sheet = new CSSStyleSheet();
  // The caret blinks on real time; scroll-behavior would bypass the page clock.
  sheet.replaceSync('*{caret-color:transparent!important;scroll-behavior:auto!important}');
  const roots: (Document | ShadowRoot)[] = [document];
  let mutations = 0;
  const observer = new MutationObserver((list) => { mutations += list.length; });
  const adopt = (root: Document | ShadowRoot) => {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  adopt(document);
  document.addEventListener('input', () => { mutations++; }, true);

  // ── finding elements, through open shadow roots ──
  const noteRoot = (r: ShadowRoot) => { if (!roots.includes(r)) { roots.push(r); adopt(r); } };
  const kids = (el: Element): Element[] => {
    if (el.shadowRoot) { noteRoot(el.shadowRoot); return [...el.shadowRoot.children]; }
    if (el.tagName === 'SLOT') { const a = (el as HTMLSlotElement).assignedElements(); if (a.length) return a; }
    return [...el.children];
  };
  const all = (sel: string): Element[] => {
    const parts = sel.split(' >>> ');
    try {
      if (parts.length > 1) {
        let scope: ParentNode = document;
        for (let i = 0; i < parts.length; i++) {
          const el: Element | null = scope.querySelector(parts[i]);
          if (!el) return [];
          if (i === parts.length - 1) return [el];
          if (!el.shadowRoot) return [];
          scope = el.shadowRoot;
        }
      }
      return roots.flatMap((r) => [...r.querySelectorAll(sel)]);
    } catch { return []; }
  };
  const one = (sel: string): Element | null => all(sel)[0] ?? null;

  const esc = (s: string) => CSS.escape(s);
  const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const steadyId = (id: string) => id.length > 0 && id.length < 60 && !/^[:«]|:r|\d{4,}|[0-9a-f]{8,}|^(radix|headlessui|mui|ember|react-|__|cdk-|ng-|chakra)/i.test(id);
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    let e: Element | null = el;
    while (e) {
      const root = e.getRootNode() as Document | ShadowRoot;
      if (e.id && steadyId(e.id) && root.querySelectorAll(`#${esc(e.id)}`).length === 1) { parts.unshift(`#${esc(e.id)}`); }
      else {
        const tag = e.tagName.toLowerCase();
        const p: Element | ShadowRoot | null = e.parentElement ?? (root instanceof ShadowRoot ? root : null);
        if (!p) { parts.unshift(tag); break; }
        let n = 1;
        for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) n++;
        parts.unshift(`${tag}:nth-of-type(${n})`);
        if (tag === 'body') break;
        if (!e.parentElement && root instanceof ShadowRoot) return `${pathOf(root.host)} >>> ${parts.join(' > ')}`;
        e = e.parentElement;
        continue;
      }
      if (root instanceof ShadowRoot) return `${pathOf(root.host)} >>> ${parts.join(' > ')}`;
      break;
    }
    return parts.join(' > ');
  };
  const selectorsOf = (el: Element): string[] => {
    const tag = el.tagName.toLowerCase(), out: string[] = [];
    const add = (s: string) => { if (!out.includes(s) && all(s).length === 1) out.push(s); };
    if (el.id && steadyId(el.id)) add(`#${esc(el.id)}`);
    for (const a of ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa']) { const v = el.getAttribute(a); if (v) add(`[${a}=${quote(v)}]`); }
    const name = el.getAttribute('name'), value = el.getAttribute('value');
    if (name) { add(`${tag}[name=${quote(name)}]`); if (value !== null) add(`${tag}[name=${quote(name)}][value=${quote(value)}]`); }
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 80) add(`${tag}[aria-label=${quote(aria)}]`);
    for (const a of [...el.attributes]) if (/^data-(id|name|value|key|option|item|index|slug|type|action|filter|tab)$/.test(a.name) && a.value && a.value.length < 60) add(`${tag}[${a.name}=${quote(a.value)}]`);
    const path = pathOf(el);
    if (!out.includes(path)) out.push(path);
    return out;
  };

  // ── reading styles ──
  const visible = (el: Element): boolean => {
    if (!(el as any).checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return getComputedStyle(el).display === 'contents' || (r.width > 0 || r.height > 0) && el.childElementCount > 0 && getComputedStyle(el).overflow === 'visible';
    return r.right + scrollX > 0 && r.bottom + scrollY > 0;
  };
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect(), f = (n: number) => Math.round(n * 100) / 100;
    return [f(r.left + scrollX), f(r.top + scrollY), f(r.width), f(r.height)];
  };
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const colorCache = new Map<string, [number, number, number, number]>();
  /** Any CSS colour (including oklch and color()) as sRGB 0..255 plus alpha 0..1. */
  const rgba = (c: string): [number, number, number, number] => {
    const hit = colorCache.get(c);
    if (hit) return hit;
    let v: [number, number, number, number];
    const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(c);
    if (m) v = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    else { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; }
    colorCache.set(c, v);
    return v;
  };
  const hex = (c: string) => '#' + rgba(c).slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const contrast = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** Colourfulness by eye: a dark brown is saturated but not colourful. */
  const chroma = ([r, g, b]: number[]) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const saturation = ([r, g, b]: number[]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  const backdrop = (el: Element): [number, number, number, number] => {
    for (let e: Element | null = el; e; e = e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null)) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0.5) return c; }
    return [255, 255, 255, 1];
  };

  const fontCache = new Map<string, boolean>();
  /** Whether a named font is really there: only then does text measure differently from both fallbacks. */
  const hasFont = (name: string): boolean => {
    let hit = fontCache.get(name);
    if (hit === undefined) {
      const width = (f: string) => { pen.font = `40px ${f}`; return pen.measureText('mmMWli10@&gQ').width; };
      const q = `"${name.replace(/["\\]/g, '')}"`;
      hit = width(`${q}, monospace`) !== width('monospace') || width(`${q}, serif`) !== width('serif');
      fontCache.set(name, hit);
    }
    return hit;
  };

  // ── roles and names ──
  const IMPLICIT: Record<string, string> = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button', nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', aside: 'complementary', form: 'form', table: 'table', ul: 'list', ol: 'list', li: 'listitem', img: 'img', output: 'status', dialog: 'dialog', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', progress: 'progressbar', meter: 'meter', fieldset: 'group', article: 'article', td: 'cell', th: 'columnheader', tr: 'row' };
  const INPUT_ROLE: Record<string, string> = { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox', button: 'button', submit: 'button', reset: 'button', image: 'button', hidden: '' };
  const roleOf = (el: Element): string => {
    const r = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (r) return r;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') return INPUT_ROLE[(el as HTMLInputElement).type] ?? 'textbox';
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
    return IMPLICIT[tag] ?? '';
  };
  const byIds = (ids: string | null) => clean((ids ?? '').split(/\s+/).map((i) => (i ? document.getElementById(i)?.textContent ?? '' : '')).join(' '));
  /** Text of an element without its form fields' options and without hidden parts. */
  const faceText = (el: Element) => clean((el as HTMLElement).innerText ?? el.textContent);
  /** The same, with its lines kept apart: "Gas 7 · 425 °F" reads as two facts, "Gas 7 425 °F" as a mistake. */
  const linesText = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? '').split(/\n+/).map(clean).filter(Boolean).join(' · ');
  const labelsOf = (el: Element): HTMLElement[] => [...(((el as HTMLInputElement).labels as NodeListOf<HTMLElement> | null) ?? [])];
  const nameOf = (el: Element): string => {
    const direct = byIds(el.getAttribute('aria-labelledby')) || clean(el.getAttribute('aria-label'));
    if (direct) return clip(direct, 160);
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const type = (el as HTMLInputElement).type;
      const l = labelsOf(el).map((x) => {
        const c = x.cloneNode(true) as HTMLElement;
        c.querySelectorAll('input,select,textarea,script,style').forEach((n) => n.remove());
        return clean(c.textContent);
      }).filter(Boolean).join(' ');
      if (l) return clip(l, 160);
      if (type === 'submit' || type === 'button' || type === 'reset') return clean((el as HTMLInputElement).value) || type;
      return clip(clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name')), 160);
    }
    const img = el.querySelector('img[alt],svg[aria-label],svg title');
    return clip(faceText(el) || clean(el.getAttribute('title')) || clean(img?.getAttribute('alt') ?? img?.getAttribute('aria-label') ?? img?.textContent), 160);
  };
  /** Checkboxes are often invisible under a styled label: the label is then what a person sees and taps. */
  const faceOf = (el: Element): Element | null => {
    const tiny = (e: Element) => { const r = e.getBoundingClientRect(); return r.width < 8 || r.height < 8; };
    if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test((el as HTMLInputElement).type)) {
      const l = labelsOf(el).find((x) => visible(x) && !tiny(x));
      if (l) return l;
    }
    return visible(el) && !tiny(el) ? el : null;
  };
  const tri = (v: string | null): boolean | null => (v === 'true' ? true : v === 'false' ? false : null);

  const CONTROL = 'button,input,select,textarea,summary,a[href],[role=button],[role=checkbox],[role=switch],[role=radio],[role=tab],[role=slider],[role=option],[role=menuitemcheckbox],[role=menuitemradio],[role=spinbutton],[role=combobox],[role=textbox],[contenteditable=true],[aria-pressed]';
  const formFacts = (el: Element): PageControl['form'] => {
    const f = (el as HTMLInputElement).form ?? el.closest('form');
    if (!f) return null;
    const fields = [...f.elements].filter((x) => /^(INPUT|SELECT|TEXTAREA)$/.test(x.tagName) && (x as HTMLInputElement).type !== 'hidden') as HTMLInputElement[];
    return { method: f.getAttribute('method') || 'get', action: f.getAttribute('action') ? (f as HTMLFormElement).action : '', hasPassword: fields.some((x) => x.type === 'password'), fields: fields.map((x) => nameOf(x) || x.name), fieldTypes: fields.map((x) => x.type) };
  };

  const groupLabel = (start: Element): { text: string; from: ItemGroup['labelFrom'] } => {
    let e: Element | null = start;
    for (let up = 0; e && up < 5 && e !== document.body; up++, e = e.parentElement) {
      const aria = byIds(e.getAttribute('aria-labelledby')) || clean(e.getAttribute('aria-label'));
      if (aria && aria.length < 80) return { text: aria, from: 'aria' };
      if (e.tagName === 'FIELDSET') { const l = e.querySelector(':scope > legend'); if (l && clean(l.textContent)) return { text: clip(clean(l.textContent), 80), from: 'legend' }; }
      if (e.tagName === 'TABLE') { const c = (e as HTMLTableElement).caption; if (c && clean(c.textContent)) return { text: clip(clean(c.textContent), 80), from: 'caption' }; }
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
        const h = s.matches('h1,h2,h3,h4,h5,h6,[role=heading]') ? s : s.querySelector('h1,h2,h3,h4,h5,h6,[role=heading]');
        if (h && visible(h) && clean(h.textContent)) return { text: clip(faceText(h), 80), from: 'heading' };
        const t = visible(s) && !s.querySelector(CONTROL) && !s.matches(CONTROL) ? faceText(s) : '';
        if (t && t.length < 48 && s.children.length <= 2) return { text: t, from: 'label' };
      }
    }
    return { text: '', from: '' };
  };
  const words = (el: Element | null) => (el ? clean([el.id, el.getAttribute('class'), el.getAttribute('data-testid'), el.getAttribute('name')].join(' ')).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 2) : []);

  // ── item state ──
  const lookOf = (el: Element): string => {
    const s = getComputedStyle(el);
    const c = (v: string) => (rgba(v)[3] < 0.02 ? '-' : v.replace(/\s/g, ''));
    return [c(s.backgroundColor), s.backgroundImage === 'none' ? '' : 'img', c(s.color), s.opacity, s.borderTopWidth === '0px' ? '-' : c(s.borderTopColor), s.textDecorationLine === 'none' ? '' : s.textDecorationLine, s.boxShadow === 'none' ? '' : 'sh', s.outlineStyle === 'none' ? '' : c(s.outlineColor), s.filter === 'none' ? '' : s.filter, s.display === 'none' || s.visibility === 'hidden' ? 'off' : ''].join('|');
  };
  const itemOf = (el: Element): GroupItem => {
    const inner = [...el.querySelectorAll('*')].slice(0, 6);
    const input = el.matches('input') ? el as HTMLInputElement : el.querySelector<HTMLInputElement>('input[type=checkbox],input[type=radio]');
    const st = (n: string) => tri(el.getAttribute(n));
    const disabled = (el as HTMLButtonElement).disabled === true || st('aria-disabled') === true;
    const checked = Boolean(input?.checked) || st('aria-checked') === true || st('aria-pressed') === true || st('aria-selected') === true || (el.hasAttribute('aria-current') && el.getAttribute('aria-current') !== 'false');
    const s = getComputedStyle(el), bg = backdrop(el), own = rgba(s.backgroundColor);
    let opacity = 1;
    for (let e: Element | null = el, i = 0; e && i < 4; e = e.parentElement, i++) opacity *= Number(getComputedStyle(e).opacity);
    const deepest = inner.find((x) => [...x.childNodes].some((n) => n.nodeType === 3 && clean(n.textContent))) ?? el;
    const cr = contrast(rgba(getComputedStyle(deepest).color), backdrop(deepest));
    const struck = [el, ...inner].some((x) => getComputedStyle(x).textDecorationLine.includes('line-through'));
    const emph = opacity * (Math.log2(cr) / 4.4) + (own[3] > 0.1 ? own[3] * saturation(own) * 0.8 : 0) + (contrast(bg, backdrop(el.parentElement ?? el)) - 1) * 0.12 + (s.boxShadow !== 'none' || s.outlineStyle !== 'none' ? 0.15 : 0) + (Number(s.fontWeight) >= 600 ? 0.08 : 0) - (disabled ? 0.6 : 0) - (struck ? 0.4 : 0);
    const after = getComputedStyle(el, '::after').content, before = getComputedStyle(el, '::before').content;
    const t = clip(faceText(el), 120);
    return {
      k: pathOf(el), t, name: clip(clean(el.getAttribute('aria-label')) || t || nameOf(el), 120), r: boxOf(el),
      sig: [lookOf(el), ...inner.map(lookOf), before === 'none' ? '' : before, after === 'none' ? '' : after, disabled ? 'D' : '', checked ? 'C' : ''].join('/'),
      emph: Math.round(emph * 1000) / 1000,
      flags: { disabled, checked, dim: opacity < 0.7 || cr < 2.2, struck, interactive: el.matches(CONTROL) || Boolean(input) }, cls: clean(el.getAttribute('class')),
    };
  };

  // ── groups: found once, then followed so that emptied lists still count as zero ──
  interface Known { key: string; container: Element | null; path: string; tag: string; matrix: boolean; rowTag: string }
  const known = new Map<string, Known>();
  const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|BR|HR|OPTION|OPTGROUP|LINK|META|SOURCE|PATH|G|CIRCLE|LINE|RECT|DEFS|USE|COL|COLGROUP|TITLE|LEGEND|CAPTION)$/i;
  const PROSE = /^(P|H1|H2|H3|H4|H5|H6|PRE|CODE|BLOCKQUOTE|LABEL|BUTTON|A|SPAN|SELECT|SVG|HEAD)$/i;
  const peersIn = (p: Element, tag: string) => kids(p).filter((c) => c.tagName === tag);
  const shownPeers = (p: Element, tag: string) => peersIn(p, tag).filter((c) => visible(c));
  const mainTag = (p: Element): { tag: string; n: number } | null => {
    const n = new Map<string, number>();
    for (const c of kids(p)) if (!SKIP.test(c.tagName) && (visible(c) || getComputedStyle(c).display === 'contents')) n.set(c.tagName, (n.get(c.tagName) ?? 0) + 1);
    let best: { tag: string; n: number } | null = null;
    for (const [tag, k] of n) if (k >= 3 && (!best || k > best.n)) best = { tag, n: k };
    return best;
  };
  const discover = (elements: Element[]) => {
    const base = new Map<Element, { tag: string; n: number }>();
    for (const p of elements) {
      if (PROSE.test(p.tagName) || known.size > MAX_GROUPS) continue;
      const m = mainTag(p);
      if (m && m.n <= MAX_ITEMS && p !== document.body) base.set(p, m);
    }
    const inMatrix = new Set<Element>();
    for (const [p, m] of base) {
      const rows = peersIn(p, m.tag).filter((r) => base.has(r));
      if (rows.length < 2 || rows.length < m.n - 1) continue;
      const tags = rows.map((r) => base.get(r)!.tag), tag = tags.sort((a, b) => tags.filter((t) => t === b).length - tags.filter((t) => t === a).length)[0];
      // Rows of one grid hold the same number of the same thing and sit in line with each other. A header row may differ.
      const body = rows.filter((r) => base.get(r)!.tag === tag), cell = base.get(body[0])!;
      if (body.length < 2 || body.length < m.n - 2 || !body.every((r) => Math.abs(base.get(r)!.n - cell.n) <= 1)) continue;
      const first = shownPeers(body[0], tag), second = shownPeers(body[1], tag);
      if (first.length < 3 || second.length < 3 || Math.abs(first[1].getBoundingClientRect().left - second[1].getBoundingClientRect().left) > 4) continue;
      // Single rows stay on the list too: grids often end in a row that sums the others up. Big tables would only add noise.
      if (body.length > 12) body.forEach((r) => inMatrix.add(r));
      const path = pathOf(p), key = `${path} » ${m.tag} » ${tag}`.toLowerCase();
      if (!known.has(key)) known.set(key, { key, container: p, path, tag, matrix: true, rowTag: m.tag });
    }
    for (const [p, m] of base) {
      if (inMatrix.has(p)) continue;
      const path = pathOf(p), key = `${path} » ${m.tag}`.toLowerCase();
      if (!known.has(key)) known.set(key, { key, container: p, path, tag: m.tag, matrix: false, rowTag: '' });
    }
  };
  const nearestAbove = (texts: PageText[], cx: number, top: number, limit: number) => {
    let best: PageText | null = null;
    for (const t of texts) if (t.r[0] <= cx && t.r[0] + t.r[2] >= cx && t.r[1] + t.r[3] <= top + 2 && top - t.r[1] - t.r[3] < limit && t.r[2] < 260 && (!best || t.r[1] > best.r[1])) best = t;
    return best?.t ?? '';
  };
  const readGroup = (g: Known, texts: PageText[]): ItemGroup | null => {
    const p = g.container?.isConnected ? g.container : one(g.path);
    if (!p) return { key: g.key, container: g.path, sel: g.path, kind: g.matrix ? 'matrix' : 'list', label: '', labelFrom: '', hints: [], rows: 0, cols: 0, rowLabels: [], colLabels: [], items: [] };
    g.container = p;
    const lab = groupLabel(p);
    const items: GroupItem[] = [], rowLabels: string[] = [];
    let rows = 0, cols = 0;
    if (g.matrix) {
      for (const row of peersIn(p, g.rowTag.toUpperCase())) {
        const cells = shownPeers(row, g.tag);
        if (!cells.length) continue;
        cells.forEach((c, i) => items.push({ ...itemOf(c), row: rows, col: i }));
        const head = kids(row).find((c) => c.tagName !== g.tag && visible(c) && faceText(c));
        const r = row.getBoundingClientRect();
        const left = head ? faceText(head) : texts.filter((t) => t.r[1] + t.r[3] / 2 > r.top + scrollY && t.r[1] + t.r[3] / 2 < r.bottom + scrollY && t.r[0] + t.r[2] <= cells[0].getBoundingClientRect().left + scrollX + 1).map((t) => t.t)[0] ?? '';
        rowLabels.push(clip(left, 60));
        cols = Math.max(cols, cells.length);
        rows++;
      }
    } else {
      for (const c of peersIn(p, g.tag)) if (getComputedStyle(c).display === 'contents' ? kids(c).some(visible) : visible(c)) items.push(itemOf(c));
      if (items.length > 1) {
        // Bare cells are known by the heading of their column.
        for (const i of items) if (!i.name) i.name = clip(nearestAbove(texts, i.r[0] + i.r[2] / 2, i.r[1], 700), 60);
        const tops = [...new Set(items.map((i) => Math.round(i.r[1] / 4)))];
        rows = tops.length; cols = Math.max(...tops.map((t) => items.filter((i) => Math.round(i.r[1] / 4) === t).length));
      } else { rows = items.length; cols = items.length; }
    }
    const colLabels: string[] = [];
    if (g.matrix && items.length) {
      const top = items[0].r[1];
      for (let c = 0; c < cols; c++) { const it = items.find((i) => i.col === c)!; colLabels.push(clip(nearestAbove(texts, it.r[0] + it.r[2] / 2, top, 90), 60)); }
    }
    const first = items[0] ? one(items[0].k) : null;
    return { key: g.key, container: g.path, sel: selectorsOf(p)[0], kind: g.matrix ? 'matrix' : 'list', label: lab.text, labelFrom: lab.from, hints: [...new Set([...words(p), ...words(p.parentElement), ...words(first)])].slice(0, 24), rows, cols, rowLabels, colLabels, items };
  };

  const held = new Set<HTMLVideoElement>(), free = new WeakSet<HTMLVideoElement>();
  const media = w.HTMLMediaElement.prototype, reallyPaused = Object.getOwnPropertyDescriptor(media, 'paused')!.get!, reallyPause = media.pause;
  const isPaused = (v: HTMLVideoElement): boolean => reallyPaused.call(v) as boolean, hush = (e: Event) => e.stopImmediatePropagation();
  /**
   * From here on the clock moves this video. To the page it goes on playing: a page that heard of the pause would show its player
   * stopped, with a play button over a moving picture.
   */
  const hold = (v: HTMLVideoElement): void => {
    if (!held.has(v)) {
      held.add(v);
      v.addEventListener('pause', hush, true);
      Object.defineProperty(v, 'paused', { configurable: true, get: () => false });
      v.pause = () => letGo(v);
    }
    reallyPause.call(v);
  };
  /** The video stands still for the page too. */
  const letGo = (v: HTMLVideoElement, quiet = false): void => {
    if (!held.delete(v)) return;
    v.removeEventListener('pause', hush, true);
    delete (v as { paused?: boolean }).paused; delete (v as { pause?: () => void }).pause;
    if (!quiet) v.dispatchEvent(new Event('pause'));
  };
  // Saved before the page clock took over: waiting for a decoder is real time.
  const realTimeout: (f: () => void, ms: number) => number = w.__cutTimers?.set ?? w.setTimeout.bind(w), realClear: (t: number) => void = w.__cutTimers?.clear ?? w.clearTimeout.bind(w);

  // ── snapshot ──
  const walk = (): { list: Element[]; truncated: boolean } => {
    const list: Element[] = [];
    const stack: Element[] = document.body ? [document.body] : [];
    while (stack.length && list.length < MAX_ELEMENTS) {
      const e = stack.pop()!;
      if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IFRAME)$/.test(e.tagName)) continue;
      const s = getComputedStyle(e);
      if (s.display === 'none') continue;
      list.push(e);
      const k = kids(e);
      for (let i = k.length - 1; i >= 0; i--) stack.push(k[i]);
    }
    return { list, truncated: stack.length > 0 };
  };
  const inline = (s: CSSStyleDeclaration) => s.display === 'inline' || s.display === 'contents' || s.display.startsWith('ruby');
  const liveRoot = (e: Element) => { const r = e.closest('[aria-live]:not([aria-live=off]),[role=status],[role=alert],[role=log],output'); return r ? pathOf(r) : ''; };
  const readTexts = (elements: Element[]): PageText[] => {
    const blocks = new Map<Element, string[]>();
    for (const e of elements) {
      for (const n of e.childNodes) {
        if (n.nodeType !== 3 || !clean(n.textContent)) continue;
        if (/^(SELECT|OPTION|TEXTAREA|TITLE|DESC)$/i.test(e.tagName)) continue;
        let b: Element = e;
        while (b.parentElement && inline(getComputedStyle(b)) && !/^(text|a|button|label|output|td|th|li|dt|dd|h\d)$/i.test(b.tagName)) b = b.parentElement;
        const parts = blocks.get(b) ?? [];
        parts.push(n.textContent!);
        blocks.set(b, parts);
      }
    }
    const out: PageText[] = [];
    for (const [b, parts] of blocks) {
      if (!visible(b)) continue;
      const s = getComputedStyle(b);
      const control = b.closest(CONTROL) ?? b.closest('label');
      let t = clean(parts.join(' '));
      // innerText applies text-transform and keeps inline order; use it when the block holds nothing but inline text.
      if (![...b.querySelectorAll('*')].some((x) => !inline(getComputedStyle(x)))) t = faceText(b) || t;
      if (!t) continue;
      const m = /^h([1-6])$/i.exec(b.tagName);
      out.push({
        k: pathOf(b), t: clip(t, 400), r: boxOf(b), fs: Math.round(parseFloat(s.fontSize) * 10) / 10, fw: Number(s.fontWeight), color: hex(s.color), bg: hex(`rgb(${backdrop(b).slice(0, 3).join(', ')})`),
        tag: b.tagName.toLowerCase(), role: roleOf(b), live: liveRoot(b),
        level: m ? Number(m[1]) : b.getAttribute('role') === 'heading' ? Number(b.getAttribute('aria-level') ?? 2) : 0, ...(control ? { ofControl: true } : {}),
      });
    }
    for (const e of elements) {
      if (!/^(INPUT|TEXTAREA)$/.test(e.tagName) || /^(checkbox|radio|button|submit|reset|hidden|password|file|image)$/.test((e as HTMLInputElement).type) || !visible(e)) continue;
      const s = getComputedStyle(e);
      out.push({ k: pathOf(e), t: clip(clean((e as HTMLInputElement).value), 400), r: boxOf(e), fs: parseFloat(s.fontSize), fw: Number(s.fontWeight), color: hex(s.color), bg: hex(`rgb(${backdrop(e).slice(0, 3).join(', ')})`), tag: e.tagName.toLowerCase(), role: roleOf(e), live: liveRoot(e), level: 0, field: true, ofControl: true });
    }
    return out;
  };
  const scopeOf = (el: Element) => { const s = el.closest('form,fieldset,section,article,[role=group],[role=region],main'); return s ? pathOf(s) : 'body'; };
  const typeOf = (e: Element) => (e.getAttribute('type') ?? (e.tagName === 'BUTTON' ? (e as HTMLButtonElement).type : e.tagName === 'INPUT' ? 'text' : '')).toLowerCase();
  /** Names a control goes by without showing them: its own, those of the icon in it, and the function a click calls. */
  const hintsOf = (e: Element): string => {
    const own = ['id', 'class', 'title', 'name', 'value', 'data-testid', 'data-test', 'data-action', 'data-icon', 'data-method', 'formaction', 'aria-label', 'aria-describedby'].map((a) => e.getAttribute(a));
    const inside = [...e.querySelectorAll('svg,use,i,span,img,title')].slice(0, 12).flatMap((x) => [x.getAttribute('class'), x.id, x.getAttribute('data-icon'), x.getAttribute('data-lucide'), x.getAttribute('aria-label'), x.getAttribute('title'), x.getAttribute('alt'), x.getAttribute('href') ?? x.getAttribute('xlink:href'), x.tagName === 'IMG' ? x.getAttribute('src')?.slice(0, 200).split('/').pop() : null, x.tagName.toLowerCase() === 'title' ? x.textContent : null]);
    return clip([...own, ...inside, /^\s*(?:return\s+)?([\w$]+)\s*\(/.exec(e.getAttribute('onclick') ?? '')?.[1]].map(clean).filter(Boolean).join(' '), 600);
  };
  const ENTRY = 'li,tr,[role=row],[role=listitem]';
  /**
   * One of several alike buttons, one for each entry: the same name again beside another entry, or the only button of its kind in each. Chips
   * that hold nothing but their own name are not entries, and neither are buttons that only open the part below them.
   */
  const perRecord = (e: Element): boolean => {
    if (e.hasAttribute('aria-expanded') || e.tagName === 'SUMMARY') return false;
    const plain = (t: string) => t.replace(/\d+/g, '0'), name = plain(nameOf(e)), kind = `${e.tagName.toLowerCase()}${[...e.classList].map((c) => `.${esc(c)}`).join('')}`;
    for (let box = e.parentElement, up = 0; box && up < 8 && box !== document.body; box = box.parentElement, up++) {
      const alone = clean(faceText(box)).replace(clean(faceText(e)), '').trim() === '';
      if (alone) continue;
      if (box.matches(ENTRY)) return true;
      const others = [...(box.parentElement?.children ?? [])].filter((x) => x !== box && x.tagName === box!.tagName);
      const same = others.map((o) => [...o.querySelectorAll(kind)]);
      if (same.some((list) => list.some((x) => plain(nameOf(x)) === name))) return true;
      // Other names, as in "Pay Ada" and "Pay Tom". Two tools side by side also have a button each, so it takes three.
      if (box.querySelectorAll(kind).length === 1 && same.filter((list) => list.length === 1).length >= 2) return true;
    }
    return false;
  };
  /** Everything the policy goes by. Planning reads it from the snapshot and every touch reads it again, so both have to see the same. */
  const factsOf = (e: Element) => ({
    role: roleOf(e), name: nameOf(e), tag: e.tagName.toLowerCase(), type: typeOf(e), disabled: (e as HTMLInputElement).disabled === true || e.getAttribute('aria-disabled') === 'true', pressed: tri(e.getAttribute('aria-pressed')),
    inputName: e.getAttribute('name') ?? '', autocomplete: e.getAttribute('autocomplete') ?? '', form: formFacts(e), href: e.tagName === 'A' ? (e as HTMLAnchorElement).href : '', download: e.hasAttribute('download'),
    hints: hintsOf(e), perRecord: roleOf(e) === 'button' && e.getAttribute('aria-pressed') === null && perRecord(e),
  });
  const deepHit = (x: number, y: number): Element | null => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
    return hit;
  };
  const readKeys = (): PageModel['keys'] => {
    const keys: PageModel['keys'] = [];
    for (const e of document.querySelectorAll('kbd,[aria-keyshortcuts]')) {
      const key = e.tagName === 'KBD' ? clean(e.textContent) : clean(e.getAttribute('aria-keyshortcuts'));
      if (key && key.length < 24 && !keys.some((k) => k.key === key)) keys.push({ key, hint: clip(e.tagName === 'KBD' ? clean((e.closest('p,li,label,div') ?? e).textContent) : nameOf(e), 120) });
    }
    for (const t of document.body ? (document.body.innerText.match(/\b(press|hit)\s+(the\s+)?["'“]?([A-Z?/]|space|esc(ape)?|enter|arrow keys?)["'”]?(?=[\s.,)!]|$)[^.\n]{0,60}/gi) ?? []) : []) {
      const key = /\b(?:press|hit)\s+(?:the\s+)?["'“]?([A-Za-z?/]+)/i.exec(t)?.[1];
      if (key && !keys.some((k) => k.key.toLowerCase() === key.toLowerCase())) keys.push({ key, hint: clip(clean(t), 120) });
    }
    return keys;
  };
  const readControls = (elements: Element[]): PageControl[] => {
    const out: PageControl[] = [];
    for (const e of elements) {
      if (!e.matches(CONTROL) || out.length >= 400) continue;
      if ((e as HTMLInputElement).type === 'hidden') continue;
      const face = faceOf(e);
      if (!face) continue;
      const i = e as HTMLInputElement, tag = e.tagName.toLowerCase();
      const isBox = tag === 'input' && /^(checkbox|radio)$/.test(i.type);
      const holder = isBox ? (face === e ? e.parentElement : face.parentElement) : e.parentElement;
      const outer = holder && holder.childElementCount === 1 && holder.parentElement ? holder.parentElement : holder;
      const dl = tag === 'input' && i.list ? [...i.list.options].map((o) => o.value).slice(0, 20) : [];
      out.push({
        ...factsOf(e), k: pathOf(e), sels: selectorsOf(e),
        value: i.type === 'password' ? '' : clip(String(i.value ?? e.getAttribute('aria-valuenow') ?? ''), 200),
        checked: isBox ? i.checked : tri(e.getAttribute('aria-checked')), selected: tri(e.getAttribute('aria-selected')),
        expanded: tag === 'summary' ? (e.parentElement as HTMLDetailsElement).open === true : tri(e.getAttribute('aria-expanded')),
        r: boxOf(face), parent: outer ? pathOf(outer) : '', scope: scopeOf(e), label: outer ? groupLabel(outer).text : '',
        placeholder: clean(e.getAttribute('placeholder')), min: e.getAttribute('min') ?? e.getAttribute('aria-valuemin') ?? '', max: e.getAttribute('max') ?? e.getAttribute('aria-valuemax') ?? '', step: e.getAttribute('step') ?? '', pattern: e.getAttribute('pattern') ?? '',
        list: dl,
        options: tag === 'select' ? [...(e as unknown as HTMLSelectElement).options].filter((o) => !o.disabled).slice(0, 60).map((o) => ({ value: o.value, label: clean(o.textContent) })) : [],
        keys: e.getAttribute('aria-keyshortcuts') ?? '', cls: clean(e.getAttribute('class')),
      });
    }
    return out;
  };

  const lib: PageLib = {
    snapshot() {
      const { list, truncated } = walk();
      const texts = readTexts(list);
      discover(list);
      const groups = [...known.values()].map((g) => readGroup(g, texts)).filter((g): g is ItemGroup => g !== null);
      const canvases = list.filter((e) => e.tagName === 'CANVAS' && visible(e)).map((e) => ({ k: pathOf(e), sel: selectorsOf(e)[0], r: boxOf(e) }));
      return {
        url: location.href, title: document.title, vw: innerWidth, vh: innerHeight, sx: scrollX, sy: scrollY,
        docW: document.documentElement.scrollWidth, docH: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
        texts, controls: readControls(list), groups, canvases,
        dialogs: list.filter((e) => e.matches('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]') && visible(e)).map(pathOf), truncated,
      };
    },

    model() {
      const meta = (n: string) => clean(document.querySelector<HTMLMetaElement>(`meta[name="${n}"],meta[property="${n}"]`)?.content);
      const { list } = walk();
      const fonts = new Map<string, number>(), area = new Map<string, number>(), ink = new Map<string, number>(), accent = new Map<string, number>();
      const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
      for (const e of list) {
        const s = getComputedStyle(e), r = e.getBoundingClientRect(), size = Math.min(r.width, innerWidth) * Math.min(r.height, 3000);
        if (size <= 0) continue;
        const bg = rgba(s.backgroundColor);
        if (bg[3] > 0.5) { add(area, hex(s.backgroundColor), size); if (e.matches('button,[role=button],a[class],input[type=submit]') && chroma(bg) > 0.25) add(accent, hex(s.backgroundColor), size + 4000); }
        const own = [...e.childNodes].reduce((n, c) => n + (c.nodeType === 3 ? clean(c.textContent).length : 0), 0);
        if (own) {
          const face = s.fontFamily.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).find((f) => f && (/^(system-ui|-apple-system|BlinkMacSystemFont|sans-serif|serif|monospace|ui-)/.test(f) || hasFont(f)));
          add(fonts, face ?? s.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, ''), own * parseFloat(s.fontSize));
          add(ink, hex(s.color), own * parseFloat(s.fontSize));
          if (chroma(rgba(s.color)) > 0.35) add(accent, hex(s.color), own * parseFloat(s.fontSize) * 4);
        }
      }
      const top = (m: Map<string, number>, n: number) => { const sum = [...m.values()].reduce((a, b) => a + b, 0) || 1; return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ k, share: Math.round((v / sum) * 1000) / 1000 })); };
      const pageBg = hex(`rgb(${backdrop(document.body ?? document.documentElement).slice(0, 3).join(', ')})`);
      const colors = [{ color: pageBg, share: 1, use: 'background' as const }, ...top(accent, 3).map((c) => ({ color: c.k, share: c.share, use: 'accent' as const })), ...top(ink, 2).map((c) => ({ color: c.k, share: c.share, use: 'text' as const })), ...top(area, 4).map((c) => ({ color: c.k, share: c.share, use: 'background' as const }))].filter((c, i, a) => a.findIndex((x) => x.color === c.color) === i);
      const structured: PageModel['structured'] = [];
      for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const raw = JSON.parse(s.textContent ?? '');
          for (const o of [raw, ...(Array.isArray(raw) ? raw : []), ...(Array.isArray(raw?.['@graph']) ? raw['@graph'] : [])]) if (o && typeof o === 'object' && typeof o.name === 'string') structured.push({ type: clip(String(o['@type'] ?? ''), 40), name: clip(clean(o.name), 100), description: clip(clean(typeof o.description === 'string' ? o.description : ''), 300) });
        } catch { /* broken structured data is common and optional */ }
      }
      const roles: Record<string, number> = {};
      for (const e of list) { const r = roleOf(e); if (r) roles[r] = (roles[r] ?? 0) + 1; }
      const keys = readKeys();
      const hover: PageModel['hover'] = [];
      // The hidden part would otherwise end up in the name of the thing that hides it.
      const ownText = (e: Element) => clean([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
      const revealing = /(^|;)\s*(opacity|visibility|display|transform|max-height|height|clip-path)\s*:/i;
      for (const sh of document.styleSheets) {
        let rules: CSSRuleList; try { rules = sh.cssRules; } catch { continue; }
        const visit = (list2: CSSRuleList) => {
          for (const r of list2) {
            if (r instanceof CSSMediaRule || 'cssRules' in r && !(r instanceof CSSStyleRule)) { visit((r as CSSMediaRule).cssRules); continue; }
            if (!(r instanceof CSSStyleRule) || !r.selectorText.includes(':hover') || hover.length > 24) continue;
            for (const sel of r.selectorText.split(',')) {
              // Only rules where hovering one thing changes something inside or beside it.
              const m = /^(.*?):hover([^\s>+~]*)\s*[\s>+~]\s*(.+)$/.exec(sel.trim());
              if (!m || !revealing.test(r.cssText.slice(r.selectorText.length + 1).replace(/^\s*\{/, ';'))) continue;
              let el: Element | null = null; try { el = document.querySelector(m[1] || '*'); } catch { continue; }
              if (el && visible(el)) hover.push({ sel: selectorsOf(el)[0], name: clip(ownText(el) || nameOf(el), 80), reveals: clip(m[3], 80) });
            }
          }
        };
        visit(rules);
      }
      for (const e of document.querySelectorAll('[aria-describedby]')) if (visible(e) && hover.length < 30) { const tip = document.getElementById(e.getAttribute('aria-describedby') ?? ''); if (tip && tip.getAttribute('role') === 'tooltip') hover.push({ sel: selectorsOf(e)[0], name: nameOf(e), reveals: clip(clean(tip.textContent), 80) }); }
      const links: PageModel['links'] = [];
      // A header inside an article or a section is the head of that part, not of the page.
      const inLandmark = (a: Element) => { const l = a.closest('nav,[role=navigation],header,[role=banner],footer,[role=contentinfo]'); return l !== null && (!/^(HEADER|FOOTER)$/.test(l.tagName) || l.hasAttribute('role') || l.parentElement?.closest('article,section,aside,main,li,td,dialog,[role=dialog],[role=article],[role=listitem]') === null); };
      /** Beside an entry: in a table, or in a row that says or does more than the link. A plain menu is a list too, and its rows hold one link each. */
      const amongRecords = (a: Element) => {
        if (a.closest('table,dl,[role=table],[role=grid],[role=treegrid],[role=listbox],[role=feed]')) return true;
        const row = a.closest('li,[role=listitem],[role=row],article');
        if (!row) return false;
        const own = clean((row as HTMLElement).innerText ?? row.textContent), menu = row.querySelector(':scope ul, :scope ol, :scope [role=menu]');
        return !menu && clean(own.replace(clean(faceText(a)) || nameOf(a), '')) !== '';
      };
      for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) if (links.length < 200 && !a.hasAttribute('download')) links.push({ url: a.href, text: clip(nameOf(a), 80), nav: Boolean(a.closest('nav,header,[role=navigation]')), landmark: inLandmark(a), record: amongRecords(a), button: a.getAttribute('role') === 'button' || Boolean(a.querySelector('button,input,[role=button]')) || a.closest('button,[role=button]') !== null });
      const body = document.body?.innerText ?? '';
      const frames = [...document.querySelectorAll('iframe')];
      return {
        url: location.href, title: clean(document.title), lang: document.documentElement.lang || '', description: meta('description') || meta('og:description'), siteName: meta('og:site_name'), ogTitle: meta('og:title'), appName: meta('application-name') || meta('apple-mobile-web-app-title'),
        structured: structured.slice(0, 12), hasViewportMeta: Boolean(document.querySelector('meta[name=viewport]')), layoutWidth: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        links, fonts: top(fonts, 5).map((f) => ({ family: f.k, share: f.share })), colors, roles, keys: keys.slice(0, 8), hover: hover.filter((h, i, l) => l.findIndex((x) => x.sel === h.sel) === i).slice(0, 12),
        media: {
          videos: document.querySelectorAll('video').length, playing: [...document.querySelectorAll('video')].filter((v) => !isPaused(v)).length, canvases: document.querySelectorAll('canvas').length,
          animatedImages: [...document.images].filter((i) => /\.(gif|apng)(\?|$)/i.test(i.currentSrc)).length, iframes: frames.length,
          images: [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width >= 60 && r.height >= 60; }).length,
        },
        passwordFields: [...document.querySelectorAll('input[type=password]')].filter(visible).length, textLength: clean(body).length,
        challengeFrame: frames.some((f) => /challenges\.cloudflare|recaptcha|hcaptcha|captcha|turnstile|arkoselabs|datadome|perimeterx/i.test(f.src)) || Boolean(document.querySelector('#challenge-form,#cf-challenge-running,.g-recaptcha:only-child')),
      };
    },

    /** Moves CSS animations, transitions, Web Animations and SMIL forward by `ms`. The document timeline itself is stopped. */
    tick(ms) {
      let finite = 0, infinite = 0;
      for (const a of new Set(roots.flatMap((r) => r.getAnimations()))) {
        if (a.playState === 'paused' || a.playState === 'idle' || a.timeline !== document.timeline) continue;
        const end = Number(a.effect?.getComputedTiming().endTime ?? 0), now = Number(a.currentTime ?? 0) + ms * a.playbackRate;
        if (!Number.isFinite(end)) { infinite++; a.currentTime = now; continue; }
        if (a.playState === 'finished') continue;
        finite++;
        if (a.playbackRate >= 0 ? now >= end : now <= 0) { try { a.finish(); } catch { a.currentTime = end; } } else a.currentTime = now;
      }
      for (const s of document.querySelectorAll<SVGSVGElement>('svg')) if (s.querySelector('animate,animateTransform,animateMotion,set')) { s.pauseAnimations(); s.setCurrentTime(s.getCurrentTime() + ms / 1000); infinite++; }
      for (const v of document.querySelectorAll('video')) if (!isPaused(v) && !v.ended && !free.has(v) && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0) hold(v);
      return { finite, infinite, videos: held.size };
    },
    async seekVideos(ms) {
      await Promise.all([...held].map(async (v) => {
        const goal = v.loop ? (v.currentTime + (ms / 1000) * v.playbackRate) % v.duration : Math.min(v.duration, v.currentTime + (ms / 1000) * v.playbackRate);
        if (Math.abs(goal - v.currentTime) < 1e-4) return;
        // "seeked" means the picture is decoded, not that the page shows it. On a busy computer a still taken then has the picture before.
        const shown = new Promise<void>((done) => {
          if (typeof v.requestVideoFrameCallback !== 'function') return done();
          const seen = (_now: number, m: VideoFrameCallbackMetadata) => { if (Math.abs(m.mediaTime - goal) < 0.1) done(); else v.requestVideoFrameCallback(seen); };
          v.requestVideoFrameCallback(seen);
        });
        const placed = await new Promise<boolean>((done) => { const t = realTimeout(() => done(false), 1500); v.addEventListener('seeked', () => { realClear(t); done(Math.abs(v.currentTime - goal) < 0.05); }, { once: true }); v.currentTime = goal; });
        // A video outside the visible part shows no new picture, and does not need to.
        if (placed) await Promise.race([shown, new Promise<void>((done) => { realTimeout(done, 300); })]);
        if (!placed) { letGo(v, true); free.add(v); v.play().catch(() => {}); } else if (v.ended) { letGo(v); v.dispatchEvent(new Event('ended')); }
      }));
    },
    releaseVideos() { for (const v of [...held]) { letGo(v, true); free.add(v); v.play().catch(() => {}); } },

    activity() {
      mutations += observer.takeRecords().length;
      const n = mutations; mutations = 0;
      let finite = 0, infinite = 0;
      for (const a of new Set(roots.flatMap((r) => r.getAnimations()))) {
        if (a.playState !== 'running' || a.timeline !== document.timeline) continue;
        if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? 0))) finite++; else infinite++;
      }
      return { mutations: n, finite, infinite, sx: scrollX, sy: scrollY, playing: [...document.querySelectorAll('video')].filter((v) => !isPaused(v)).length };
    },

    boxes(targets) {
      return targets.map(({ id, sel }) => {
        const el = one(sel), face = el ? faceOf(el) ?? (visible(el) ? el : null) : null;
        if (!el || !face) return { id, box: null, text: '' };
        const r = face.getBoundingClientRect(), f = (n: number) => Math.round(n * 100) / 100;
        const v = /^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|password)$/.test((el as HTMLInputElement).type) ? (el as HTMLInputElement).value : el.tagName === 'SELECT' ? clean((el as HTMLSelectElement).selectedOptions[0]?.textContent) : linesText(face);
        return { id, box: [f(r.left), f(r.top), f(r.width), f(r.height)] as Box, text: clip(clean(v), 400) };
      });
    },

    selectorsFor(sel) { const el = one(sel); return el ? selectorsOf(el) : []; },
    describe(sel) {
      const el = one(sel), face = el ? faceOf(el) : null;
      if (!el || !face) return null;
      const r = face.getBoundingClientRect(), i = el as HTMLInputElement;
      const num = (a: string, d: number) => { const v = parseFloat(el.getAttribute(a) ?? ''); return Number.isFinite(v) ? v : d; };
      return {
        role: roleOf(el), name: nameOf(el), tag: el.tagName.toLowerCase(), type: (i.type ?? '').toLowerCase(), value: i.type === 'password' ? '' : String(i.value ?? el.getAttribute('aria-valuenow') ?? ''),
        min: num('min', num('aria-valuemin', 0)), max: num('max', num('aria-valuemax', 100)), box: [r.left, r.top, r.width, r.height],
        state: [i.checked, el.getAttribute('aria-checked'), el.getAttribute('aria-pressed'), el.getAttribute('aria-selected'), el.getAttribute('aria-expanded'), (el.parentElement as HTMLDetailsElement)?.open, lookOf(face), clean(el.getAttribute('class'))].join('/'),
      };
    },
    findByName(role, name) {
      return roots.flatMap((r) => [...r.querySelectorAll(CONTROL)]).filter((e) => roleOf(e) === role && nameOf(e) === name && faceOf(e) !== null).map((e) => selectorsOf(e)[0]);
    },
    facts(sel, at = {}) {
      let el: Element | null = sel === null ? document.activeElement : one(sel);
      if (sel === null) while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      if (!el || (sel === null && !el.matches(CONTROL) && !(el as HTMLElement).isContentEditable)) return [];
      const own = factsOf(el), out = [{ ...own, role: own.role || ((el as HTMLElement).isContentEditable ? 'textbox' : '') }];
      if (at.x !== undefined && at.y !== undefined) {
        const hit = deepHit(at.x, at.y)?.closest(CONTROL), label = hit ? null : deepHit(at.x, at.y)?.closest('label');
        const lands = hit ?? (label as HTMLLabelElement | null)?.control;
        if (lands && lands !== el && !lands.contains(el)) out.push(factsOf(lands));
      }
      const form = at.enter && /^(INPUT|SELECT)$/.test(el.tagName) ? (el as HTMLInputElement).form : null;
      if (form) {
        const button = [...form.elements].find((x) => (x as HTMLButtonElement).type === 'submit' || (x as HTMLInputElement).type === 'image');
        // A form without a button still goes off, under the name of the field.
        out.push(button ? factsOf(button) : { ...factsOf(el), role: 'button', tag: 'button', type: 'submit', pressed: null });
      }
      return out;
    },
    keys: readKeys,
    coveredBy(sel, x, y) {
      const el = one(sel), face = el ? faceOf(el) : null;
      if (!el || !face) return 'nothing';
      const hit = deepHit(x, y);
      if (!hit) return 'nothing';
      if (face.contains(hit) || el.contains(hit) || hit.contains(el) && hit.tagName === 'LABEL') return null;
      for (let e: Element | null = hit; e; e = e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null)) if (e === face || e === el) return null;
      return clip(faceText(hit) || hit.tagName.toLowerCase(), 60);
    },
    pressPoint(sel) {
      const el = one(sel), face = el ? faceOf(el) : null;
      if (!el || !face || /^(INPUT|TEXTAREA|SELECT)$/.test(face.tagName)) return null;
      const box = face.getBoundingClientRect();
      if (box.width < 90 || box.width < box.height * 2.2) return null;
      const inside = (r: DOMRect) => r.width > 0 && r.height > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
      const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
      let label: DOMRect | null = null;
      for (let n = walker.nextNode(); n && !label; n = walker.nextNode()) {
        if (!n.textContent?.trim()) continue;
        const range = document.createRange(); range.selectNodeContents(n);
        const r = range.getClientRects()[0] as DOMRect | undefined;
        if (r && inside(r)) label = r;
      }
      // A real tick box, or something drawn like one: small, square and just before the label.
      const tick = [...face.querySelectorAll('input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch],span,i,svg,div')].map((e) => e.getBoundingClientRect())
        .find((r) => inside(r) && r.width >= 12 && r.width <= 36 && Math.abs(r.width - r.height) <= r.width * 0.25 && (!label || (r.right <= label.left + 2 && label.left - r.right < 40)));
      const r = tick ?? label;
      if (!r) return null;
      const x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
      return hit && (face.contains(hit) || el.contains(hit)) ? [x, y] : null;
    },
    scrollInfo(sel) {
      const el = sel ? one(sel) : null, face = el ? faceOf(el) ?? el : null, r = face?.getBoundingClientRect();
      const h = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      return { y: scrollY, max: Math.max(0, h - innerHeight), top: r ? r.top + scrollY : 0, height: r?.height ?? 0, vh: innerHeight };
    },
    scrollToY(y) { window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior }); },
    /** Scrolls panels inside the page (not the page itself) so the element shows in them. */
    revealInside(sel) {
      const el = one(sel), face = el ? faceOf(el) ?? el : null;
      for (let p = face?.parentElement ?? null; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (!/(auto|scroll)/.test(s.overflowX + s.overflowY)) continue;
        const a = face!.getBoundingClientRect(), b = p.getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) p.scrollTop += a.top + a.height / 2 - (b.top + b.height / 2);
        if (a.left < b.left || a.right > b.right) p.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
      }
    },
    matches(sel) { const l = all(sel), v = l.filter(visible); return { count: l.length, visible: v.length, text: clean(v.map((e) => (/^(INPUT|TEXTAREA)$/.test(e.tagName) ? (e as HTMLInputElement).value : linesText(e))).join(' · ')) }; },
    pageText() { return clean(document.body?.innerText); },
    el: one,
    notice() {
      for (const e of walk().list) {
        const s = getComputedStyle(e);
        if (!(s.position === 'fixed' || s.position === 'sticky' || e.matches('dialog[open],[role=dialog],[aria-modal=true]')) || !visible(e)) continue;
        const t = faceText(e);
        if (t.length > 2500 || !/cookie|consent|tracking technolog/i.test(t)) continue;
        const buttons = [...e.querySelectorAll('button,[role=button],a')].filter(visible).map((b) => ({ sel: selectorsOf(b)[0], name: nameOf(b) }));
        if (buttons.length) return { text: clip(t, 200), buttons };
      }
      return null;
    },
    count(sel) { return all(sel).length; },

    fingerprint(sels) {
      const texts: string[] = [], doms: string[] = [], styles: string[] = [];
      const PROPS = ['display', 'position', 'color', 'backgroundColor', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'borderRadius', 'padding', 'gap', 'textAlign'] as const;
      for (const sel of sels) {
        const el = one(sel);
        if (!el) { texts.push('∅'); doms.push('∅'); styles.push('∅'); continue; }
        texts.push(faceText(el));
        const shape = (e: Element, d: number): string => `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[${e.getAttribute('role')}]` : ''}${d > 6 ? '' : `(${kids(e).slice(0, 80).map((c) => shape(c, d + 1)).join(',')})`}`;
        doms.push(shape(el, 0));
        for (const e of [el, ...[...el.querySelectorAll('*')].slice(0, 40)]) { const s = getComputedStyle(e); styles.push(PROPS.map((p) => s[p]).join('|')); }
      }
      return { text: texts.join('\n'), dom: doms.join('\n'), style: styles.join('\n') };
    },
  };
  Object.defineProperty(w, '__cut', { value: lib, enumerable: false });
}
