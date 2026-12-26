/**
 * The one script CUT adds to a live demo. It replays the recorded steps, says where things are, and keeps the demo on its own
 * site. It is sent to the browser as source text, so it must be self-contained: no imports, no references outside itself.
 *
 * It obeys only the page that frames it, from an address it was told to expect, holding the secret of this viewing.
 */
import type { ActionStep } from '@cut/core/schema.ts';
import type { Asks, FromFrame, Measured } from './protocol.ts';

export interface AgentConfig {
  protocol: string;
  /** Addresses a player may be on. */
  parents: string[];
  /** The demo's real address, which its own links may name. */
  site: string;
  /** Milliseconds before a missing control counts as missing. */
  patienceMs: number;
  /** The page is CUT's copy on this computer, not the site itself. */
  proxied: boolean;
}

export function agentMain(cfg: AgentConfig): void {
  const w = window, here = document.currentScript as HTMLScriptElement | null;
  const parents = [...cfg.parents, ...(here?.dataset.player ?? '').split(/\s+/)].filter(Boolean);
  // On a public demo most visitors come without a player. For them this script does nothing at all.
  if ((w as any).__cutLive || (w.parent === w && !parents.includes(location.origin))) return;
  Object.defineProperty(w, '__cutLive', { value: true });
  const problem = here ? new URL(here.src, location.href).searchParams.get('problem') : null;
  let nonce = '', boss = '';

  // ── talking ──
  const tell = (m: Omit<Extract<FromFrame, { type: 'answer' }>, 'cut' | 'nonce'> | Omit<Extract<FromFrame, { type: 'refusal' }>, 'cut' | 'nonce'> | Omit<Extract<FromFrame, { type: 'notice' }>, 'cut' | 'nonce'>) => { if (boss) w.parent.postMessage({ cut: cfg.protocol, nonce, ...m }, boss); };
  const notice = (what: 'reached' | 'active' | 'escape' | 'left' | 'blocked', detail = '') => tell({ type: 'notice', what, detail: detail.slice(0, 300) });
  const announce = () => {
    const known = [...((location as any).ancestorOrigins ?? [])] as string[], to = known.length ? parents.filter((p) => p === known[0]) : parents;
    const m = { cut: cfg.protocol, type: 'ready', path: location.pathname + location.search, ...(problem && { problem }) };
    for (const p of to.length || w.parent !== w ? to : parents) w.parent.postMessage(m, p);
  };

  // ── keeping to itself ──
  // Every program on this computer that is open at the same address shares its cookies. Browsers that can give the frame its own
  // do so; in the others the page gets a list that lives as long as it does.
  if (cfg.proxied && !(w as any).credentialless) {
    const jar = new Map<string, string>();
    Object.defineProperty(Document.prototype, 'cookie', {
      get: () => [...jar].map(([k, v]) => (k ? `${k}=${v}` : v)).join('; '),
      set: (text: unknown) => {
        const [pair, ...rest] = String(text).split(';'), i = pair.indexOf('='), name = i < 0 ? '' : pair.slice(0, i).trim(), read = (what: string) => rest.map((x) => x.trim()).find((x) => x.toLowerCase().startsWith(`${what}=`))?.slice(what.length + 1);
        const age = read('max-age'), ends = read('expires');
        if (age !== undefined ? Number(age) <= 0 : ends !== undefined && Date.parse(ends) <= Date.now()) jar.delete(name); else jar.set(name, pair.slice(i + 1).trim());
      },
    });
    if ('cookieStore' in w) Object.defineProperty(w, 'cookieStore', { value: undefined });
  }

  // ── finding things, the way the camera did ──
  const clean = (s: string | null | undefined) => (s ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  /** The words alone. Captures and pages separate the lines of a block in their own ways: a space, a line break, a dot. */
  const words = (s: string) => s.replace(/[\s\u00b7]+/g, '');
  const find = (sel: string): Element | null => {
    try {
      const parts = sel.split(' >>> ');
      let scope: ParentNode = document;
      for (let i = 0; i < parts.length - 1; i++) { const r = scope.querySelector(parts[i])?.shadowRoot; if (!r) return null; scope = r; }
      return scope.querySelector(parts[parts.length - 1]);
    } catch { return null; }
  };
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el as any).checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false; };
  /** A styled label stands in for the tiny checkbox behind it. */
  const face = (el: Element): Element => { const r = el.getBoundingClientRect(), l = (el as HTMLInputElement).labels?.[0]; return (r.width < 8 || r.height < 8 || !visible(el)) && l ? l : el; };
  const textOf = (el: Element): string => {
    if (el instanceof HTMLSelectElement) return clean(el.selectedOptions[0]?.textContent);
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|password)$/.test(el.type))) return clean(el.value);
    return clean((face(el) as HTMLElement).innerText ?? el.textContent);
  };
  const nameOf = (el: Element): string => clean(el.getAttribute('aria-label')) || clean([...((el as HTMLInputElement).labels ?? [])].map((l) => l.innerText).join(' ')) || textOf(el) || clean(el.getAttribute('title') ?? el.getAttribute('placeholder'));
  const CONTROLS = 'button,input,select,textarea,summary,a[href],[role],[contenteditable=true],[aria-pressed]';
  const locate = (t: NonNullable<ActionStep['target']>): Element | null => {
    const el = find(t.selector);
    if (el && visible(face(el)) && (!t.name || nameOf(el) === t.name || !t.role)) return el;
    const same = t.name ? [...document.querySelectorAll(CONTROLS)].filter((e) => visible(face(e)) && nameOf(e) === t.name) : [];
    return same.length === 1 ? same[0] : el && visible(face(el)) ? el : null;
  };

  // ── waiting ──
  let lastChange = performance.now();
  const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
  new MutationObserver(() => { lastChange = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const moving = () => document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? 0)));
  const quietFor = (ms: number) => { if (moving() || document.readyState !== 'complete') lastChange = performance.now(); return performance.now() - lastChange >= ms; };
  const shows = (selector: string | undefined, text: string | undefined): boolean => {
    const el = selector ? find(selector) : document.body;
    return Boolean(el && visible(el) && (!text || words(textOf(el)).includes(words(text))));
  };

  async function until(o: Omit<Asks['until'], never>): Promise<void> {
    await document.fonts.ready;
    for (const t0 = performance.now(); ; await wait(16)) {
      const met = (!o.selector && !o.text) || shows(o.selector, o.text);
      if (met && quietFor(o.stableMs)) break;
      if (performance.now() - t0 < o.timeoutMs) continue;
      if (met) break; // a page that never rests is fine as long as the result is there
      const now = o.selector ? find(o.selector) : null;
      throw new Error(`After “${o.label}” the page should show “${o.text ?? o.selector}”, but ${now ? `it says “${textOf(now).slice(0, 120)}”` : 'it does not'}.`);
    }
    const e = o.expect;
    if (e && (e.text !== undefined || e.count === undefined) && !shows(e.selector, e.text)) throw new Error(`After “${o.label}” the page used to show “${e.text ?? e.selector}”.`);
    if (e?.count !== undefined && document.querySelectorAll(e.selector).length !== e.count) throw new Error(`After “${o.label}” there should be ${e.count} of ${e.selector}.`);
  }

  // ── acting ──
  const scrollToY = (y: number) => w.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
  const centreOf = (el: Element): [number, number] => { const r = face(el).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const reveal = (el: Element) => {
    const f = face(el);
    for (let p = f.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p), a = f.getBoundingClientRect(), b = p.getBoundingClientRect();
      if (!/(auto|scroll)/.test(s.overflowX + s.overflowY)) continue;
      if (a.top < b.top || a.bottom > b.bottom) p.scrollTop += a.top + a.height / 2 - (b.top + b.height / 2);
      if (a.left < b.left || a.right > b.right) p.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
    }
    const r = f.getBoundingClientRect();
    if (r.top < 40 || r.bottom > innerHeight - 40) scrollToY(Math.round(r.top + scrollY - (innerHeight - r.height) / 2));
  };
  const mouse = (el: Element, type: string, x: number, y: number, down: boolean) => {
    const o = { bubbles: !/enter$|leave$/.test(type), cancelable: true, composed: true, view: w, clientX: x, clientY: y, button: 0, buttons: down ? 1 : 0, detail: 1 };
    el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, o));
  };
  const under = (el: Element, x: number, y: number): Element => { let hit = document.elementFromPoint(x, y); while (hit?.shadowRoot) { const i = hit.shadowRoot.elementFromPoint(x, y); if (!i || i === hit) break; hit = i; } return hit && face(el).contains(hit) ? hit : face(el); };
  const isField = (el: Element) => el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|reset|range|color)$/.test(el.type) || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable;
  /** The field the script used last. A frame may only take the keyboard once the player has given it. */
  let field: HTMLElement | null = null;
  /** While the film still has the keyboard, the page is only told that its field has it, so lists that open on focus do open. */
  const enter = (el: HTMLElement) => { if (w.parent === w || document.hasFocus()) el.focus({ preventScroll: true }); else { el.dispatchEvent(new FocusEvent('focus')); el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true })); } };
  const press = (el: Element) => {
    const [x, y] = centreOf(el), hit = under(el, x, y);
    for (const t of ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointermove', 'mousemove']) mouse(hit, t, x, y, false);
    mouse(hit, 'pointerdown', x, y, true); mouse(hit, 'mousedown', x, y, true);
    if (isField(el)) { field = el as HTMLElement; enter(field); } else field = null;
    mouse(hit, 'pointerup', x, y, false); mouse(hit, 'mouseup', x, y, false);
    if (hit instanceof HTMLElement) hit.click(); else mouse(hit, 'click', x, y, false);
    for (const t of ['pointerout', 'mouseout', 'pointerleave', 'mouseleave']) mouse(hit, t, x, y, false);
  };
  /** Sets a field the way the browser does, so frameworks that watch the setter notice. */
  const setValue = (el: Element, v: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  };
  const key = (el: Element, k: string) => { const o = { key: k, bubbles: true, cancelable: true, composed: true }; const go = el.dispatchEvent(new KeyboardEvent('keydown', o)); el.dispatchEvent(new KeyboardEvent('keyup', o)); return go; };
  const drag = async (el: Element, x0: number, x1: number, y0: number, y1: number) => {
    const hit = under(el, x0, y0), at = (type: string, x: number, y: number, down: boolean) => { mouse(hit, `pointer${type}`, x, y, down); mouse(hit, `mouse${type}`, x, y, down); };
    at('move', x0, y0, false); at('down', x0, y0, true);
    for (let i = 1; i <= 8; i++) { at('move', x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8, true); await wait(16); }
    at('up', x1, y1, false);
  };

  async function act(s: ActionStep): Promise<void> {
    if (s.type === 'hold' || s.type === 'wait') return;
    if (s.type === 'goto') { const u = new URL(s.value || '/', cfg.site); setTimeout(() => location.assign(u.pathname + u.search + u.hash), 0); return; }
    let el: Element | null = null;
    if (s.target) {
      // Notices that were cleared while filming may not come up again.
      const patience = s.id.startsWith('prelude') ? 600 : cfg.patienceMs;
      for (const t0 = performance.now(); !(el = locate(s.target)) && performance.now() - t0 < patience; await wait(30));
      if (!el && s.id.startsWith('prelude')) return;
      if (!el) throw new Error(`“${s.target.name || s.target.text || s.target.selector}” is not on the page any more.`);
      if (s.type !== 'scrollTo') reveal(el);
    }
    if (s.type === 'scrollTo') {
      const top = /^top=(-?\d+)$/.exec(s.value ?? ''), y = /^y=(\d+)$/.exec(s.value ?? ''), r = el && face(el).getBoundingClientRect();
      if (y) scrollToY(Number(y[1])); else if (r) scrollToY(r.top + scrollY - (top ? Number(top[1]) : (innerHeight - r.height) / 2));
      return;
    }
    if (s.type === 'press') { if (el) enter(el as HTMLElement); key(el ?? field ?? document.activeElement ?? document.body, (s.value ?? '').split('+').pop() ?? ''); return; }
    if (!el) throw new Error(`The step “${s.label}” does not say what to use.`);
    if (s.type === 'tap') return press(el);
    if (s.type === 'hover') { const [x, y] = centreOf(el); for (const t of ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointermove', 'mousemove']) mouse(under(el, x, y), t, x, y, false); return; }
    if (s.type === 'select') {
      const o = el instanceof HTMLSelectElement ? [...el.options].find((x) => x.value === s.value || clean(x.text) === s.value) : null;
      if (!o) throw new Error(`The menu “${nameOf(el)}” no longer offers “${s.value}”.`);
      setValue(el, o.value); el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (s.type === 'type') {
      press(el);
      const v = s.value ?? '';
      if ((el as HTMLElement).isContentEditable) { document.getSelection()?.selectAllChildren(el); document.execCommand('insertText', false, v); return; }
      if (/^(date|time|datetime-local|month|week|color)$/.test((el as HTMLInputElement).type)) setValue(el, v);
      else { if ((el as HTMLInputElement).value) setValue(el, ''); for (let i = 1; i <= v.length; i++) if (key(el, v[i - 1])) setValue(el, v.slice(0, i)); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const [x, y] = centreOf(el);
    if (s.type === 'drag') { const [dx, dy] = (s.value ?? '').split(',').map(Number); return drag(el, x, x + dx, y, y + dy); }
    if (el instanceof HTMLInputElement) { setValue(el, s.value ?? ''); el.dispatchEvent(new Event('change', { bubbles: true })); return; }
    const num = (a: string, d: number) => { const v = parseFloat(el.getAttribute(a) ?? ''); return Number.isFinite(v) ? v : d; }, track = (el.parentElement ?? el).getBoundingClientRect(), lo = num('aria-valuemin', 0), hi = num('aria-valuemax', 100);
    return drag(el, x, track.left + ((Number(s.value) - lo) / (hi - lo || 1)) * track.width, y, y);
  }

  const measure = (sel: string): Measured => {
    const el = find(sel);
    if (!el || !visible(face(el))) return { selector: sel, found: false, text: '', rect: null };
    const r = face(el).getBoundingClientRect();
    return { selector: sel, found: true, text: textOf(el).slice(0, 400), rect: [r.left, r.top, r.width, r.height] };
  };
  function align({ marks }: Asks['align']): { marks: Measured[] } {
    const off = marks.flatMap((m) => { const n = measure(m.selector); return n.rect && words(n.text) === words(m.text) ? [n.rect[1] - m.rect[1]] : []; }).sort((a, b) => a - b);
    const d = off[off.length >> 1] ?? 0;
    if (Math.abs(d) > 0.5) w.scrollBy({ top: d, behavior: 'instant' });
    return { marks: marks.map((m) => measure(m.selector)) };
  }

  let watcher: MutationObserver | null = null;
  function watch(o: Asks['watch']): void {
    watcher?.disconnect();
    let was = shows(o.selector, o.text);
    const look = () => { const now = shows(o.selector, o.text); if (now && !was) notice('reached'); was = now; };
    watcher = new MutationObserver(() => setTimeout(look, 30));
    watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    document.addEventListener('input', () => setTimeout(look, 30), true);
  }

  // ── staying on the site ──
  const stay = (href: string): string | null => {
    let u: URL;
    try { u = new URL(href, location.href); } catch { return null; }
    if (u.origin === location.origin || u.origin === new URL(cfg.site).origin) return u.pathname + u.search + u.hash;
    if (/^https?:$/.test(u.protocol)) notice('left', u.host);
    return null;
  };
  w.addEventListener('click', (e) => {
    if (!boss) return;
    const a = e.composedPath().find((x): x is HTMLAnchorElement => x instanceof HTMLAnchorElement && x.hasAttribute('href'));
    if (!a || e.defaultPrevented || a.getAttribute('href')!.startsWith('#')) return;
    const u = new URL(a.href, location.href), plain = u.origin === location.origin && (!a.target || a.target === '_self') && !a.hasAttribute('download');
    if (plain) return;
    e.preventDefault();
    const path = a.hasAttribute('download') ? (notice('blocked', 'a download'), null) : stay(a.href);
    if (path) location.assign(path);
  });
  const open = w.open;
  w.open = ((href?: string | URL, ...more: [string?, string?]) => { if (!boss) return open.call(w, href, ...more); const path = href ? stay(String(href)) : null; if (path) location.assign(path); return null; }) as typeof w.open;
  document.addEventListener('submit', (e) => { if (!boss) return; const f = e.target as HTMLFormElement, u = new URL(f.action || location.href, location.href); if (u.origin === new URL(cfg.site).origin && u.origin !== location.origin) f.action = u.pathname + u.search; else if (u.origin !== location.origin) { e.preventDefault(); notice('left', u.host); } }, true);
  const told = new Set<string>();
  document.addEventListener('securitypolicyviolation', (e) => { let host = e.blockedURI; try { host = new URL(e.blockedURI).host; } catch { /* a word such as "inline" */ } if (!told.has(host)) { told.add(host); notice('blocked', host); } });
  let lastMove = 0;
  for (const t of ['pointerdown', 'keydown']) w.addEventListener(t, (e) => { if (e.isTrusted) notice('active'); }, { capture: true, passive: true });
  for (const t of ['wheel', 'touchmove']) w.addEventListener(t, (e) => { if (e.isTrusted && performance.now() - lastMove > 250) { lastMove = performance.now(); notice('active'); } }, { capture: true, passive: true });
  w.addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Escape' && !e.defaultPrevented) notice('escape'); });

  // ── listening ──
  w.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== w.parent || !parents.includes(e.origin)) return;
    const m = e.data as { cut?: unknown; nonce?: unknown; id?: unknown; ask?: unknown } | null;
    if (!m || typeof m !== 'object' || m.cut !== cfg.protocol || typeof m.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(m.nonce) || typeof m.id !== 'number' || typeof m.ask !== 'string') return;
    if (m.ask === 'hello' && !nonce) {
      nonce = m.nonce; boss = e.origin;
      if ((m as { calm?: unknown }).calm === true) { const s = new CSSStyleSheet(); s.replaceSync('html{scrollbar-width:none}html::-webkit-scrollbar{display:none}'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }
    }
    if (m.nonce !== nonce || e.origin !== boss) return;
    const id = m.id, body = e.data;
    const run = async (): Promise<unknown> => {
      switch (m.ask) {
        case 'hello': return null;
        case 'act': await act(body.step); lastChange = performance.now(); return null; // the page may answer a little later
        case 'until': await until(body); return null;
        case 'align': return align(body);
        case 'focus': if (field?.isConnected) field.focus({ preventScroll: true }); return null;
        case 'watch': watch(body); return null;
        default: throw new Error('Unknown request.');
      }
    };
    run().then((value) => tell({ type: 'answer', id, ok: true, value }), (x: unknown) => tell({ type: 'refusal', id, error: (x instanceof Error ? x.message : String(x)).slice(0, 480) }));
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', announce); else announce();
}

/** Forgets everything the demo stored in an earlier viewing, then opens it. The origin belongs to live demos alone. */
export function startMain(): void {
  const to = new URLSearchParams(location.search).get('to') ?? '/';
  const forget = async () => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage is switched off */ }
    try { for (const d of await indexedDB.databases()) if (d.name) indexedDB.deleteDatabase(d.name); } catch { /* not supported */ }
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* not supported */ }
  };
  void forget().then(() => location.replace(to.startsWith('/') && !to.startsWith('//') ? to : '/'));
}

export const agentSource = (cfg: AgentConfig): string => `(${agentMain.toString()})(${JSON.stringify(cfg)});\n`;
export const startSource = (): string => `(${startMain.toString()})();\n`;
