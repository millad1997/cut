/**
 * What the network layer cannot see, stopped inside the page. A browser hands every HTTP request to CUT before it leaves, but not
 * the messages on an open WebSocket, and nothing at all of WebRTC and WebTransport. So this runs in every window and every worker
 * before the site's own code: a socket may open and receive, and whatever the page sends on it is dropped.
 *
 * A page can replace nearly everything the language offers, and then this code would ask the page for its opinion. So whatever it needs is
 * taken aside before the page's first line. Behind it, frames.ts watches what really leaves on a socket.
 *
 * `guardTraffic` is sent to the browser as text and must stand alone, like everything in inpage.ts. The rest is for the Node side.
 */
import { isThisComputer } from '@cut/core';
import { actsOf, surePattern } from './acts.ts';
import { registrableDomain } from './policy.ts';

export interface GuardConfig {
  /** Marks what comes from CUT: reports in the console, and addresses of worker scripts. */
  token: string;
  /** Whose sockets may open: this host, names under the same registered domain, and other names of this computer. */
  host: string; domain: string; loopback: boolean;
  /** "ws://localhost:3000" for a demo that may change, so that its messages pass. */
  demo: string | null;
  /** Finds the words in an address that say something happens when it is opened. See acts.ts. */
  acts: string;
  /** This function as text, for the workers a page starts. */
  source: string;
}

export function guardTraffic(cfg: GuardConfig): void {
  const w = globalThis as any;
  // `free(f)(x, a)` is `f.call(x, a)`, without asking the page what "call" means.
  const free = Function.prototype.bind.bind(Function.prototype.call) as unknown as (f: unknown) => (self: unknown, ...args: any[]) => any;
  const getter = (proto: object, name: string) => free(Object.getOwnPropertyDescriptor(proto, name)!.get), define = Object.defineProperty, construct = Reflect.construct, create = Object.create, toText = JSON.stringify;
  const NativeURL = URL, NativeBlob = Blob, encode = encodeURIComponent, decode = decodeURIComponent, base64 = atob, Bytes = Uint8Array, Fault = DOMException, Pattern = RegExp, Bus = EventTarget, Happens = Event, Closes = w.CloseEvent;
  const exec = free(Pattern.prototype.exec), slice = free(String.prototype.slice), indexOf = free(String.prototype.indexOf), codeAt = free(String.prototype.charCodeAt), utf8 = free(TextDecoder.prototype.decode), decoder = new TextDecoder(), each = Symbol.iterator;
  /** A list that hands out its own entries. The way arrays do it belongs to the page. */
  const listed = <T>(items: T[]) => ({ [each]: () => { let i = 0; return { next: () => (i < items.length ? { value: items[i++], done: false } : { value: undefined, done: true }) }; } }) as unknown as T[];
  const host = getter(NativeURL.prototype, 'hostname'), href = getter(NativeURL.prototype, 'href'), scheme = getter(NativeURL.prototype, 'protocol'), hash = getter(NativeURL.prototype, 'hash');
  const place = w.location, base = w.document ? getter(Node.prototype, 'baseURI') : null, here = (): string => (base ? base(w.document) : place.href);
  const tell: (t: string) => void = w.console.debug.bind(w.console), later = w.setTimeout.bind(w), MOST = 200;
  let told = 0;
  const report = (what: 'connect' | 'message', url: string, protocol = '') => { if (++told <= MOST) tell(`${cfg.token} ${told === MOST ? 'many' : what} [${toText(url)},${toText(protocol)}]`); };
  const drop = (name: string) => { try { delete w[name]; } catch { /* defined below instead */ } if (name in w) define(w, name, { value: undefined, configurable: false, writable: false }); };
  // These only make sense both ways, or outlive the page. A page finds them missing, as in an older browser, and does without.
  // A shared worker would also belong to no page, where nobody could watch it.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'WebSocketStream', 'SharedWorker', 'fetchLater']) if (name in w) drop(name);
  if (w.ServiceWorkerContainer) w.ServiceWorkerContainer.prototype.register = () => Promise.reject(new Fault('Service workers are switched off.', 'SecurityError'));

  // ── sockets: open and listen, never speak ──
  const LOOPBACK = new Pattern('^(localhost|.+\\.localhost|0\\.0\\.0\\.0|127(\\.\\d+){3}|\\[::1?\\])\\.?$'), ACTS = new Pattern(cfg.acts, 'u');
  const under = (h: string, domain: string) => h === domain || slice(h, -(domain.length + 1)) === `.${domain}`;
  const near = (h: string) => h === cfg.host || under(h, cfg.domain) || (cfg.loopback && exec(LOOPBACK, h) !== null);
  /** Some servers act on the address alone. */
  const acts = (address: string, protocols: string) => { let t = address; try { t = decode(address); } catch { /* read as it is */ } const from = indexOf(t, '/', indexOf(t, '//') + 2); return exec(ACTS, `${from < 0 ? '' : slice(t, from)} ${protocols}`) !== null; };
  const Socket = w.WebSocket;
  if (Socket) {
    const urlOf = getter(Socket.prototype, 'url'), stateOf = getter(Socket.prototype, 'readyState'), protocolOf = getter(Socket.prototype, 'protocol'), send = free(Socket.prototype.send);
    /** Looks like a server that did not answer. */
    const refused = (url: string) => {
      const bus = new Bus(), s = create(Socket.prototype), handlers: Record<string, any> = {};
      let state = 0;
      const own: PropertyDescriptorMap = { url: { value: url }, readyState: { get: () => state }, bufferedAmount: { value: 0 }, extensions: { value: '' }, protocol: { value: '' }, binaryType: { value: 'blob', writable: true }, send: { value: () => { if (state === 0) throw new Fault('Still in CONNECTING state.', 'InvalidStateError'); } }, close: { value: () => {} } };
      for (const m of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const) own[m] = { value: (bus[m] as any).bind(bus) };
      for (const t of ['open', 'message', 'error', 'close']) { own[`on${t}`] = { get: () => handlers[t] ?? null, set: (f) => { handlers[t] = f; } }; bus.addEventListener(t, (e) => { if (typeof handlers[t] === 'function') handlers[t].call(s, e); }); }
      Object.defineProperties(s, own);
      later(() => { state = 3; bus.dispatchEvent(new Happens('error')); bus.dispatchEvent(new Closes('close', { code: 1006 })); }, 30);
      return s;
    };
    const Guarded = new Proxy(Socket, {
      construct(target, args, newTarget) {
        // Each argument is turned into text once. Asked twice, an object could answer differently the second time.
        const asked = `${args[0]}`, list: string[] = [];
        if (typeof args[1] === 'object' && args[1] !== null) for (let i = 0; i < (args[1].length >>> 0) && i < 50; i++) list[i] = `${args[1][i]}`; else if (args[1] !== undefined) list[0] = `${args[1]}`;
        let to = '', name = '', protocols = '';
        for (let i = 0; i < list.length; i++) protocols += ` ${list[i]}`;
        try { const u = new NativeURL(asked, here()); to = href(u); name = host(u); } catch { /* the browser words this error best */ }
        if (to && (!near(name) || acts(to, protocols))) { report('connect', to, protocols); return refused(to); }
        return construct(target, [to || asked, listed(list)], newTarget);
      },
    });
    Socket.prototype.constructor = Guarded;
    Socket.prototype.send = function (this: unknown, data: unknown) {
      const url: string = urlOf(this);
      if (stateOf(this) === 0 || (cfg.demo !== null && slice(url, 0, cfg.demo.length + 1) === `${cfg.demo}/`)) return send(this, data);
      report('message', url, protocolOf(this));
    };
    define(w, 'WebSocket', { value: Guarded, writable: true, configurable: true, enumerable: false });
  }

  // ── workers: guarded the same way before their first line ──
  const Native = w.Worker;
  if (Native) {
    const own = `(${cfg.source})(${toText(cfg)});`, blobs = new Map<string, Blob>(), keep = free(Map.prototype.set), find = free(Map.prototype.get), lose = free(Map.prototype.delete), isBlob = getter(NativeBlob.prototype, 'size');
    const make = NativeURL.createObjectURL.bind(NativeURL), revoke = NativeURL.revokeObjectURL.bind(NativeURL);
    NativeURL.createObjectURL = (b: Blob | MediaSource) => { const u = make(b); try { isBlob(b); keep(blobs, u, b); } catch { /* a stream, which no worker can start from */ } return u; };
    NativeURL.revokeObjectURL = (u: string) => { lose(blobs, `${u}`); revoke(u); };
    const script = (...parts: BlobPart[]): string => make(new NativeBlob(listed(parts), { type: 'text/javascript' }));
    // The imports of a module run before its own first line, so there the guard has to be the first import.
    const before = (isModule: boolean, address: () => string) => (isModule ? `import ${toText(address())};\n` : `${own}\n`);
    w.Worker = new Proxy(Native, {
      construct(target, args, newTarget) {
        const url = args[0], given = args[1], isModule = `${given?.type}` === 'module', options: WorkerOptions = { type: isModule ? 'module' : 'classic', name: given?.name === undefined ? '' : `${given.name}`, credentials: given?.credentials === undefined ? 'same-origin' : `${given.credentials}` as RequestCredentials };
        const u = new NativeURL(`${url}`, here()), to: string = href(u), kind = scheme(u), mark: string = hash(u), bare = slice(to, 0, to.length - mark.length);
        if (kind === 'blob:') {
          const code = find(blobs, bare);
          if (!code) throw new Fault('The script of this worker is not available.', 'SecurityError');
          return construct(target, [script(before(isModule, () => script(own)), code), options], newTarget);
        }
        if (kind === 'data:') {
          const comma: number = indexOf(bare, ','), about = slice(bare, 0, comma), body: string = decode(slice(bare, comma + 1)), wrap = (s: string) => `data:text/javascript;charset=utf-8,${encode(s)}`;
          let plain = body;
          if (exec(new Pattern(';\\s*base64\\s*$', 'i'), about)) { const raw = base64(body), bytes = new Bytes(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = codeAt(raw, i); plain = utf8(decoder, bytes); }
          return construct(target, [wrap(before(isModule, () => wrap(own)) + plain), options], newTarget);
        }
        // The gate puts the guard in front of a script that arrives under a marked address. See gate.ts.
        return construct(target, [`${bare}#${slice(mark, 1)}${cfg.token}-${isModule ? 'module' : 'classic'}`, options], newTarget);
      },
    });
    Native.prototype.constructor = w.Worker;
  }

  // Pages a site asks the browser to load ahead of time run before CUT can look at them.
  if (w.document) new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeName === 'SCRIPT' && (n as HTMLScriptElement).type === 'speculationrules') (n as Element).remove(); }).observe(w.document, { childList: true, subtree: true });
}

export function guardFor(site: URL, demo: boolean, token: string): GuardConfig {
  return { token, host: site.hostname, domain: registrableDomain(site.hostname), loopback: isThisComputer(site.hostname), demo: demo ? site.origin.replace(/^http/, 'ws') : null, acts: surePattern(actsOf(site, 'wide')), source: guardTraffic.toString() };
}
/** The guard as a script, for a window or in front of a worker's own code. */
export const guardScript = (cfg: GuardConfig): string => `(${cfg.source})(${JSON.stringify(cfg)});`;

/** What the guard decides about a socket, decided again outside the page. It has to be the same, or CUT would call its own answer a way around it. */
export function socketMayOpen(cfg: GuardConfig, address: string): boolean {
  const u = new URL(address), h = u.hostname.toLowerCase();
  let said = u.pathname + u.search; try { said = decodeURIComponent(said); } catch { /* read as it is */ }
  return (h === cfg.host || h === cfg.domain || h.endsWith(`.${cfg.domain}`) || (cfg.loopback && isThisComputer(h))) && !new RegExp(cfg.acts, 'u').test(said);
}

export interface SocketReport { what: 'connect' | 'message'; url: string; /** The dev server talking to its own page about new code. Nobody misses that. */ dev: boolean; /** There were more, which the page's guard no longer counted. */ more?: true }
export function readReport(text: string, token: string): SocketReport | null {
  if (!text.startsWith(`${token} `)) return null;
  const m = /^(connect|message|many) (.*)$/s.exec(text.slice(token.length + 1));
  if (!m) return null;
  try {
    const [address, protocol] = JSON.parse(m[2]) as [string, string], url = new URL(address);
    return { what: m[1] === 'connect' ? 'connect' : 'message', url: url.origin === 'null' ? `${url.protocol}//${url.host}${url.pathname}` : url.origin + url.pathname, dev: isDevSocket(url, protocol), ...(m[1] === 'many' ? { more: true as const } : {}) };
  } catch { return null; }
}
/** Sockets on which a dev server tells its own page about new code. */
export const isDevSocket = (url: URL, protocol: string): boolean => /^\s*vite-|hmr|livereload/i.test(protocol) || /webpack-hmr|__hmr|\/hmr\b|sockjs-node|livereload|browser-sync|ng-cli-ws/i.test(url.pathname);
