/**
 * Films CUT's own interface with CUT's own way of filming pages: page time only moves when a picture is taken, so every shot is
 * sharp and evenly paced however long the work behind it takes. What is pressed is really pressed and what is dropped is really
 * dropped; while the server works, page time stands still, and the film leaves the waiting out. That is said in the credits.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Capture, CaptureEvent, Rect } from '@cut/core';
import { SiteSession, type SitePage, type View } from '@cut/website';

const FPS = 30, STEP = 1000 / FPS;
const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const round = (n: number, d = 1000) => Math.round(n * d) / d;

export interface TakeOptions { id: string; name: string; /** Where in the interface it starts, for example "#/project/…". */ at?: string; view: View; /** Project folder that keeps the pictures. */ dir: string }

/** Opens an isolated browser on our own CUT. It is marked as a demo that may change, so that its buttons work. */
export const openStudio = (url: string): Promise<SiteSession> => SiteSession.open({ url: new URL(url), mayChange: [new URL(url).origin] as never });

export class Take {
  readonly sp: SitePage;
  t = 0;
  private readonly o: TakeOptions;
  private readonly frames: Capture['frames'] = [];
  private readonly events: CaptureEvent[] = [];
  private readonly tracked: { id: string; label: string; selector: string }[] = [];
  private readonly anchors: Capture['anchors'] = [];
  private readonly writes: Promise<void>[] = [];
  /** Real seconds during which page time stood still. */
  waited = 0;
  private constructor(sp: SitePage, o: TakeOptions) { this.sp = sp; this.o = o; }

  static async open(session: SiteSession, o: TakeOptions): Promise<Take> {
    const sp = await session.page(o.view);
    await sp.open(new URL(o.at ?? '', session.site).href);
    await mkdir(join(o.dir, 'captures', o.id), { recursive: true });
    return new Take(sp, o);
  }

  /** Follow an element, so that cameras and marks can find it later. */
  follow(id: string, label: string, selector: string): void { this.tracked.push({ id, label, selector }); this.anchors.push({ id, label, target: { selector }, track: [], text: [] }); }

  async shoot(): Promise<void> {
    const png = await this.sp.screenshot(), hash = createHash('sha1').update(png).digest('hex').slice(0, 20), rel = `captures/${this.o.id}`;
    if (this.frames.at(-1)?.hash !== hash) {
      this.frames.push({ t: round(this.t), file: `${rel}/${hash}.png`, hash });
      const file = join(this.o.dir, rel, `${hash}.png`);
      if (!existsSync(file)) this.writes.push(writeFile(file, png));
    }
    for (const [i, x] of this.tracked.entries()) {
      const box = await this.box(x.selector), a = this.anchors[i], last = a.track.at(-1);
      if (!last || JSON.stringify(last.rect) !== JSON.stringify(box)) a.track.push({ t: round(this.t), rect: box });
    }
  }
  /** Page time passes and is filmed. */
  async roll(sec: number): Promise<void> {
    if (!this.frames.length) await this.shoot();
    for (let n = Math.round(sec * FPS); n > 0; n--) { await this.sp.advance(STEP); this.t += 1 / FPS; await this.shoot(); }
  }
  /** Page time passes unseen. */
  async skip(sec: number): Promise<void> { for (let left = sec * 1000; left > 1; left -= 100) await this.sp.advance(Math.min(100, left)); }

  /** Waits in real time for the server while the page's clock rests. Answers from the server still reach the page. */
  async until(what: string, test: () => Promise<boolean>, minutes = 45, stepMs = 1): Promise<void> {
    const from = Date.now();
    while (!(await test())) {
      if (Date.now() - from > minutes * 60_000) throw new Error(`${this.o.name}: ${what} did not happen within ${minutes} minutes.`);
      await wait(Date.now() - from < 4000 ? 30 : 500);
      await this.sp.advance(stepMs);
    }
    this.waited += (Date.now() - from) / 1000;
  }
  /** Films one picture for every `everySec` of real time, until something has happened: real work, told faster. */
  async lapse(everySec: number, what: string, test: () => Promise<boolean>, minutes = 45): Promise<void> {
    const from = Date.now();
    while (!(await test())) {
      if (Date.now() - from > minutes * 60_000) throw new Error(`${this.o.name}: ${what} did not happen within ${minutes} minutes.`);
      const next = Date.now() + everySec * 1000;
      await this.roll(1 / FPS);
      await wait(Math.max(0, next - Date.now()));
    }
    this.waited += (Date.now() - from) / 1000;
  }

  async box(selector: string): Promise<Rect | null> {
    return this.sp.page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? ([r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10) as [number, number, number, number]) : null; }, selector);
  }
  async has(selector: string): Promise<boolean> { return (await this.sp.page.locator(selector).count()) > 0; }
  async need(selector: string): Promise<Rect> { const b = await this.box(selector); if (!b) throw new Error(`${this.o.name}: ${selector} is not on the page.`); return b; }
  text(selector: string): Promise<string[]> { return this.sp.page.locator(selector).allInnerTexts(); }

  event(e: Omit<CaptureEvent, 't'>): void { this.events.push({ ...e, t: round(this.t) }); }
  /** Presses the middle of an element, or a point inside it given as shares of its box. */
  async press(selector: string, label: string, at: [number, number] = [0.5, 0.5]): Promise<void> {
    const r = await this.need(selector), x = r[0] + r[2] * at[0], y = r[1] + r[3] * at[1];
    // The camera must never show a press that did not reach its button.
    const hit = await this.sp.page.evaluate(([s, px, py]) => { const e = document.querySelector(s as string), at = document.elementFromPoint(px as number, py as number); return !!e && !!at && (e === at || e.contains(at)); }, [selector, x, y] as const);
    if (!hit) throw new Error(`${this.o.name}: “${label}” is out of the picture or covered (${selector}).`);
    await this.sp.mouse.move(x, y);
    await this.roll(1 / FPS);
    this.event({ type: 'tap', point: [round(x, 10), round(y, 10)], rect: r, label });
    await this.sp.mouse.down(); await this.roll(3 / FPS);
    await this.sp.mouse.up(); await this.roll(1 / FPS);
  }
  /** Types at an even pace, two or three pictures a key. */
  async type(selector: string, text: string, frames = 2): Promise<void> {
    const rect = await this.need(selector);
    let soFar = '';
    for (const ch of text) { await this.sp.keyboard.type(ch); soFar += ch; this.event({ type: 'type', rect, text: soFar, label: 'Type the address' }); await this.roll(frames / FPS); }
  }
  /** Moves the pointer with the button held, for scrubbing. */
  async drag(from: [number, number], to: [number, number], sec: number, ease: (u: number) => number = (u) => u, ready?: () => Promise<boolean>): Promise<void> {
    await this.sp.mouse.move(...from); await this.sp.mouse.down();
    this.event({ type: 'slide', point: from, label: 'Scrub' });
    const n = Math.round(sec * FPS);
    for (let i = 1; i <= n; i++) {
      const u = ease(i / n), p: [number, number] = [round(from[0] + (to[0] - from[0]) * u, 10), round(from[1] + (to[1] - from[1]) * u, 10)];
      await this.sp.mouse.move(...p);
      // Each picture waits until the page shows this very moment.
      if (ready) { await this.sp.advance(16); await this.until('the exact frame', ready, 1, 16); }
      await this.roll(1 / FPS); this.event({ type: 'slide', point: p, label: 'Scrub' });
    }
    await this.sp.mouse.up();
  }
  /** Drops files or a folder from this computer the way a person does: Chromium itself carries them over the page and lets go. */
  async carry(files: string[], path: [number, number][], hold: number): Promise<void> {
    const data = { items: [], files, dragOperationsMask: 1 }, send = (type: 'dragEnter' | 'dragOver' | 'drop', [x, y]: [number, number]) => this.sp.cdp.send('Input.dispatchDragEvent', { type, x, y, data });
    await send('dragEnter', path[0]);
    for (const p of path) { await send('dragOver', p); await this.roll(1 / FPS); }
    await this.roll(hold);
    const last = path.at(-1)!;
    this.event({ type: 'slide', point: last, label: 'Drop the folder' });
    await send('drop', last);
  }

  async finish(): Promise<Capture> {
    await Promise.all(this.writes);
    const { view, id, name } = this.o, url = this.sp.page.url();
    const c: Capture = {
      id, name, url, finalUrl: url, pageTitle: 'CUT', capturedAt: new Date().toISOString(), viewport: { ...view }, script: [], frames: this.frames, durationSec: round(this.t), events: this.events,
      anchors: this.anchors, layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [],
    };
    await writeFile(join(this.o.dir, 'captures', id, 'take.json'), JSON.stringify({ capture: c, waitedSec: Math.round(this.waited) }));
    await this.sp.close();
    return c;
  }
}
