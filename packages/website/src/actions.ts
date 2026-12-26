/** Performs one scripted step on the page. Exploration and filming share this code, so what was tried is what is filmed. */
import type { ActionStep, CaptureEvent, Target } from '@cut/core';
import type { SitePage } from './browser.ts';
import { ShotError } from './errors.ts';
import type { Box } from './types.ts';

/** How page time passes during a step: exploration skips ahead, filming takes pictures. */
export interface Drive {
  /** Returns whether anything moved. */
  pass(ms: number): Promise<boolean>;
  event(e: Omit<CaptureEvent, 't' | 'stepId'>): void;
  /** Something changed that the page itself cannot report, such as the pressed state of a button. */
  touch(): void;
  /** Exploration jumps; filming glides. */
  glide: boolean;
  /** Length of one picture; movements made by CUT itself are cut into steps of this size. */
  frameMs: number;
}

const PRESS_MS = 100, KEY_MS = 90;

export const describeTarget = (t: Target | undefined): string => (t ? `${t.role && t.role !== 'textbox' ? `${t.role} ` : ''}"${t.name || t.text || t.selector}"` : 'page');

/** Matches script targets to the page, remembering each match so a control that renames itself is still the same control. */
export class Targets {
  private readonly sp: SitePage;
  private readonly found = new Map<string, string>();
  constructor(sp: SitePage) { this.sp = sp; }

  async tryResolve(t: Target): Promise<string | null> {
    const had = this.found.get(t.selector);
    if (had) return had;
    const keep = (sel: string) => { this.found.set(t.selector, sel); return sel; };
    const here = (await this.sp.lib('count', t.selector)) === 1 ? await this.sp.lib('describe', t.selector) : null;
    if (here && (!t.name || here.name === t.name) && (!t.role || here.role === t.role)) return keep(t.selector);
    if (t.role && t.name) {
      const same = await this.sp.lib('findByName', t.role, t.name);
      if (same.length === 1) return keep(same[0]);
      if (same.length > 1 && t.nth !== undefined && same[t.nth]) return keep(same[t.nth]);
    }
    // An id or test id still identifies a relabelled control; a position in the page does not.
    if (here && (!t.role || here.role === t.role) && !/:nth-of-type/.test(t.selector)) return keep(t.selector);
    if (!t.role && !t.name && (await this.sp.lib('count', t.selector)) >= 1) return keep(t.selector);
    return null;
  }
  async resolve(t: Target, stepId?: string): Promise<string> {
    const sel = await this.tryResolve(t);
    if (!sel) throw new ShotError('missing-anchor', `The ${describeTarget(t)} is not on the page.`, stepId);
    return sel;
  }
}

const smooth = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

async function scrollY(sp: SitePage, drive: Drive, to: number): Promise<void> {
  const at = await sp.lib('scrollInfo', null);
  const y1 = Math.round(Math.max(0, Math.min(at.max, to)));
  if (Math.abs(y1 - at.y) < 2) return;
  drive.event({ type: 'scroll', label: 'scroll', point: [sp.view.width / 2, sp.view.height / 2] });
  if (drive.glide) {
    const frames = Math.round(Math.min(1200, 420 + Math.abs(y1 - at.y) * 0.45) / drive.frameMs);
    for (let i = 1; i < frames; i++) { await sp.lib('scrollToY', Math.round(at.y + (y1 - at.y) * smooth(i / frames))); await drive.pass(drive.frameMs); }
  }
  await sp.lib('scrollToY', y1);
  await drive.pass(drive.frameMs);
}

/** Brings an element comfortably on screen and returns its box in viewport coordinates. */
async function bringIntoView(sp: SitePage, drive: Drive, sel: string, stepId: string): Promise<Box> {
  await sp.lib('revealInside', sel);
  let d = await sp.lib('describe', sel);
  if (!d) throw new ShotError('missing-anchor', `A control the shot needs is hidden (${sel}).`, stepId);
  const vh = sp.view.height;
  if (d.box[1] < 40 || d.box[1] + d.box[3] > vh - 40) {
    const i = await sp.lib('scrollInfo', sel);
    await scrollY(sp, drive, i.top - (vh - i.height) / 2);
    d = await sp.lib('describe', sel);
    if (!d) throw new ShotError('missing-anchor', `A control the shot needs disappeared while scrolling (${sel}).`, stepId);
  }
  return d.box;
}

async function checkUncovered(sp: SitePage, sel: string, x: number, y: number, step: ActionStep): Promise<void> {
  const cover = await sp.lib('coveredBy', sel, x, y);
  if (cover) throw new ShotError('failed', `The ${describeTarget(step.target)} is covered by something else on the page ("${cover}"), so it cannot be used.`, step.id);
}

async function press(sp: SitePage, drive: Drive, sel: string, box: Box, step: ActionStep, type: 'tap' | 'select' = 'tap'): Promise<void> {
  // A row that is one big button is pressed where a person would press it, or the film seems to choose whatever is in its middle.
  const [x, y] = (await sp.lib('pressPoint', sel)) ?? [box[0] + box[2] / 2, box[1] + box[3] / 2];
  await checkUncovered(sp, sel, x, y, step);
  await sp.mouse.move(x, y);
  drive.event({ type, point: [x, y], rect: box, label: step.label || step.target?.name });
  await sp.mouse.down();
  drive.touch();
  await drive.pass(PRESS_MS);
  await sp.mouse.up();
  drive.touch();
}

async function typeText(sp: SitePage, drive: Drive, sel: string, box: Box, step: ActionStep): Promise<void> {
  const value = step.value ?? '';
  const d = (await sp.lib('describe', sel))!;
  await press(sp, drive, sel, box, step);
  if (['date', 'time', 'datetime-local', 'month', 'week', 'color'].includes(d.type)) {
    // These fields have no typed form that works everywhere, so the value is set in one go.
    await sp.page.evaluate(([s, v]) => { const el = (window as any).__cut.el(s) as HTMLInputElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, value] as const);
    drive.event({ type: 'type', rect: box, text: value, label: step.label });
    await drive.pass(drive.frameMs);
    return;
  }
  if (d.value) { await sp.keyboard.press('ControlOrMeta+A'); drive.touch(); await drive.pass(KEY_MS); }
  if (!value && d.value) { await sp.keyboard.press('Backspace'); drive.touch(); }
  let soFar = '';
  for (const ch of value) {
    await sp.keyboard.type(ch);
    soFar += ch;
    drive.touch();
    drive.event({ type: 'type', rect: box, text: soFar, label: step.label });
    await drive.pass(KEY_MS);
  }
  const got = (await sp.lib('describe', sel))?.value ?? '';
  if (value && got === (d.value || '') && got !== value) throw new ShotError('failed', `The ${describeTarget(step.target)} did not take the text "${value}".`, step.id);
}

async function slide(sp: SitePage, drive: Drive, sel: string, box: Box, step: ActionStep): Promise<void> {
  const d = (await sp.lib('describe', sel))!;
  const goal = Number(step.value), from = Number(d.value);
  if (!Number.isFinite(goal)) throw new ShotError('failed', `The slider step "${step.label}" has no number to move to.`, step.id);
  const native = d.type === 'range';
  // A custom slider's role usually sits on the knob; the distance it travels is its parent's width.
  const track: Box = native ? box : await sp.page.evaluate((s) => { const r = (window as any).__cut.el(s).parentElement.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] as [number, number, number, number]; }, sel);
  const knob = native ? Math.min(28, track[3] || 16) : 0;
  const xOf = (v: number) => track[0] + knob / 2 + ((v - d.min) / (d.max - d.min || 1)) * (track[2] - knob);
  const y = box[1] + box[3] / 2, x0 = native ? xOf(Number.isFinite(from) ? from : d.min) : box[0] + box[2] / 2, x1 = xOf(goal);
  await checkUncovered(sp, sel, x0, y, step);
  await sp.mouse.move(x0, y);
  drive.event({ type: 'slide', point: [x0, y], rect: box, label: step.label, text: d.value });
  await sp.mouse.down();
  drive.touch();
  const frames = drive.glide ? Math.round(800 / drive.frameMs) : 6;
  for (let i = 1; i <= frames; i++) { await sp.mouse.move(x0 + (x1 - x0) * smooth(i / frames), y); drive.touch(); await drive.pass(drive.frameMs); }
  await sp.mouse.up();
  let now = Number((await sp.lib('describe', sel))?.value);
  for (let i = 0; i < 60 && native && Number.isFinite(now) && now !== goal; i++) {
    await sp.keyboard.press(now < goal ? 'ArrowRight' : 'ArrowLeft');
    const next = Number((await sp.lib('describe', sel))?.value);
    if (next === now || Math.sign(goal - next) !== Math.sign(goal - now)) break;
    now = next;
  }
  drive.touch();
  drive.event({ type: 'slide', point: [x1, y], rect: box, label: step.label, text: String((await sp.lib('describe', sel))?.value ?? goal) });
  await drive.pass(drive.frameMs);
}

/** Lets the page react until the step's explicit conditions hold. Never returns quietly when they do not. */
async function waitFor(sp: SitePage, drive: Drive, step: ActionStep): Promise<void> {
  const w = step.waitFor;
  if (!w) return;
  const limit = w.timeoutMs ?? 4000, tick = drive.glide ? drive.frameMs : 100;
  let quiet = 0, t = 0, met = false;
  for (;;) {
    if (!met) {
      const m = w.selector ? await sp.lib('matches', w.selector) : null;
      met = (!m || m.visible > 0) && (!w.text || (m ? m.text : await sp.lib('pageText')).includes(w.text));
    }
    if (met && quiet >= (w.stableMs ?? 0)) return;
    if (t >= limit) {
      // Pages that never rest (a clock, a pulsing dot) are fine as long as the named result is there.
      if (met) return;
      const now = w.selector ? (await sp.lib('matches', w.selector)).text : '';
      throw new ShotError('claim-changed', `After "${step.label}" the page should show ${w.text ? `"${w.text}"` : `"${w.selector}"`}, but ${now ? `it says "${now.slice(0, 160)}"` : `it did not within ${Math.round(limit / 100) / 10} s`}.`, step.id);
    }
    await sp.networkIdle(4000);
    quiet = (await drive.pass(tick)) ? 0 : quiet + tick;
    t += tick;
  }
}

async function check(sp: SitePage, step: ActionStep): Promise<void> {
  const e = step.expect;
  if (!e) return;
  const m = await sp.lib('matches', e.selector);
  if (m.visible === 0 && e.count !== 0) throw new ShotError('missing-anchor', `After "${step.label}" the result area (${e.selector}) is not on the page.`, step.id);
  if (e.count !== undefined && m.visible !== e.count) throw new ShotError('claim-changed', `After "${step.label}" there should be ${e.count} of ${e.selector}, but there ${m.visible === 1 ? 'is' : 'are'} ${m.visible}.`, step.id);
  if (e.text !== undefined && !m.text.includes(e.text)) throw new ShotError('claim-changed', `After "${step.label}" the page used to say "${e.text}". It now says "${m.text.slice(0, 160)}".`, step.id);
}

export async function performStep(sp: SitePage, targets: Targets, step: ActionStep, drive: Drive): Promise<void> {
  sp.doing = step.label || step.type;
  const target = async () => {
    if (!step.target) throw new ShotError('failed', `The step "${step.label}" does not say which control to use.`, step.id);
    return targets.resolve(step.target, step.id);
  };
  switch (step.type) {
    case 'goto': await sp.open(step.value); drive.event({ type: 'navigate', text: step.value, label: step.label }); drive.touch(); break;
    case 'tap': { const s = await target(); await press(sp, drive, s, await bringIntoView(sp, drive, s, step.id), step); break; }
    case 'type': { const s = await target(); await typeText(sp, drive, s, await bringIntoView(sp, drive, s, step.id), step); break; }
    case 'slide': { const s = await target(); await slide(sp, drive, s, await bringIntoView(sp, drive, s, step.id), step); break; }
    case 'select': {
      const s = await target(), box = await bringIntoView(sp, drive, s, step.id);
      // The operating system draws the open menu, so it can never appear in a page capture. The choice itself does.
      await checkUncovered(sp, s, box[0] + box[2] / 2, box[1] + box[3] / 2, step);
      drive.event({ type: 'select', point: [box[0] + box[2] / 2, box[1] + box[3] / 2], rect: box, label: step.label, text: step.value });
      await drive.pass(PRESS_MS);
      const got = await sp.page.evaluate(([sel, v]) => { const el = (window as any).__cut.el(sel) as HTMLSelectElement | null; if (!el) return false; const o = [...el.options].find((x) => x.value === v || x.text.trim() === v); if (!o) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, o.value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; }, [s, step.value ?? ''] as const);
      if (!got) throw new ShotError('missing-anchor', `The menu ${describeTarget(step.target)} no longer offers "${step.value}".`, step.id);
      drive.touch();
      break;
    }
    case 'hover': {
      const s = await target(), box = await bringIntoView(sp, drive, s, step.id);
      await sp.mouse.move(box[0] + box[2] / 2, box[1] + box[3] / 2, { steps: 3 });
      drive.touch();
      break;
    }
    case 'drag': {
      const s = await target(), box = await bringIntoView(sp, drive, s, step.id);
      const [dx, dy] = (step.value ?? '').split(',').map(Number);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new ShotError('failed', `The drag "${step.label}" has no distance.`, step.id);
      const x = box[0] + box[2] / 2, y = box[1] + box[3] / 2;
      await checkUncovered(sp, s, x, y, step);
      await sp.mouse.move(x, y); drive.event({ type: 'slide', point: [x, y], rect: box, label: step.label }); await sp.mouse.down(); drive.touch();
      const n = Math.round(660 / drive.frameMs);
      for (let i = 1; i <= n; i++) { await sp.mouse.move(x + dx * smooth(i / n), y + dy * smooth(i / n)); drive.touch(); await drive.pass(drive.frameMs); }
      await sp.mouse.up(); drive.touch(); drive.event({ type: 'slide', point: [x + dx, y + dy], label: step.label });
      break;
    }
    case 'press': {
      if (step.target) { const s = await target(); await bringIntoView(sp, drive, s, step.id); await sp.page.evaluate((sel) => (window as any).__cut.el(sel)?.focus({ preventScroll: true }), s); }
      drive.event({ type: 'key', text: step.value, label: step.label });
      await sp.keyboard.press(step.value ?? '');
      drive.touch();
      break;
    }
    case 'scrollTo': {
      // value: "top=120" puts the target's top edge 120 px below the top of the screen; "center" is the default.
      const s = step.target ? await target() : null, i = await sp.lib('scrollInfo', s);
      const top = /^top=(-?\d+)$/.exec(step.value ?? ''), y = /^y=(\d+)$/.exec(step.value ?? '');
      await scrollY(sp, drive, y ? Number(y[1]) : top ? i.top - Number(top[1]) : i.top - (i.vh - i.height) / 2);
      break;
    }
    case 'wait': break;
    case 'hold': await drive.pass(Number(step.value ?? 500)); break;
  }
  await waitFor(sp, drive, step);
  await check(sp, step);
}
