/**
 * The isolated browser. Every page gets its own throw-away context (no cookies, history or sign-ins of the user),
 * the safety policy on every request, and a clock that only CUT moves.
 *
 * Virtual time has three parts, stepped together by `advance`:
 *  - page.clock drives Date, timers and requestAnimationFrame
 *  - the document timeline is stopped, and CSS animations, transitions and Web Animations are moved by hand
 *  - the network runs in real time, but page time waits for it, so loading never costs film time
 */
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page, type Response, type Route } from 'playwright';
import { ShotError, SiteError, explainNavigationError, throwIfAborted } from './errors.ts';
import { guardPage, installPageLib, type PageLib } from './inpage.ts';
import { accessProblem, decideRequest, LEAVES_SITE, isLocalHost, robotsAllows, sameSite } from './policy.ts';
import type { PageModel, Snapshot } from './types.ts';

export interface View { width: number; height: number; dpr: number; mobile: boolean }
export const PHONE: View = { width: 402, height: 874, dpr: 3, mobile: true };
export const DESKTOP: View = { width: 1280, height: 800, dpr: 2, mobile: false };

export type StorageState = Exclude<Parameters<Browser['newContext']>[0], undefined>['storageState'];
export interface Blocked { url: string; method: string; reason: string; during: string }

const LOAD_TIMEOUT = 25_000;
/** No single question to a page takes this long unless its scripts are stuck in a loop. */
const ANSWER_TIMEOUT = 20_000;
const CACHE_LIMIT = 96 * 1024 * 1024;
const CACHED_TYPES = new Set(['script', 'stylesheet', 'font', 'image']);

export async function launchBrowser(): Promise<Browser> {
  const args = ['--disable-background-networking', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none'];
  try {
    return await chromium.launch({ args });
  } catch (first) {
    // Installed Chrome is a fair substitute: Playwright still gives it a new, empty profile.
    try { return await chromium.launch({ args, channel: 'chrome' }); } catch { /* report the first problem */ }
    const text = first instanceof Error ? first.message : String(first);
    if (/Executable doesn't exist|playwright install/i.test(text)) throw new SiteError('browser', 'The browser CUT films with is not installed yet.', 'Run "npm run setup", then try again.');
    throw new SiteError('browser', `The browser could not start: ${text.split('\n')[0]}`, 'Run "npm run doctor" to check the installation.');
  }
}

export interface SessionOptions { url: URL; storageState?: StorageState; signal?: AbortSignal; /** Fixed page date, so a reshoot sees the same "today". */ clockTime?: number; browser?: Browser }

/** One run against one site: a browser, the policy, and what the policy stopped. */
export class SiteSession {
  readonly site: URL;
  readonly clockTime: number;
  readonly blocked: Blocked[] = [];
  readonly notes: string[] = [];
  readonly local: boolean;
  private readonly browser: Browser;
  private readonly ownsBrowser: boolean;
  private readonly storageState?: StorageState;
  private readonly signal?: AbortSignal;
  private readonly cache = new Map<string, { status: number; headers: Record<string, string>; body: Buffer }>();
  private cacheBytes = 0;
  private robots = '';
  private readonly contexts = new Set<BrowserContext>();

  private constructor(browser: Browser, o: SessionOptions) {
    this.browser = browser;
    this.ownsBrowser = !o.browser;
    this.site = o.url;
    this.local = isLocalHost(o.url.hostname);
    this.storageState = o.storageState;
    this.signal = o.signal;
    this.clockTime = o.clockTime ?? new Date().setHours(10, 0, 0, 0);
  }

  static async open(o: SessionOptions): Promise<SiteSession> {
    throwIfAborted(o.signal);
    return new SiteSession(o.browser ?? await launchBrowser(), o);
  }

  /** A new page in its own empty context. `seed` drives Math.random in the page. */
  async page(view: View, o: { seed?: number } = {}): Promise<SitePage> {
    throwIfAborted(this.signal);
    const version = this.browser.version();
    const platform = view.mobile ? 'Linux; Android 14; Pixel 8' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
    const context = await this.browser.newContext({
      viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.dpr, isMobile: view.mobile, hasTouch: view.mobile,
      acceptDownloads: false, serviceWorkers: 'block', permissions: [], ignoreHTTPSErrors: this.local, colorScheme: 'light', reducedMotion: 'no-preference',
      // Says plainly what is visiting. CUT never disguises itself to get past a check.
      userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} ${view.mobile ? 'Mobile ' : ''}Safari/537.36 CUT/0.1`,
      ...(this.storageState ? { storageState: this.storageState } : {}),
    });
    this.contexts.add(context);
    await context.addInitScript(guardPage, o.seed ?? 1);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const sp = new SitePage(this, page, cdp, view, this.signal);
    await context.route('**/*', (route) => this.handle(route, sp));
    context.on('page', (p) => { if (p !== page) { this.note('The page tried to open another window; CUT closed it.'); p.close().catch(() => {}); } });
    page.on('download', (d) => { this.note(`The page started a download (${d.suggestedFilename().slice(0, 80)}); CUT did not keep it.`); d.cancel().catch(() => {}); });
    page.on('dialog', (d) => { this.note(`The page showed a message box: "${d.message().slice(0, 160)}". CUT dismissed it.`); d.dismiss().catch(() => {}); });
    // Listening switches off the native file chooser; nothing is ever chosen.
    page.on('filechooser', () => this.note('The page asked for a file; CUT did not give it one.'));
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
    await page.clock.install({ time: this.clockTime });
    return sp;
  }

  async close(): Promise<void> {
    await Promise.all([...this.contexts].map((c) => c.close().catch(() => {})));
    if (this.ownsBrowser) await this.browser.close().catch(() => {});
  }

  /** For pages CUT finds by itself: on this site, and not refused by robots.txt. */
  mayVisit(url: URL): boolean { return sameSite(url, this.site) && (this.local || robotsAllows(this.robots, url.pathname + url.search)); }
  forget(context: BrowserContext): void { this.contexts.delete(context); }
  note(text: string): void { if (!this.notes.includes(text)) this.notes.push(text); }

  private async handle(route: Route, sp: SitePage): Promise<void> {
    const req = route.request();
    const main = req.isNavigationRequest() && req.frame() === sp.page.mainFrame();
    const verdict = decideRequest({ url: req.url(), method: req.method(), resourceType: req.resourceType(), isMainNavigation: main, postData: req.postData() }, this.site);
    try {
      if (!verdict.allow) {
        let where = req.url();
        try { const u = new URL(where); where = u.origin + u.pathname; } catch { /* keep as is */ }
        // Query strings can carry tokens, so they are left out of the record.
        this.blocked.push({ url: where.slice(0, 200), method: req.method(), reason: verdict.reason, during: sp.doing });
        // An aborted navigation leaves the visitor where they were; any other error would put an error page in the picture.
        await route.abort(main ? 'aborted' : 'blockedbyclient');
        return;
      }
      const hit = req.method() === 'GET' ? this.cache.get(req.url()) : undefined;
      if (hit) await route.fulfill(hit); else await route.continue();
    } catch { /* the page went away while the request was being decided */ }
  }

  /** Remembers static files of a remote site, so trying ten interactions does not download it ten times. */
  remember(res: Response): void {
    const req = res.request();
    if (this.local || req.method() !== 'GET' || res.status() !== 200 || !CACHED_TYPES.has(req.resourceType()) || this.cache.has(req.url()) || this.cacheBytes > CACHE_LIMIT) return;
    res.body().then(async (body) => {
      const headers = await res.allHeaders();
      for (const h of ['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie']) delete headers[h];
      this.cache.set(req.url(), { status: 200, headers, body });
      this.cacheBytes += body.length;
    }).catch(() => { /* not available any more; it will simply be fetched again */ });
  }

  /** Reads robots.txt the way the page itself would be read. Unreachable or missing means there are no rules. */
  async checkRobots(): Promise<void> {
    if (this.local) return;
    const sp = await this.page({ width: 402, height: 400, dpr: 1, mobile: false });
    try {
      const res = await sp.page.goto(new URL('/robots.txt', this.site).href, { timeout: 8000, waitUntil: 'commit' });
      const type = (await res?.headerValue('content-type')) ?? '';
      if (!res || res.status() !== 200 || !/text\/plain/i.test(type)) return;
      this.robots = (await res.text()).slice(0, 500_000);
      if (!this.mayVisit(this.site)) {
        throw new SiteError('robots', `${this.site.host} asks automated visitors not to open this page (robots.txt), so CUT did not.`, 'If this is your site, add "User-agent: CUT" with "Allow: /" to robots.txt, or paste the address of a copy running on this computer.');
      }
    } catch (e) {
      if (e instanceof SiteError) throw e;
      // A site without a readable robots.txt has not refused anything. If the site is down, opening the page says so.
    } finally { await sp.close(); }
  }
}

export interface SettleResult { stable: boolean; tookMs: number }

export class SitePage {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly view: View;
  /** What CUT is doing right now, for the record of blocked requests. */
  doing = 'opening the page';
  readonly resources = new Map<string, Promise<Buffer | null>>();
  /** Collect files the page depends on, for fingerprints. */
  collect = false;
  private readonly session: SiteSession;
  private readonly signal?: AbortSignal;
  private readonly inFlight = new Set<unknown>();
  private paused = false;
  private installedAt = Date.now();
  private scrolled = '';
  /** Fractions of a millisecond the page clock cannot represent. */
  private debt = 0;

  /** Input that gives up when the page no longer answers. */
  readonly mouse = {
    move: (x: number, y: number, o?: { steps?: number }) => this.answer(this.page.mouse.move(x, y, o)),
    down: () => this.answer(this.page.mouse.down()),
    up: () => this.answer(this.page.mouse.up()),
  };
  readonly keyboard = {
    press: (key: string) => this.answer(this.page.keyboard.press(key)),
    type: (text: string) => this.answer(this.page.keyboard.type(text)),
  };

  constructor(session: SiteSession, page: Page, cdp: CDPSession, view: View, signal?: AbortSignal) {
    this.session = session; this.page = page; this.cdp = cdp; this.view = view; this.signal = signal;
    page.on('request', (r) => { if (!['eventsource', 'websocket', 'media', 'ping'].includes(r.resourceType())) this.inFlight.add(r); });
    page.on('requestfinished', (r) => this.inFlight.delete(r));
    page.on('requestfailed', (r) => this.inFlight.delete(r));
    page.on('response', (r) => {
      session.remember(r);
      const type = r.request().resourceType();
      if (this.collect && r.status() === 200 && ['document', 'stylesheet', 'script', 'font', 'image'].includes(type)) this.resources.set(r.url(), r.body().catch(() => null));
    });
  }

  /** A page stuck in a loop would otherwise keep CUT waiting for ever. */
  async answer<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new ShotError('failed', `The page stopped responding during "${this.doing}", so CUT gave up on that step.`)), ANSWER_TIMEOUT); });
    try { return await Promise.race([work, late]); } finally { clearTimeout(timer); work.catch(() => {}); }
  }

  async close(): Promise<void> {
    const ctx = this.page.context();
    this.session.forget(ctx);
    await ctx.close().catch(() => {});
  }

  /** Opens an address, waits for it to be ready, then stops time. */
  async open(url: string = this.session.site.href): Promise<PageModel> {
    throwIfAborted(this.signal);
    this.doing = 'opening the page';
    if (this.paused) { await this.page.clock.resume(); this.paused = false; }
    let res: Response | null = null;
    const before = this.session.blocked.length;
    const leaving = () => {
      const b = this.session.blocked.slice(before).find((x) => x.reason === LEAVES_SITE);
      return b ? new SiteError('redirected', `${this.session.site.host} sends visitors to another site (${new URL(b.url).host}).`, 'Paste that address instead if it is the site you mean.') : null;
    };
    try {
      res = await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT });
      // A page that never fires "load" (a hanging ad, a stream) is still usable.
      await this.page.waitForLoadState('load', { timeout: 12_000 }).catch(() => this.session.note('Some files of the page never finished loading. CUT went on without them.'));
    } catch (e) {
      throwIfAborted(this.signal);
      throw leaving() ?? explainNavigationError(e, url) ?? new SiteError('unreachable', `${new URL(url).host} could not be opened: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
    const landed = new URL(this.page.url());
    if (!sameSite(landed, this.session.site)) throw new SiteError('redirected', `${this.session.site.host} sends visitors to ${landed.host}.`, 'Paste that address instead if it is the site you mean.');
    const type = (await res?.headerValue('content-type')) ?? 'text/html';
    if (res && res.status() < 400 && !/html|xml/i.test(type)) throw new SiteError('not-a-page', `${url} is a file (${type.split(';')[0]}), not a web page.`);
    await this.freeze();
    let model = await this.lib('model');
    const facts = async (m: PageModel) => accessProblem({ status: res?.status() ?? 200, url: m.url, title: m.title, text: (await this.page.evaluate(() => document.body?.innerText.slice(0, 3000) ?? '')), passwordFields: m.passwordFields, textLength: m.textLength, challengeFrame: m.challengeFrame }, this.session.site);
    const problem = await facts(model);
    if (problem) throw problem;
    if (model.textLength === 0 && model.media.canvases === 0) {
      await this.settle({ stableMs: 1500, timeoutMs: 8000 });
      model = await this.lib('model');
      const late = await facts(model);
      if (late) throw late;
      const gone = model.textLength === 0 ? leaving() : null;
      if (gone) throw gone;
    }
    return model;
  }

  /** Fonts and pictures in, intro animations finished, clock stopped at a round, repeatable time. */
  private async freeze(): Promise<void> {
    await Promise.race([this.page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight * 2).map((i) => i.decode().catch(() => {})));
    }).catch(() => {}), wait(6000)]);
    await this.networkIdle(3000);
    const elapsed = Date.now() - this.installedAt;
    await this.page.clock.pauseAt(this.session.clockTime + Math.ceil((elapsed + 400) / 10_000) * 10_000);
    this.paused = true;
    await this.settle({ stableMs: 400, timeoutMs: 6000 });
    await this.lib('tick', 10_000);
    await this.settle({ stableMs: 300, timeoutMs: 2000 });
  }

  async networkIdle(maxMs: number): Promise<boolean> {
    const t0 = Date.now();
    while (this.inFlight.size > 0) {
      if (Date.now() - t0 > maxMs) {
        // Long polls and streams never end. They are background from now on, or every later wait would last this long too.
        this.inFlight.clear();
        return false;
      }
      await wait(15);
    }
    return true;
  }

  /** Calls a method of the page library, installing it first if the page is new. */
  async lib<K extends keyof PageLib>(method: K, ...args: Parameters<PageLib[K]>): Promise<Awaited<ReturnType<PageLib[K]>>> {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.answer(this.page.evaluate(async ([m, a]) => {
          const lib = (window as any).__cut;
          return lib ? { ok: true, value: await lib[m as string](...(a as unknown[])) } : { ok: false, value: null };
        }, [method, args] as const));
        if (r.ok) return r.value as Awaited<ReturnType<PageLib[K]>>;
        await this.answer(this.page.evaluate(installPageLib));
      } catch (e) {
        // A navigation can tear the page away between two calls.
        if (attempt >= 2 || !/context was destroyed|navigat|Cannot find context/i.test(String(e))) throw e;
        await this.page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {});
      }
    }
  }

  /**
   * Moves page time forward and reports whether anything moved. Animations first, so one started by a timer in this step
   * begins at zero. Endless animations (a pulsing dot) are reported apart, or a page that has one would never seem to rest.
   */
  async advance(ms: number): Promise<{ moved: boolean; endless: boolean }> {
    this.debt += ms;
    const whole = Math.round(this.debt);
    this.debt -= whole;
    if (whole <= 0) return { moved: false, endless: false };
    const before = await this.lib('tick', whole);
    if (before.videos) await this.lib('seekVideos', whole);
    await this.answer(this.page.clock.runFor(whole));
    const a = await this.lib('activity'), at = `${a.sx},${a.sy}`, slid = at !== this.scrolled;
    this.scrolled = at;
    return { moved: slid || a.mutations > 0 || a.finite > 0 || before.finite > 0 || this.inFlight.size > 0, endless: a.infinite > 0 || a.playing > 0 || before.videos > 0 };
  }

  /** Hands time back to the page, for content that only runs on real time. */
  async goLive(): Promise<void> {
    await this.lib('releaseVideos');
    await this.cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await this.page.clock.resume();
    this.paused = false;
  }

  /** Lets page time run until nothing has changed for `stableMs`. */
  async settle(o: { stableMs?: number; timeoutMs?: number; stepMs?: number } = {}): Promise<SettleResult> {
    const { stableMs = 700, timeoutMs = 4000, stepMs = 100 } = o;
    let quiet = 0, t = 0;
    while (t < timeoutMs) {
      throwIfAborted(this.signal);
      await this.networkIdle(4000);
      const { moved } = await this.advance(stepMs);
      t += stepMs;
      quiet = moved ? 0 : quiet + stepMs;
      if (quiet >= stableMs) return { stable: true, tookMs: t };
    }
    return { stable: false, tookMs: t };
  }

  snapshot(): Promise<Snapshot> { return this.lib('snapshot'); }

  /** The viewport, one image pixel per device pixel. `full` takes the whole page without changing its layout; `clip` is in page coordinates. */
  async screenshot(o: { full?: { width: number; height: number }; clip?: [number, number, number, number]; /** One pixel per CSS px: enough to compare, and much faster. */ rough?: boolean } = {}): Promise<Buffer> {
    const [x, y, width, height] = o.full ? [0, 0, o.full.width, o.full.height] : o.clip ?? [...await this.answer(this.page.evaluate(() => [scrollX, scrollY] as [number, number])), this.view.width, this.view.height];
    // Without an explicit scale the browser answers in CSS pixels, whatever the page's own density.
    const r = await this.answer(this.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x, y, width, height, scale: o.rough ? 1 : this.view.dpr }, captureBeyondViewport: o.full !== undefined || o.clip !== undefined }));
    return Buffer.from(r.data, 'base64');
  }
}

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
