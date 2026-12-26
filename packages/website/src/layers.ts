/**
 * Takes a page apart into its real components on transparent backgrounds, puts them back together, and compares the
 * result with the untouched screenshot. A part that does not come back exactly is marked, and must not be used.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import type { Capture, DomLayer } from '@cut/core';
import type { SitePage, SiteSession } from './browser.ts';
import { openReady } from './explore.ts';
import { performStep, type Drive } from './actions.ts';
import type { ShotPlan } from './capture.ts';
import type { Box } from './types.ts';

/** A changed pixel is one that differs by more than this in any channel; edges of antialiased text stay well below it. */
const TOLERANCE = 28, MAX_DIFF = 0.004;

interface Part { n: number; label: string; sel: string; box: Box; depth: number }

/** Runs in the page: picks the pieces a person would name, marks them, and returns where they are. */
function pickParts(o: { named: { sel: string; label: string }[]; max: number }): Part[] {
  const lib = (window as any).__cut as { el(s: string): Element | null; selectorsFor(s: string): string[] };
  const shown = (e: Element) => (e as any).checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const inView = (r: DOMRect) => r.width >= 24 && r.height >= 12 && r.bottom > 4 && r.top < innerHeight - 4 && r.right > 4 && r.left < innerWidth - 4;
  const picked = new Map<Element, string>();
  for (const n of o.named) { const e = lib.el(n.sel); if (e && shown(e) && inView(e.getBoundingClientRect())) picked.set(e, n.label); }
  const page = innerWidth * innerHeight;
  const name = (e: Element) => (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.tagName.toLowerCase()).replace(/\s+/g, ' ').trim().slice(0, 48);
  for (const e of document.body.querySelectorAll('*')) {
    if (picked.size >= o.max) break;
    if (picked.has(e) || !shown(e)) continue;
    const r = e.getBoundingClientRect();
    if (!inView(r) || r.width * r.height > page * 0.6) continue;
    const s = getComputedStyle(e);
    // Something with its own surface (a card, a button, a picture), or a heading.
    const surface = !/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none');
    if (!(surface && r.width * r.height > 700 && s.display !== 'inline') && !/^(IMG|CANVAS|VIDEO|PICTURE|H1|H2|H3)$/.test(e.tagName) && !(e.tagName === 'svg' && r.width > 40)) continue;
    let up = 0;
    for (let p = e.parentElement; p; p = p.parentElement) if (picked.has(p)) up++;
    if (up < 2) picked.set(e, name(e));
  }
  const all = [...picked.keys()].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  return all.map((e, i) => {
    e.setAttribute('data-cut-part', String(i + 1));
    const r = e.getBoundingClientRect();
    let depth = 1;
    for (let p = e.parentElement; p; p = p.parentElement) if (picked.has(p)) depth++;
    const id = e.id ? `#${CSS.escape(e.id)}` : '';
    return { n: i + 1, label: picked.get(e)!, sel: id && lib.selectorsFor(id)[0] || `[data-cut-part="${i + 1}"]`, box: [r.left, r.top, r.width, r.height] as Box, depth };
  });
}

/** Runs in the page: shows one part without the parts inside it, or (0) the page without any part. */
function showOnly(n: number): void {
  document.querySelectorAll('[data-cut-show]').forEach((e) => e.removeAttribute('data-cut-show'));
  const hidden = (window as any).__cutHidden ??= new Set([...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).visibility === 'hidden'));
  let sheet = document.querySelector('style[data-cut-iso]');
  if (!sheet) { sheet = document.createElement('style'); sheet.setAttribute('data-cut-iso', ''); document.head.append(sheet); }
  sheet.textContent = `*{transition:none!important}*:not([data-cut-show]){visibility:hidden!important}[data-cut-show]{visibility:visible!important}${n ? 'html,body{background:transparent!important}' : ''}`;
  const mark = (e: Element) => {
    if (!hidden.has(e)) e.setAttribute('data-cut-show', '');
    for (const c of e.children) if (!c.hasAttribute('data-cut-part')) mark(c);
  };
  mark(n ? document.querySelector(`[data-cut-part="${n}"]`)! : document.documentElement);
}
function restore(): void {
  for (const a of ['data-cut-show', 'data-cut-part']) document.querySelectorAll(`[${a}]`).forEach((e) => e.removeAttribute(a));
  document.querySelector('style[data-cut-iso]')?.remove();
  delete (window as any).__cutHidden;
}

/** Share of pixels inside `box` (canvas pixels) that visibly differ. */
export function pixelDiff(a: Canvas, b: Canvas, box: Box): number {
  const x = Math.max(0, Math.floor(box[0])), y = Math.max(0, Math.floor(box[1]));
  const w = Math.min(a.width, Math.ceil(box[0] + box[2])) - x, h = Math.min(a.height, Math.ceil(box[1] + box[3])) - y;
  if (w <= 0 || h <= 0) return 1;
  const p = a.getContext('2d').getImageData(x, y, w, h).data, q = b.getContext('2d').getImageData(x, y, w, h).data;
  let bad = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) > TOLERANCE || Math.abs(p[i + 1] - q[i + 1]) > TOLERANCE || Math.abs(p[i + 2] - q[i + 2]) > TOLERANCE) bad++;
  return bad / (p.length / 4);
}

async function toCanvas(png: Buffer): Promise<Canvas> {
  const i = await loadImage(png), c = createCanvas(i.width, i.height);
  c.getContext('2d').drawImage(i, 0, 0);
  return c;
}

/** Layer ids end in the second of the capture they were taken at, because the parts only match the picture there. */
export const layerTime = (l: Pick<DomLayer, 'id'>): number => Number(l.id.split('@')[1] ?? 0);

async function pinFocus(sp: SitePage): Promise<() => Promise<void>> {
  const focused = await sp.page.evaluate(() => { const e = document.activeElement; return !e || e === document.body ? null : { ring: e.matches(':focus-visible') }; });
  if (!focused) return async () => {};
  await sp.cdp.send('DOM.enable');
  await sp.cdp.send('CSS.enable');
  await sp.cdp.send('DOM.getDocument', { depth: 0 });
  const pinned: number[] = [];
  for (let up = 0; up < 5; up++) {
    const { result } = await sp.cdp.send('Runtime.evaluate', { expression: `document.activeElement${'?.parentElement'.repeat(up)}` });
    if (!result.objectId) break;
    pinned.push((await sp.cdp.send('DOM.requestNode', { objectId: result.objectId })).nodeId);
  }
  for (const [i, nodeId] of pinned.entries()) await sp.cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: i ? ['focus-within'] : ['focus', 'focus-within', ...(focused.ring ? ['focus-visible'] : [])] });
  return async () => {
    for (const nodeId of pinned) await sp.cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {});
    await sp.cdp.send('CSS.disable').catch(() => {});
    await sp.cdp.send('DOM.disable').catch(() => {});
  };
}

/** Separates what is on screen right now. `at` is the capture time this state belongs to. */
export async function layersFromPage(sp: SitePage, o: { projectDir: string; captureId: string; at: number; named: { sel: string; label: string }[]; max?: number }): Promise<DomLayer[]> {
  const dir = join(o.projectDir, 'captures', o.captureId, 'layers'), rel = `captures/${o.captureId}/layers`;
  await mkdir(dir, { recursive: true });
  const dpr = sp.view.dpr, real = await toCanvas(await sp.screenshot());
  await sp.lib('activity');
  const parts = await sp.page.evaluate(pickParts, { named: o.named, max: o.max ?? 16 });
  const save = async (c: Canvas) => { const png = await c.encode('png'), file = `${createHash('sha1').update(png).digest('hex').slice(0, 20)}.png`; await writeFile(join(dir, file), png); return `${rel}/${file}`; };
  const out: { layer: DomLayer; box: Box }[] = [];
  const again = createCanvas(real.width, real.height), pen = again.getContext('2d');
  // Hiding a focused field makes the browser drop its focus; the style is pinned so it still looks as it does in the picture.
  const unpin = await pinFocus(sp);
  try {
    await sp.page.evaluate(showOnly, 0);
    const base = await toCanvas(await sp.screenshot());
    pen.drawImage(base, 0, 0);
    const full: Box = [0, 0, real.width, real.height];
    out.push({ box: full, layer: { id: `page@${o.at}`, label: 'Page behind the parts', target: { selector: 'html' }, file: await save(base), rect: [0, 0, real.width / dpr, real.height / dpr], depth: 0, verified: { ok: false, diff: 1 } } });
    await sp.cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    for (const p of parts) {
      await sp.page.evaluate(showOnly, p.n);
      const shot = await toCanvas(await sp.screenshot());
      // Room for shadows and outlines around the element.
      const pad = 36, x = Math.max(0, Math.floor((p.box[0] - pad) * dpr)), y = Math.max(0, Math.floor((p.box[1] - pad) * dpr));
      const w = Math.min(shot.width, Math.ceil((p.box[0] + p.box[2] + pad) * dpr)) - x, h = Math.min(shot.height, Math.ceil((p.box[1] + p.box[3] + pad) * dpr)) - y;
      if (w <= 0 || h <= 0) continue;
      const cut = createCanvas(w, h);
      cut.getContext('2d').drawImage(shot, x, y, w, h, 0, 0, w, h);
      // A plain container paints nothing once its named children are out.
      const ink = cut.getContext('2d').getImageData(0, 0, w, h).data;
      let painted = false;
      for (let i = 3; i < ink.length && !painted; i += 4) painted = ink[i] > 0;
      if (!painted) continue;
      pen.drawImage(cut, x, y);
      out.push({ box: [p.box[0] * dpr, p.box[1] * dpr, p.box[2] * dpr, p.box[3] * dpr], layer: { id: `part${p.n}@${o.at}`, label: p.label, target: { selector: p.sel }, file: await save(cut), rect: [x / dpr, y / dpr, w / dpr, h / dpr], depth: p.depth, verified: { ok: false, diff: 1 } } });
    }
  } finally {
    await sp.cdp.send('Emulation.setDefaultBackgroundColorOverride', {}).catch(() => {});
    await sp.page.evaluate(restore).catch(() => {});
    await unpin();
  }
  for (const { layer, box } of out) {
    const diff = pixelDiff(real, again, box);
    layer.verified = { ok: diff <= MAX_DIFF, diff: Math.round(diff * 1e5) / 1e5 };
  }
  return out.map((x) => x.layer);
}

/** Replays a stored shot to its end and separates the page there. */
export async function extractLayers(session: SiteSession, o: { capture: Capture; plan: ShotPlan; projectDir: string; max?: number }): Promise<DomLayer[]> {
  return session.withFreshPage(() => replay(session, o));
}
async function replay(session: SiteSession, o: Parameters<typeof extractLayers>[1]): Promise<DomLayer[]> {
  const { sp, targets } = await openReady(session, o.plan, o.plan.view, { url: o.plan.url });
  try {
    // Same steps in the same time as the film, without taking pictures.
    const frameMs = 1000 / o.plan.fps;
    const drive: Drive = { glide: true, frameMs, event: () => {}, touch: () => {}, pass: async (ms) => { let any = false; for (let left = ms; left > 1e-6; left -= frameMs) any = (await sp.advance(Math.min(frameMs, left))).moved || any; return any; } };
    for (const st of o.plan.script) await performStep(sp, targets, st, drive);
    if (sp.view.mobile) await sp.mouse.move(-10, -10);
    return await layersFromPage(sp, { projectDir: o.projectDir, captureId: o.capture.id, at: o.capture.durationSec, named: o.capture.anchors.filter((a) => !a.id.startsWith('control-')).map((a) => ({ sel: a.target.selector, label: a.label })), max: o.max });
  } finally { await sp.close(); }
}
