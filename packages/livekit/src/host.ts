/** Keeps the demo addresses of a running CUT: one per site, opened when a player needs it and closed with CUT. */
import { linkOf, type LiveRecord } from './build.ts';
import type { LiveSession } from './manifest.ts';
import { demoUrl, DemoProxy, isOwnSite, probeDemo } from './proxy.ts';

type Checkpoint = LiveRecord['checkpoints'][number];
/** The page was opened when the live version was made, but could not be brought to this moment. Trying again would only cost the viewer time. */
const provenNot = (c: Checkpoint): boolean => c.whyNotLive !== null && c.match.checkedAt !== null;

export class DemoHost {
  readonly #open = new Map<string, Promise<DemoProxy>>();
  readonly #ownPorts: () => readonly number[];
  constructor(ownPorts: () => readonly number[]) { this.#ownPorts = ownPorts; }

  async #proxyFor(d: Checkpoint['data'], player: string): Promise<DemoProxy | null> {
    let u: URL;
    try { u = demoUrl(d.url, this.#ownPorts()); } catch { return null; }
    if (!isOwnSite(u, d.mine)) return null;
    const key = `${u.origin}|${d.allowFraming}`;
    let p = this.#open.get(key);
    if (!p) { p = DemoProxy.open({ url: u.href, parents: [player], allowFraming: d.allowFraming, ownPorts: this.#ownPorts() }); this.#open.set(key, p); p.catch(() => this.#open.delete(key)); }
    const proxy = await p;
    proxy.admit(player);
    return proxy;
  }

  /** Addresses the player page may frame. Everything else is refused by the browser itself. */
  async origins(r: LiveRecord, player: string): Promise<string[]> {
    const all = await Promise.all(r.checkpoints.map((c) => (provenNot(c) ? null : this.#proxyFor(c.data, player))));
    return [...new Set(all.flatMap((p) => (p ? [p.origin] : [])))];
  }

  /** How to reach each demo right now, or why not. Asked again for every viewing, because a demo may have been stopped since. */
  async session(r: LiveRecord, player: string): Promise<LiveSession> {
    const checkpoints: LiveSession['checkpoints'] = {};
    await Promise.all(r.checkpoints.map(async (c) => {
      const d = c.data;
      if (provenNot(c)) { checkpoints[c.id] = { whyNot: c.whyNotLive! }; return; }
      const probe = await probeDemo({ url: d.url, mine: d.mine, allowFraming: d.allowFraming }, player, { ownPorts: this.#ownPorts() });
      const proxy = probe.ok ? await this.#proxyFor(d, player) : null, u = new URL(d.url);
      checkpoints[c.id] = proxy ? { link: linkOf(d, proxy.origin, proxy.startPath(u.pathname + u.search), proxy.changes) } : { whyNot: probe.why ?? 'The live demo could not be started.' };
    }));
    return { checkpoints };
  }
  async close(): Promise<void> { const all = [...this.#open.values()]; this.#open.clear(); await Promise.all(all.map((p) => p.then((x) => x.close(), () => {}))); }
}
