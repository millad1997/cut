/**
 * Opens the live demo the way the player will, brings it to the filmed state with the same script, takes a picture and compares.
 * What this reports is measured, never assumed: if the page cannot be brought there, there is no match.
 */
import type { Browser, Page } from 'playwright';
import { launchBrowser } from '@cut/website/browser.ts';
import { compareShots } from './compare.ts';
import type { LiveLink, Match, Placement } from './manifest.ts';
import { FrameTalk, reachState, StepRefused, type Wire } from './protocol.ts';

/** The page is its own parent here, so messages go around within it. The proxy must admit its own address for that. */
async function wireTo(page: Page, origin: string): Promise<Wire> {
  let hear: (data: unknown) => void = () => {};
  await page.exposeBinding('__cutHear', (src, data: unknown) => { if (new URL(src.frame.url()).origin === origin) hear(data); });
  await page.addInitScript(() => { addEventListener('message', (e) => { if (e.source === window && e.data?.type) (window as unknown as { __cutHear(d: unknown): void }).__cutHear(e.data); }); });
  return {
    send(m) { page.evaluate(([msg, to]) => window.postMessage(msg, to as string), [m, origin] as const).catch(() => { /* the page is moving on; the next one says hello again */ }); },
    listen(fn) { hear = fn; return () => { hear = () => {}; }; },
  };
}

export interface CheckOptions {
  link: LiveLink; startUrl: string; density: number;
  filmed: Buffer; filmedScroll: number; filmedDensity: number;
  placement: Placement | null; frame: Buffer | null; frameSize: { width: number; height: number };
  browser?: Browser; signal?: AbortSignal; onStep?(done: number, total: number): void;
}
export interface CheckResult { match: Match; /** Why the demo cannot be shown at this point; null when it can. */ failed: string | null; shot: Buffer | null; problems: string[] }

export async function checkDemo(o: CheckOptions): Promise<CheckResult> {
  const browser = o.browser ?? await launchBrowser(), checkedAt = new Date().toISOString();
  // Only a page that answered has been checked. Silence may be a slow computer, so the player will try again.
  const none = (why: string, answered: boolean): CheckResult => ({ match: { verdict: answered ? 'different' : 'unchecked', score: null, swap: null, differs: [], note: why, checkedAt: answered ? checkedAt : null }, failed: why, shot: null, problems });
  const problems: string[] = [];
  // A plain desktop browser, because that is what will show the frame: no phone emulation, no touch.
  const context = await browser.newContext({ viewport: o.link.window, deviceScaleFactor: o.density, serviceWorkers: 'block', acceptDownloads: false });
  const stop = () => { void context.close().catch(() => {}); };
  o.signal?.addEventListener('abort', stop, { once: true });
  try {
    const page = await context.newPage(), talk = new FrameTalk(await wireTo(page, o.link.origin), { calm: o.link.mobile });
    talk.onNotice = (n) => { if (n.what === 'blocked') problems.push(`The page asks for something from ${n.detail}, which a live demo may not reach.`); };
    try {
      await page.goto(o.startUrl, { waitUntil: 'commit', timeout: 45_000 });
      const reached = await reachState(talk, o.link, o.onStep, 45_000);
      const shot = await page.screenshot({ type: 'png', animations: 'allow', caret: 'hide' });
      const m = await compareShots({ live: shot, filmed: o.filmed, window: o.link.window, filmedScroll: o.filmedScroll, filmedDensity: o.filmedDensity, placement: o.placement, frame: o.frame, frameSize: o.frameSize });
      // Pictures can look alike while the words differ, and the other way round. Both have to agree before anything is called a match.
      if (!reached.same && m.verdict === 'matched') { m.verdict = 'close'; m.note = `The live page looks almost like the filmed frame, but not everything is as filmed. ${reached.differences[0]}`; }
      else if (!reached.same) m.note += ` ${reached.differences[0]}`;
      return { match: { ...m, checkedAt }, failed: null, shot, problems };
    } catch (e) {
      if (o.signal?.aborted) throw o.signal.reason ?? e;
      return none(e instanceof Error ? e.message.split('\n')[0] : String(e), e instanceof StepRefused);
    } finally { talk.close(); }
  } finally {
    o.signal?.removeEventListener('abort', stop);
    await context.close().catch(() => {});
    if (!o.browser) await browser.close().catch(() => {});
  }
}
