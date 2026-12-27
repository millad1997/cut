/**
 * The second look at sockets. The guard in the page drops what a site tries to say on one, but it runs where the site's own code runs. So
 * the browser itself is asked, from outside, about every socket that opens and every message that leaves: from the page, its frames, its
 * workers, and the workers of those. Nothing can be called back at that point, which is why the caller closes the page.
 */
import type { CDPSession } from 'playwright';

export interface SocketWatcher { opened(url: string): void; sent(url: string, protocol: string): void }
interface Message { id?: number; method?: string; params?: any }

export async function watchSockets(cdp: CDPSession, on: SocketWatcher): Promise<void> {
  const open = new Map<string, { url: string; protocol: string }>();
  let n = 0;
  /** Workers are reached through the page they belong to, workers of workers through both: each step wraps the message once more. */
  const say = async (path: string[], method: string, params: object = {}): Promise<void> => {
    let m: Message = { id: ++n, method, params };
    for (const sessionId of path.slice(1).reverse()) m = { id: ++n, method: 'Target.sendMessageToTarget', params: { sessionId, message: JSON.stringify(m) } };
    await cdp.send('Target.sendMessageToTarget', { sessionId: path[0], message: JSON.stringify(m) });
  };
  const hear = (path: string[], { method, params }: Message): void => {
    const key = `${path.join('/')} ${params?.requestId}`;
    if (method === 'Network.webSocketCreated') { open.set(key, { url: params.url, protocol: '' }); on.opened(params.url); }
    else if (method === 'Network.webSocketWillSendHandshakeRequest') { const s = open.get(key); if (s) s.protocol = String(Object.entries(params.request.headers).find(([k]) => /^sec-websocket-protocol$/i.test(k))?.[1] ?? ''); }
    // Closing, and the signs of life a socket needs, are no messages.
    else if (method === 'Network.webSocketFrameSent') { if (params.response.opcode < 8) on.sent(open.get(key)?.url ?? '', open.get(key)?.protocol ?? ''); }
    else if (method === 'Network.webSocketClosed') open.delete(key);
    else if (method === 'Target.receivedMessageFromTarget') hear([...path, params.sessionId], JSON.parse(params.message) as Message);
    else if (method === 'Target.attachedToTarget') void meet([...path, params.sessionId]);
  };
  /** It waits before its first line until it is watched. */
  const meet = async (path: string[]): Promise<void> => {
    try {
      await say(path, 'Network.enable', NOTHING_KEPT);
      await say(path, 'Target.setAutoAttach', EVERY_CHILD);
      await say(path, 'Runtime.runIfWaitingForDebugger');
    } catch { /* it is gone again */ }
  };
  for (const method of ['Network.webSocketCreated', 'Network.webSocketWillSendHandshakeRequest', 'Network.webSocketFrameSent', 'Network.webSocketClosed', 'Target.receivedMessageFromTarget', 'Target.attachedToTarget'] as const) cdp.on(method, (params: unknown) => hear([], { method, params }));
  await cdp.send('Network.enable', NOTHING_KEPT);
  await cdp.send('Target.setAutoAttach', EVERY_CHILD);
}
/** Only the events are wanted, not the contents of what a page loads. */
const NOTHING_KEPT = { maxTotalBufferSize: 0, maxResourceBufferSize: 0 };
const EVERY_CHILD = { autoAttach: true, waitForDebuggerOnStart: true, flatten: false };
