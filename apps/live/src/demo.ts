/** One live demo in one frame: opened on its own origin, shut in, and spoken to only through checked messages. */
import type { LiveLink } from '@cut/livekit/manifest.ts';
import { FrameTalk, reachState, type Reached, type Wire } from '@cut/livekit/protocol.ts';

/**
 * No popups, downloads, dialogs or navigation of the player. `allow-same-origin` gives the demo its own origin, which is never
 * the player's: the check below refuses to open it otherwise, because the two together would let the demo out.
 */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms';

export class Demo {
  readonly link: LiveLink;
  readonly frame: HTMLIFrameElement;
  readonly talk: FrameTalk;

  constructor(link: LiveLink, host: HTMLElement) {
    if (new URL(link.origin).origin === location.origin) throw new Error('The live demo has the same address as the player, so it was not opened.');
    this.link = link;
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', SANDBOX);
    f.setAttribute('allow', '');
    f.setAttribute('referrerpolicy', 'no-referrer');
    // Where supported: a frame without cookies, storage or sign-ins of any kind.
    f.setAttribute('credentialless', '');
    f.title = `Live demo of ${link.host}`;
    f.width = String(link.window.width); f.height = String(link.window.height);
    this.frame = f;
    const wire: Wire = {
      send: (m) => f.contentWindow?.postMessage(m, link.origin),
      listen: (fn) => {
        const hear = (e: MessageEvent) => { if (e.source === f.contentWindow && e.origin === link.origin) fn(e.data); };
        addEventListener('message', hear);
        return () => removeEventListener('message', hear);
      },
    };
    this.talk = new FrameTalk(wire, { calm: link.mobile });
    f.src = link.origin + link.path;
    host.replaceChildren(f);
  }
  reach(onStep: (done: number, total: number) => void): Promise<Reached> { return reachState(this.talk, this.link, onStep); }
  close(): void { this.talk.close(); this.frame.remove(); }
}
