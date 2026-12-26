/**
 * What the network layer cannot see, stopped inside the page. A browser hands every HTTP request to CUT before it leaves, but not
 * the messages on an open WebSocket, and nothing at all of WebRTC and WebTransport. So this runs in every window and every worker
 * before the site's own code: a socket may open and receive, and whatever the page sends on it is dropped.
 *
 * `guardTraffic` is sent to the browser as text and must stand alone, like everything in inpage.ts. The rest is for the Node side.
 */
import { registrableDomain, sameOwner } from './policy.ts';

export interface GuardConfig {
  /** Marks what comes from CUT: reports in the console, and addresses of worker scripts. */
  token: string;
  /** Whose sockets may open: this host, names under the same registered domain, and other names of this computer. */
  host: string; domain: string; loopback: boolean;
  /** "ws://localhost:3000" for a demo that may change, so that its messages pass. */
  demo: string | null;
  /** This function as text, for the workers a page starts. */
  source: string;
}

export function guardTraffic(cfg: GuardConfig): void {
  const w = globalThis as any;
  const tell: (t: string) => void = w.console.debug.bind(w.console), later = w.setTimeout.bind(w);
  let told = 0;
  const report = (what: 'connect' | 'message', url: string, protocol = '') => { if (told++ < 60) tell(`${cfg.token} ${what} ${JSON.stringify([url, protocol])}`); };
  const drop = (name: string) => { try { delete w[name]; } catch { /* defined below instead */ } if (name in w) Object.defineProperty(w, name, { value: undefined, configurable: false, writable: false }); };
  // These only make sense both ways, or outlive the page. A page finds them missing, as in an older browser, and does without.
  // A shared worker would also belong to no page, where nobody could watch it.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'WebSocketStream', 'SharedWorker', 'fetchLater']) if (name in w) drop(name);
  if (w.ServiceWorkerContainer) w.ServiceWorkerContainer.prototype.register = () => Promise.reject(new DOMException('Service workers are switched off.', 'SecurityError'));

  // ── sockets: open and listen, never speak ──
  const near = (h: string) => h === cfg.host || h === cfg.domain || h.endsWith(`.${cfg.domain}`) || (cfg.loopback && /^(localhost|.+\.localhost|0\.0\.0\.0|127(\.\d+){3}|\[::1\])$/.test(h));
  const Socket = w.WebSocket;
  if (Socket) {
    const urlOf: (this: unknown) => string = Object.getOwnPropertyDescriptor(Socket.prototype, 'url')!.get!, send = Socket.prototype.send;
    /** Looks like a server that did not answer. */
    const refused = (url: string) => {
      const bus = new EventTarget(), s = Object.create(Socket.prototype), handlers: Record<string, any> = {};
      let state = 0;
      const own: PropertyDescriptorMap = { url: { value: url }, readyState: { get: () => state }, bufferedAmount: { value: 0 }, extensions: { value: '' }, protocol: { value: '' }, binaryType: { value: 'blob', writable: true }, send: { value: () => { if (state === 0) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError'); } }, close: { value: () => {} } };
      for (const m of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const) own[m] = { value: (bus[m] as any).bind(bus) };
      for (const t of ['open', 'message', 'error', 'close']) { own[`on${t}`] = { get: () => handlers[t] ?? null, set: (f) => { handlers[t] = f; } }; bus.addEventListener(t, (e) => { if (typeof handlers[t] === 'function') handlers[t].call(s, e); }); }
      Object.defineProperties(s, own);
      later(() => { state = 3; bus.dispatchEvent(new Event('error')); bus.dispatchEvent(new CloseEvent('close', { code: 1006 })); }, 30);
      return s;
    };
    const Guarded = new Proxy(Socket, {
      construct(target, args, newTarget) {
        let to: URL | null = null;
        try { to = new URL(String(args[0]), w.location.href); } catch { /* the browser words this error best */ }
        if (to && !near(to.hostname)) { report('connect', to.href); return refused(to.href); }
        return Reflect.construct(target, args, newTarget);
      },
    });
    Socket.prototype.constructor = Guarded;
    Socket.prototype.send = function (this: any, data: unknown) {
      const url = urlOf.call(this);
      if (this.readyState === 0 || (cfg.demo !== null && url.startsWith(`${cfg.demo}/`))) return send.call(this, data);
      report('message', url, this.protocol);
    };
    Object.defineProperty(w, 'WebSocket', { value: Guarded, writable: true, configurable: true, enumerable: false });
  }

  // ── workers: guarded the same way before their first line ──
  const Native = w.Worker;
  if (Native) {
    const own = `(${cfg.source})(${JSON.stringify(cfg)});`, blobs = new Map<string, Blob>();
    const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (b: Blob | MediaSource) => { const u = make(b); if (b instanceof Blob) blobs.set(u, b); return u; };
    URL.revokeObjectURL = (u: string) => { blobs.delete(u); revoke(u); };
    // The imports of a module run before its own first line, so there the guard has to be the first import.
    const before = (isModule: boolean, address: () => string) => (isModule ? `import ${JSON.stringify(address())};\n` : `${own}\n`);
    w.Worker = new Proxy(Native, {
      construct(target, [url, options], newTarget) {
        const to = new URL(String(url), w.document?.baseURI ?? w.location.href), isModule = options?.type === 'module';
        if (to.protocol === 'blob:') {
          const script = blobs.get(to.href.split('#')[0]);
          if (!script) throw new DOMException('The script of this worker is not available.', 'SecurityError');
          return Reflect.construct(target, [make(new Blob([before(isModule, () => make(new Blob([own], { type: 'text/javascript' }))), script], { type: 'text/javascript' })), options], newTarget);
        }
        if (to.protocol === 'data:') {
          const [, about = '', body = ''] = /^data:([^,]*),([\s\S]*)$/.exec(to.href) ?? [], plain = decodeURIComponent(body);
          const script = /;base64$/i.test(about) ? new TextDecoder().decode(Uint8Array.from(atob(plain), (c) => c.charCodeAt(0))) : plain, wrap = (s: string) => `data:text/javascript;charset=utf-8,${encodeURIComponent(s)}`;
          return Reflect.construct(target, [wrap(before(isModule, () => wrap(own)) + script), options], newTarget);
        }
        // The gate puts the guard in front of a script that arrives under a marked address. See gate.ts.
        to.hash = `${to.hash.slice(1)}${cfg.token}-${isModule ? 'module' : 'classic'}`;
        return Reflect.construct(target, [to.href, options], newTarget);
      },
    });
    Native.prototype.constructor = w.Worker;
  }

  // Pages a site asks the browser to load ahead of time run before CUT can look at them.
  if (w.document) new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeName === 'SCRIPT' && (n as HTMLScriptElement).type === 'speculationrules') (n as Element).remove(); }).observe(w.document, { childList: true, subtree: true });
}

export function guardFor(site: URL, demo: boolean, token: string): GuardConfig {
  return { token, host: site.hostname, domain: registrableDomain(site.hostname), loopback: sameOwner(site.hostname, 'localhost'), demo: demo ? site.origin.replace(/^http/, 'ws') : null, source: guardTraffic.toString() };
}
/** The guard as a script, for a window or in front of a worker's own code. */
export const guardScript = (cfg: GuardConfig): string => `(${cfg.source})(${JSON.stringify(cfg)});`;

export interface SocketReport { what: 'connect' | 'message'; url: string; /** The dev server talking to its own page about new code. Nobody misses that. */ dev: boolean }
export function readReport(text: string, token: string): SocketReport | null {
  if (!text.startsWith(`${token} `)) return null;
  const m = /^(connect|message) (.*)$/s.exec(text.slice(token.length + 1));
  if (!m) return null;
  try {
    const [address, protocol] = JSON.parse(m[2]) as [string, string], url = new URL(address);
    return { what: m[1] as SocketReport['what'], url: url.origin === 'null' ? `${url.protocol}//${url.host}${url.pathname}` : url.origin + url.pathname, dev: /^vite-|hmr|livereload/i.test(protocol) || /webpack-hmr|__hmr|\/hmr\b|sockjs-node|livereload|browser-sync|ng-cli-ws/i.test(url.pathname) };
  } catch { return null; }
}
