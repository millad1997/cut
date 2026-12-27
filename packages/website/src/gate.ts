/**
 * The last door before the network, one for each browser. The rules are applied once per page, where CUT knows what the page is
 * doing. But a browser has traffic of its own that no page answers for: scripts of workers, the next hop of a redirect, and what a
 * page sends while it is being left. All of that passes here, so the same rules hold for it.
 */
import type { Browser, CDPSession } from 'playwright';
import type { Refusal, RequestDecision, RequestInfo } from './policy.ts';

/** One session's side of the gate. */
export interface Guest {
  decide(r: RequestInfo, frameId: string): RequestDecision;
  /** It is on its way to the network. */
  passed(r: RequestInfo): void;
  refused(r: RequestInfo, why: Refusal, frameId: string): void;
  /** True for the frame that is the page itself, not something embedded in it. */
  isPage(frameId: string): boolean;
  /** The page's process ended. `status` is Chromium's word for how, such as "oom" or "crashed". */
  crashed(frameId: string, status: string): void;
  token: string; script: string;
}

interface Paused {
  requestId: string; frameId: string; resourceType: string; redirectedRequestId?: string;
  request: { url: string; urlFragment?: string; method: string; headers: Record<string, string>; postData?: string; postDataEntries?: { bytes?: string }[] };
  responseStatusCode?: number; responseHeaders?: { name: string; value: string }[]; responseErrorReason?: string;
}
/** Down here Chromium only tells some kinds apart. The rest pass as scripts, because the page's own rules have already seen what they are. */
const KINDS: Record<string, string> = { Document: 'document', Stylesheet: 'stylesheet', Image: 'image', Media: 'media', Font: 'font', XHR: 'fetch', Fetch: 'fetch', EventSource: 'eventsource', Ping: 'ping' };

export class Gate {
  private static readonly all = new WeakMap<Browser, Promise<Gate>>();
  private readonly cdp: CDPSession;
  private readonly guests = new Set<Guest>();
  private constructor(cdp: CDPSession) { this.cdp = cdp; }

  static of(browser: Browser): Promise<Gate> {
    let g = Gate.all.get(browser);
    if (!g) {
      g = browser.newBrowserCDPSession().then(async (cdp) => {
        const gate = new Gate(cdp);
        cdp.on('Fetch.requestPaused', (e) => { gate.pass(e as Paused).catch(() => cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'Aborted' }).catch(() => { /* the page or the browser went away meanwhile */ })); });
        cdp.on('Target.targetCrashed', (e) => { for (const x of gate.guests) x.crashed(e.targetId, e.status); });
        await cdp.send('Target.setDiscoverTargets', { discover: true });
        return gate;
      });
      Gate.all.set(browser, g);
    }
    return g;
  }

  async join(guest: Guest): Promise<void> {
    this.guests.add(guest);
    if (this.guests.size === 1) await this.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }] });
  }
  /** Without guests the browser belongs to whoever opened it, and its traffic is not CUT's business. */
  async leave(guest: Guest): Promise<void> {
    // A browser that is already gone never answers, and nobody may wait for it: this is the way out of every session.
    if (this.guests.delete(guest) && this.guests.size === 0) await Promise.race([this.cdp.send('Fetch.disable').catch(() => {}), new Promise<void>((r) => { setTimeout(r, 2000).unref(); })]);
  }

  private async pass(e: Paused): Promise<void> {
    const { requestId } = e, id = { requestId };
    if (e.responseStatusCode !== undefined || e.responseErrorReason !== undefined) return this.answered(e);
    const h = e.request.headers, headers = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v])), header = (n: string) => headers[n] ?? '';
    // Loading ahead would open things nobody asked for.
    if (/prefetch|prerender/i.test(header('sec-purpose') + header('purpose'))) { await this.cdp.send('Fetch.failRequest', { ...id, errorReason: 'BlockedByClient' }); return; }
    const own = [...this.guests].find((g) => e.request.url.includes(`/${g.token}.js`));
    if (own) { await this.cdp.send('Fetch.fulfillRequest', { ...id, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(own.script).toString('base64') }); return; }

    const bytes = e.request.postDataEntries?.map((x) => x.bytes).filter((x): x is string => Boolean(x)) ?? [];
    const r: RequestInfo = { url: e.request.url, method: e.request.method, resourceType: KINDS[e.resourceType] ?? 'script', isMainNavigation: false, headers, postData: bytes.length ? Buffer.concat(bytes.map((b) => Buffer.from(b, 'base64'))).toString('utf8') : e.request.postData };
    let why: Refusal | null = null, hide = false, refusing: Guest | null = null;
    for (const g of this.guests) {
      r.isMainNavigation = e.resourceType === 'Document' && g.isPage(e.frameId);
      const d = g.decide(r, e.frameId);
      if (d.allow) { why = null; hide = d.hideReferrer === true; g.passed(r); break; }
      why = d; refusing = g;
    }
    if (why) {
      refusing!.refused(r, why, e.frameId);
      await this.cdp.send('Fetch.failRequest', { ...id, errorReason: e.resourceType === 'Document' ? 'Aborted' : 'BlockedByClient' });
      return;
    }
    const isWorker = [...this.guests].some((g) => e.request.urlFragment?.includes(g.token));
    await this.cdp.send('Fetch.continueRequest', {
      ...id, ...(isWorker ? { interceptResponse: true } : {}),
      // Left out, Chromium would fill it in again. Only an empty one stays away.
      ...(hide && header('referer') ? { headers: Object.entries(h).map(([name, value]) => ({ name, value: name.toLowerCase() === 'referer' ? '' : value })) } : {}),
    });
  }

  /** Only two kinds of answers are touched: the script of a worker gets the guard in front, and a page loses its list of pages to load ahead. */
  private async answered(e: Paused): Promise<void> {
    const id = { requestId: e.requestId }, headers = e.responseHeaders ?? [], status = e.responseStatusCode ?? 0;
    const guest = [...this.guests].find((g) => e.request.urlFragment?.includes(g.token));
    if (guest && status === 200) {
      const r = await this.cdp.send('Fetch.getResponseBody', id), body = Buffer.from(r.body, r.base64Encoded ? 'base64' : 'utf8').toString('utf8');
      const first = e.request.urlFragment!.includes(`${guest.token}-module`) ? `import ${JSON.stringify(`${new URL(e.request.url).origin}/${guest.token}.js`)};` : guest.script;
      await this.cdp.send('Fetch.fulfillRequest', { ...id, responseCode: 200, responseHeaders: headers.filter((h) => !/^(content-(length|encoding)|transfer-encoding)$/i.test(h.name)), body: Buffer.from(`${first}\n${body}`).toString('base64') });
      return;
    }
    const kept = headers.filter((h) => h.name.toLowerCase() !== 'speculation-rules');
    await this.cdp.send('Fetch.continueResponse', kept.length === headers.length ? id : { ...id, responseCode: status, responseHeaders: kept });
  }
}
