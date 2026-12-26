/**
 * The isolated browser. Every page gets its own throw-away context (no cookies, history or sign-ins of the user),
 * the safety policy on every request, and a clock that only CUT moves.
 *
 * The policy holds in four places. `handle` decides about each request of a page and knows what CUT was doing when it was made.
 * The gate (gate.ts) stands behind it for what no page answers for. The guard (guard.ts) runs in the page, for sockets, and behind it
 * frames.ts watches what leaves on one.
 *
 * Virtual time has three parts, stepped together by `advance`:
 *  - page.clock drives Date, timers and requestAnimationFrame
 *  - the document timeline is stopped, and CSS animations, transitions and Web Animations are moved by hand
 *  - the network runs in real time, but page time waits for it, so loading never costs film time
 */
import { createHash, randomBytes } from 'node:crypto';
import { browserOptions } from '@cut/media';
import { chromium, type Browser, type CDPSession, type Frame, type Page, type Request, type Response, type Route } from 'playwright';
import { isCrash, PageCrash, ShotError, SiteError, explainNavigationError, throwIfAborted } from './errors.ts';
import { isFile } from './acts.ts';
import { watchSockets } from './frames.ts';
import { Gate, type Guest } from './gate.ts';
import { guardFor, guardScript, isDevSocket, readReport, socketMayOpen } from './guard.ts';
import { guardPage, installPageLib, type PageLib } from './inpage.ts';
import { accessProblem, decideRequest, isDemo, isLocalHost, realMethod, robotsAllows, sameAddress, sameOwner, sameSite, wouldChange, type BlockKind, type MayChange } from './policy.ts';
import type { PageModel, Snapshot } from './types.ts';

export interface View { width: number; height: number; dpr: number; mobile: boolean }
export const PHONE: View = { width: 402, height: 874, dpr: 3, mobile: true };
export const DESKTOP: View = { width: 1280, height: 800, dpr: 2, mobile: false };

export type StorageState = Exclude<Parameters<Browser['newContext']>[0], undefined>['storageState'];
/** Something the page tried to send and CUT refused. `method` is "message" for one on an open socket. */
export interface Blocked { url: string; method: string; reason: string; during: string; /** Missing in models written before CUT told them apart. */ kind?: BlockKind; /** The last of so many alike that the page's guard stopped counting. */ more?: true }

const LOAD_TIMEOUT = 25_000;
/** A computer without a free core or memory can lose track of a browser for good. Nothing about a page takes this long otherwise. */
const BROWSER_TIMEOUT = 60_000;
/** No single question to a page takes this long unless its scripts are stuck in a loop. */
const ANSWER_TIMEOUT = 20_000;
const CACHE_LIMIT = 96 * 1024 * 1024;
const CACHED_TYPES = new Set(['script', 'stylesheet', 'font', 'image']);

export async function launchBrowser(): Promise<Browser> {
  const options = { ...browserOptions(), args: ['--disable-background-networking', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none'] };
  try {
    return await chromium.launch(options);
  } catch (first) {
    // Installed Chrome is a fair substitute: Playwright still gives it a new, empty profile.
    try { return await chromium.launch({ ...options, channel: 'chrome' }); } catch { /* report the first problem */ }
    const text = first instanceof Error ? first.message : String(first);
    if (/no usable sandbox|sandbox_host_linux|setuid sandbox|user namespace/i.test(text)) throw new SiteError('browser', 'The browser could not start, because this system does not let Chromium use its sandbox. CUT does not open websites without that protection.', 'Allow unprivileged user namespaces for Chromium, or install Google Chrome, then try again.');
    if (/Executable doesn't exist|playwright install/i.test(text)) throw new SiteError('browser', 'The browser CUT films with is not installed yet.', 'Run "npm run setup", then try again.');
    throw new SiteError('browser', `The browser could not start: ${text.split('\n')[0]}`, 'Run "npm run doctor" to check the installation.');
  }
}

export interface SessionOptions { url: URL; /** Local sites the user marked as demos that may change. Everything else is only read. */ mayChange?: MayChange; storageState?: StorageState; signal?: AbortSignal; /** Fixed page date, so a reshoot sees the same "today". */ clockTime?: number; browser?: Browser }

/** One run against one site: a browser, the policy, and what the policy stopped. */
export class SiteSession {
  readonly site: URL;
  readonly clockTime: number;
  readonly blocked: Blocked[] = [];
  readonly notes: string[] = [];
  readonly local: boolean;
  /** Requests that could change something and went through to a marked demo. */
  written = 0;
  /** Messages that went out to it on an open connection. */
  sent = 0;
  /** Paths that pages of this session read from their server after CUT had pressed something. */
  readonly asked = new Set<string>();
  /** Addresses CUT knows nothing about that a marked demo asked its server for after a press. */
  asksOnDemo = 0;
  /** What pages asked for before CUT touched them. Asking for it again starts nothing that a visit would not. */
  private readonly byItself = new Set<string>();
  /** Pages CUT opened by itself to read them. */
  readonly opened: string[] = [];
  /** Set when a page got something past CUT. Whatever is going on then ends with it. */
  breach: SiteError | null = null;
  private readonly mayChange: MayChange | undefined;
  /** Marks what CUT puts into pages of this session. */
  private readonly token = `cut${randomBytes(9).toString('hex')}`;
  private readonly pages = new Set<SitePage>();
  private readonly guest: Guest;
  /** How the last page that crashed ended, in Chromium's word. */
  private ended = '';
  private readonly browser: Browser;
  private readonly ownsBrowser: boolean;
  private readonly storageState?: StorageState;
  private readonly signal?: AbortSignal;
  private readonly cache = new Map<string, { status: number; headers: Record<string, string>; body: Buffer }>();
  private cacheBytes = 0;
  private robots = '';

  private constructor(browser: Browser, o: SessionOptions) {
    this.browser = browser;
    this.ownsBrowser = !o.browser;
    this.site = o.url;
    this.local = isLocalHost(o.url.hostname);
    this.mayChange = o.mayChange;
    this.storageState = o.storageState;
    this.signal = o.signal;
    this.clockTime = o.clockTime ?? new Date().setHours(10, 0, 0, 0);
    const pageOf = (frameId: string) => [...this.pages].find((p) => p.frames.has(frameId)), itself = (frameId: string) => [...this.pages].find((p) => p.frameId === frameId), guardNow = () => guardScript(guardFor(this.site, this.demo, this.token));
    this.guest = {
      token: this.token, get script() { return guardNow(); },
      decide: (r, frameId) => {
        const at = pageOf(frameId), afterPress = at?.pressed ?? [...this.pages].some((p) => p.pressed), typed = at?.typed ?? new Set([...this.pages].flatMap((p) => [...p.typed]));
        return decideRequest({ ...r, afterPress, typed, known: this.known(r.url) }, this.site, this.demo);
      },
      passed: (r) => {
        if (this.demo && wouldChange(r)) this.written++;
        else if (![...this.pages].some((p) => p.pressed)) this.byItself.add(sameAddress(r.url));
        // Nothing tells whether a server did something about this one. On a demo it was allowed to.
        else if (this.demo && !this.known(r.url) && !isFile(new URL(r.url))) this.asksOnDemo++;
      },
      refused: (r, why, frameId) => this.refuse(r.url, realMethod(r), why, pageOf(frameId) ?? [...this.pages].at(-1)),
      isPage: (frameId) => itself(frameId) !== undefined,
      crashed: (frameId, status) => { this.ended = status || this.ended; itself(frameId)?.died(); },
    };
  }
  known(url: string): boolean { return this.byItself.has(sameAddress(url)); }
  /** The user marked this site as a demo CUT may change, so its own writes pass. Asked anew each time, because the permission can be taken back. */
  get demo(): boolean { return isDemo(this.site, this.mayChange); }

  static async open(o: SessionOptions): Promise<SiteSession> {
    throwIfAborted(o.signal);
    const s = new SiteSession(o.browser ?? await launchBrowser(), o);
    try { await (await Gate.of(s.browser)).join(s.guest); } catch (e) { await s.close(); throw e; }
    return s;
  }

  /** A new page in its own empty context. `seed` drives Math.random in the page. */
  async page(view: View, o: { seed?: number } = {}): Promise<SitePage> {
    throwIfAborted(this.signal);
    const sp = await within(this.newPage(view, o), BROWSER_TIMEOUT);
    if (!sp) throw new SiteError('browser', 'The browser stopped answering, so CUT gave up on this page.', 'Close other programs to free memory, then try again.');
    return sp;
  }
  private async newPage(view: View, o: { seed?: number }): Promise<SitePage> {
    const version = this.browser.version();
    const platform = view.mobile ? 'Linux; Android 14; Pixel 8' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
    const context = await this.browser.newContext({
      viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.dpr, isMobile: view.mobile, hasTouch: view.mobile,
      acceptDownloads: false, serviceWorkers: 'block', permissions: [], ignoreHTTPSErrors: this.local, colorScheme: 'light', reducedMotion: 'no-preference',
      // Says plainly what is visiting. CUT never disguises itself to get past a check.
      userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} ${view.mobile ? 'Mobile ' : ''}Safari/537.36 CUT/0.1`,
      ...(this.storageState ? { storageState: this.storageState } : {}),
    });
    // A worker script that carries the guard no longer counts as coming from this computer, and Chromium would then keep it from its own server.
    if (this.local) await context.grantPermissions(['local-network-access'], { origin: this.site.origin }).catch(() => { /* an older Chrome has neither the check nor the permission */ });
    await context.addInitScript({ content: this.guest.script });
    await context.addInitScript(guardPage, o.seed ?? 1);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const sp = new SitePage(this, page, cdp, view, (await cdp.send('Page.getFrameTree')).frameTree.frame.id, this.signal);
    this.pages.add(sp);
    await context.route('**/*', (route) => this.handle(route, sp));
    cdp.on('Page.frameAttached', (e) => { sp.frames.add(e.frameId); });
    await cdp.send('Page.enable');
    await watchSockets(cdp, {
      opened: (url) => { if (!socketMayOpen(guardFor(this.site, this.demo, this.token), url)) this.broken(sp, `opened a live connection to ${hostOf(url)} in a way CUT could not stop`); },
      sent: (url, protocol) => {
        if (!this.demo || originOf(url) !== this.site.origin) this.broken(sp, 'sent a message over a live connection in a way CUT could not stop');
        else if (!isDevSocket(new URL(url), protocol)) this.sent++;
      },
    });
    context.on('page', (p) => { if (p !== page) { this.note('The page tried to open another window; CUT closed it.'); p.close().catch(() => {}); } });
    page.on('download', (d) => { this.note(`The page started a download (${d.suggestedFilename().slice(0, 80)}); CUT did not keep it.`); d.cancel().catch(() => {}); });
    page.on('dialog', (d) => { this.note(`The page showed a message box: "${d.message().slice(0, 160)}". CUT dismissed it.`); d.dismiss().catch(() => {}); });
    // Listening switches off the native file chooser; nothing is ever chosen.
    page.on('filechooser', () => this.note('The page asked for a file; CUT did not give it one.'));
    page.on('console', (m) => {
      const r = m.type() === 'debug' ? readReport(m.text(), this.token) : null;
      if (!r || r.dev) return;
      const d = r.what === 'connect' ? decideRequest({ url: r.url, method: 'GET', resourceType: 'websocket', isMainNavigation: false }, this.site) : null;
      this.refuse(r.url, r.what === 'message' ? 'message' : 'socket', d ? (d.allow ? { kind: 'action', reason: 'the address does something when it is opened' } : d) : { kind: 'write', reason: 'messages on an open connection could change something' }, sp, r.more);
    });
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
    await page.clock.install({ time: this.clockTime });
    return sp;
  }

  async close(): Promise<void> {
    await Promise.all([...this.pages].map((p) => p.close()));
    await (await Gate.of(this.browser).catch(() => null))?.leave(this.guest);
    if (this.ownsBrowser) await within(this.browser.close().catch(() => {}), BROWSER_TIMEOUT / 3);
  }

  /** For pages CUT finds by itself: on this site, and not refused by robots.txt. */
  mayVisit(url: URL): boolean { return sameSite(url, this.site) && (this.local || robotsAllows(this.robots, url.pathname + url.search)); }
  forget(page: SitePage): void { this.pages.delete(page); }
  note(text: string): void { if (!this.notes.includes(text)) this.notes.push(text); }

  /** Query strings can carry tokens, so they are left out of the record. */
  private refuse(url: string, method: string, why: { kind: BlockKind; reason: string }, sp: SitePage | undefined, more?: true): void {
    let where = url;
    try { const u = new URL(url); where = `${u.protocol}//${u.host}${u.pathname}`; } catch { /* keep as is */ }
    this.blocked.push({ url: where.slice(0, 200), method, reason: why.reason, during: sp?.doing ?? '', kind: why.kind, ...(more ? { more } : {}) });
  }
  /** Something has left that should not have. It cannot be called back, but nothing may follow it. */
  private broken(sp: SitePage, how: string): void {
    this.breach ??= new SiteError('unsafe', `${this.site.host} ${how}, so CUT closed the page and stopped.`, 'It got around the protection inside the page. What it sent has reached its server. Look at its scripts before you open it again.');
    sp.stop(this.breach);
    sp.page.close().catch(() => {});
  }

  private async handle(route: Route, sp: SitePage): Promise<void> {
    const req = route.request(), at = frameOf(req), main = req.isNavigationRequest() && at === sp.page.mainFrame();
    // A page has one window here. What another one would open is not even asked for.
    const popup = req.isNavigationRequest() && at?.page() !== sp.page;
    // Loading ahead saves a visitor time. CUT waits for pages anyway, so nothing is lost and nothing needs saying. See gate.ts.
    if (/prefetch|prerender/i.test(req.headers()['sec-purpose'] ?? '')) { await route.abort('blockedbyclient').catch(() => {}); return; }
    const asks = { url: req.url(), method: req.method(), resourceType: req.resourceType(), isMainNavigation: main, postData: req.postData(), headers: req.headers(), afterPress: sp.pressed, typed: sp.typed, known: this.known(req.url()) };
    const verdict = popup ? { allow: false as const, kind: 'other' as const, reason: 'it opens another window' } : decideRequest(asks, this.site, this.demo);
    try {
      if (!verdict.allow) {
        this.refuse(req.url(), realMethod(asks), verdict, sp);
        if (main) sp.heldBack = true;
        // An aborted navigation leaves the visitor where they were; any other error would put an error page in the picture.
        await route.abort(main ? 'aborted' : 'blockedbyclient');
        return;
      }
      const hit = req.method() === 'GET' ? this.cache.get(req.url()) : undefined;
      if (hit) await route.fulfill(hit); else await route.continue();
    } catch { /* the page went away while the request was being decided */ }
  }

  /**
   * Work that begins with a fresh page. When the page's process dies on the way, a second page gets one more try, because memory is
   * often free again a moment later. After that the truth is that this computer cannot show the page right now.
   */
  async withFreshPage<T>(work: () => Promise<T>): Promise<T> {
    for (let again = false; ; again = true) {
      try { return await work(); }
      catch (e) {
        throwIfAborted(this.signal);
        if (!isCrash(e)) throw e;
        if (again) throw new PageCrash(`The browser page crashed twice in a row, ${/oom|killed/i.test(this.ended) ? 'because' : 'most likely because'} this computer ran out of memory for it.`);
        await wait(1500);
      }
    }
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

/** Null for a page that is only being opened: Playwright does not know its frame yet. */
function frameOf(req: Request): Frame | null { try { return req.frame(); } catch { return null; } }

const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return url; } };
/** A socket belongs to the site whose address it shares, "ws" standing for "http". */
const originOf = (url: string): string => { try { return new URL(url.replace(/^ws/, 'http')).origin; } catch { return ''; } };

export interface SettleResult { stable: boolean; tookMs: number }

export class SitePage {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly view: View;
  /** Chromium's name for the page's own frame. */
  readonly frameId: string;
  /** That one, and the frames inside the page. */
  readonly frames: Set<string>;
  /** CUT has pressed or typed something since the page was opened. What the page asks for from then on may be the answer to it. */
  pressed = false;
  /** What CUT typed into search fields, letter by letter, since the page was opened. */
  readonly typed = new Set<string>();
  /** The page wanted to go somewhere and was not let. */
  heldBack = false;
  /** What the page asked its server after a press, with a fingerprint of each answer. */
  private readonly asked = new Map<string, Set<string>>();
  private answers: Promise<unknown>[] = [];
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
  private fail: (e: Error) => void = () => {};
  /** Fails as soon as the page's process is gone, so that nothing waits for an answer that cannot come. */
  private readonly gone = new Promise<never>((_, no) => { this.fail = no; });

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

  constructor(session: SiteSession, page: Page, cdp: CDPSession, view: View, frameId: string, signal?: AbortSignal) {
    this.session = session; this.page = page; this.cdp = cdp; this.view = view; this.frameId = frameId; this.frames = new Set([frameId]); this.signal = signal;
    this.gone.catch(() => {});
    page.on('crash', () => this.died());
    page.on('request', (r) => { if (!['eventsource', 'websocket', 'media', 'ping'].includes(r.resourceType())) this.inFlight.add(r); });
    page.on('requestfinished', (r) => this.inFlight.delete(r));
    page.on('requestfailed', (r) => this.inFlight.delete(r));
    page.on('response', (r) => {
      session.remember(r);
      if (this.pressed) this.answers.push(this.note(r));
      const type = r.request().resourceType();
      if (this.collect && r.status() === 200 && ['document', 'stylesheet', 'script', 'font', 'image'].includes(type)) this.resources.set(r.url(), r.body().catch(() => null));
    });
  }

  /** The site this page belongs to, and whether what happens on it would be saved. */
  get site(): URL { return this.session.site; }
  get demo(): boolean { return this.session.demo; }

  died(): void { this.stop(new PageCrash(`The browser page crashed during "${this.doing}".`)); }
  stop(why: Error): void { this.fail(why); }

  /** Remembers what the site's server answered to something the page read after a press. Files are left out: they lie there ready. */
  private async note(r: Response): Promise<void> {
    const url = new URL(r.url());
    if (r.request().method() !== 'GET' || !sameOwner(url.hostname, this.site.hostname) || isFile(url)) return;
    const key = url.href.replace(/#.*$/, ''), had = this.asked.get(key) ?? new Set<string>();
    this.asked.set(key, had);
    this.session.asked.add(url.pathname);
    const body = await r.body().catch(() => null);
    if (body) had.add(createHash('sha1').update(body).digest('hex'));
  }
  /** What the page read from its server after a press, as paths, and whether the same question ever got another answer. */
  async askedServer(): Promise<{ paths: string[]; differed: string | null }> {
    await Promise.race([Promise.all(this.answers), wait(1500)]);
    const path = (u: string) => new URL(u).pathname;
    return { paths: [...new Set([...this.asked.keys()].map(path))], differed: [...this.asked].filter(([, a]) => a.size > 1).map(([u]) => path(u))[0] ?? null };
  }

  /** A page stuck in a loop would otherwise keep CUT waiting for ever. */
  async answer<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new ShotError('failed', `The page stopped responding during "${this.doing}", so CUT gave up on that step.`)), ANSWER_TIMEOUT); });
    try { return await Promise.race([work, late, this.gone]); } finally { clearTimeout(timer); work.catch(() => {}); }
  }

  async close(): Promise<void> {
    this.session.forget(this);
    await within(this.page.context().close().catch(() => {}), BROWSER_TIMEOUT / 4);
  }

  /** Opens an address, waits for it to be ready, then stops time. */
  async open(url: string = this.session.site.href): Promise<PageModel> {
    throwIfAborted(this.signal);
    this.doing = 'opening the page';
    this.pressed = this.heldBack = false;
    this.typed.clear();
    this.asked.clear(); this.answers = [];
    if (this.paused) { await this.answer(this.page.clock.resume()); this.paused = false; }
    let res: Response | null = null;
    const before = this.session.blocked.length;
    const leaving = () => {
      const b = this.session.blocked.slice(before).find((x) => x.kind === 'leaves');
      return b ? new SiteError('redirected', `${this.session.site.host} sends visitors to another site (${new URL(b.url).host}).`, 'Paste that address instead if it is the site you mean.') : null;
    };
    try {
      const going = this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT });
      let there = false;
      going.then(() => { there = true; }, () => { there = true; });
      res = await Promise.race([going, this.stayed(() => there)]);
      // A page that never fires "load" (a hanging ad, a stream) is still usable.
      await this.page.waitForLoadState('load', { timeout: 12_000 }).catch(() => this.session.note('Some files of the page never finished loading. CUT went on without them.'));
    } catch (e) {
      throwIfAborted(this.signal);
      if (this.session.breach) throw this.session.breach;
      if (isCrash(e)) throw e;
      throw leaving() ?? explainNavigationError(e, url) ?? new SiteError('unreachable', `${new URL(url).host} could not be opened: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
    const landed = new URL(this.page.url());
    if (!sameSite(landed, this.session.site)) throw new SiteError('redirected', `${this.session.site.host} sends visitors to ${landed.host}.`, 'Paste that address instead if it is the site you mean.');
    // The browser reports the headers a moment after the page, and on a busy computer sometimes never.
    const type = (res && (await within(res.headerValue('content-type'), 5000) ?? res.headers()['content-type'])) ?? 'text/html';
    if (res && res.status() < 400 && !/html|xml/i.test(type)) throw new SiteError('not-a-page', `${url} is a file (${type.split(';')[0]}), not a web page.`);
    await this.freeze();
    let model = await this.lib('model');
    const facts = async (m: PageModel) => accessProblem({ status: res?.status() ?? 200, url: m.url, title: m.title, text: (await this.answer(this.page.evaluate(() => document.body?.innerText.slice(0, 3000) ?? ''))), passwordFields: m.passwordFields, textLength: m.textLength, challengeFrame: m.challengeFrame }, this.session.site);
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

  /** A page that wants to leave while it still opens, and may not, is there all the same. Playwright would go on waiting for the page it wanted. */
  private async stayed(there: () => boolean): Promise<null> {
    for (await wait(300); !there(); await wait(300)) if (this.heldBack && /^https?:/.test(this.page.url()) && await this.page.evaluate(() => document.readyState !== 'loading').catch(() => false)) return null;
    return new Promise(() => {});
  }

  /** Fonts and pictures in, intro animations finished, clock stopped at a round, repeatable time. */
  private async freeze(): Promise<void> {
    await Promise.race([this.page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight * 2).map((i) => i.decode().catch(() => {})));
    }).catch(() => {}), wait(6000)]);
    await this.networkIdle(3000);
    const elapsed = Date.now() - this.installedAt;
    await this.answer(this.page.clock.pauseAt(this.session.clockTime + Math.ceil((elapsed + 400) / 10_000) * 10_000));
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
    await this.answer(this.page.clock.resume());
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
    const take = () => this.answer(this.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x, y, width, height, scale: o.rough ? 1 : this.view.dpr }, captureBeyondViewport: o.full !== undefined || o.clip !== undefined }));
    // On a computer that is short of memory Chromium loses the part that draws, and starts it again a moment later.
    const lost = (e: unknown) => { if (!/unable to capture screenshot/i.test(String(e))) throw e; return wait(800); };
    const r = await take().catch((e) => lost(e).then(take)).catch((e) => lost(e).then(() => { throw new ShotError('failed', `The browser could not draw the page during "${this.doing}", most likely because this computer is short of memory.`); }));
    return Buffer.from(r.data, 'base64');
  }
}

/** The result of some work, or null when it takes too long. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([work, new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); })]); } finally { clearTimeout(timer); work.catch(() => {}); }
}
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
