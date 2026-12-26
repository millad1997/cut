/** The child side of the protocol: answers requests one at a time and exits when CUT goes away. */
import type { Reply, Request } from './protocol.ts';

export function serve(ops: Record<string, (args: any) => unknown>): void {
  if (!process.send) throw new Error('This file is started by CUT and cannot be run on its own.');
  let queue = Promise.resolve();
  process.on('message', (m: Request) => { queue = queue.then(() => answer(m)); });
  // If CUT quits or crashes the channel closes. A normal exit can wait seconds for native threads; there is nothing to save.
  process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));
  async function answer({ id, op, args }: Request): Promise<void> {
    let reply: Reply;
    try {
      if (!ops[op]) throw new Error(`Unknown request “${op}”.`);
      reply = { id, ok: true, value: await ops[op](args) };
    } catch (e) {
      reply = { id, ok: false, message: e instanceof Error ? e.message : String(e), hint: (e as { hint?: string })?.hint };
    }
    await new Promise<void>((ok) => { process.send!(reply, undefined, undefined, () => ok()); });
  }
}
