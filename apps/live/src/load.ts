import { LiveSession, readManifest, type LiveManifest } from '@cut/livekit/manifest.ts';

const get = async (path: string): Promise<unknown> => {
  const r = await fetch(path, { cache: 'no-store' }).catch(() => null);
  if (!r) throw new Error('The film could not be reached. Check that the server it is on is still running.');
  if (!r.ok) throw new Error(r.status === 404 ? 'There is no film at this address.' : `The server answered with an error (${r.status}).`);
  try { return await r.json(); } catch { throw new Error('The CUT Live file is damaged.'); }
};
export const loadManifest = async (): Promise<LiveManifest> => readManifest(await get('./manifest.json'));

/** A folder on somebody's web server stands alone; under CUT, the demos are opened by CUT. */
const inFolder = (): boolean => document.querySelector('meta[name=cut-live]')?.getAttribute('content') === 'folder';
export async function loadSession(m: LiveManifest): Promise<LiveSession> {
  const own = (): LiveSession => ({ checkpoints: Object.fromEntries(m.checkpoints.map((c) => [c.id, c.link ? { link: c.link } : { whyNot: c.whyNotLive ?? 'No live demo was set up for this copy.' }])) });
  if (inFolder()) return own();
  try { return LiveSession.parse(await get('./session.json')); } catch { return { checkpoints: Object.fromEntries(m.checkpoints.map((c) => [c.id, { whyNot: 'CUT is not running, so the live demo cannot be opened.' }])) }; }
}
