import { isLocalHost, isThisComputer } from '@cut/core';

/** Reads what people actually type into the website field: no scheme, localhost, stray quotes, a pasted sentence. */
export type AddressCheck = { ok: true; url: string; local: boolean } | { ok: false; problem: string };

export function checkAddress(input: string): AddressCheck {
  let s = input.trim().replace(/^["'<(]+|["'>)]+$/g, '').trim();
  if (!s) return { ok: false, problem: 'Paste an address first, for example example.com or localhost:3000.' };
  if (/^(\/|~|file:|[a-z]:\\)/i.test(s) && !s.startsWith('//')) return { ok: false, problem: 'That is a file on this computer. For a page you are building, use its address, for example localhost:3000.' };
  if (/\s/.test(s)) {
    const found = s.match(/https?:\/\/\S+/i)?.[0].replace(/[.,;!?)]+$/, '');
    if (!found) return { ok: false, problem: 'An address has no spaces. Try something like example.com.' };
    s = found;
  }
  if (s.startsWith('//')) s = s.slice(2);
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1].toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') return { ok: false, problem: `CUT can open http and https pages, not ${scheme}.` };
  const host = (scheme ? s.slice(scheme.length + 3) : s).split(/[/?#]/)[0];
  if (host.includes('@')) return { ok: false, problem: 'Leave the user name and password out of the address. CUT does not sign in with them.' };
  const bare = host.replace(/:\d+$/, '');
  const local = isLocalHost(bare), missing = `“${bare}” is missing its ending, for example ${bare}.com.`;
  // A name without a dot can be a computer in the same network. On its own it is far more often an address somebody has not finished.
  if (!scheme && !/[.:]/.test(host.replace(/\.$/, '')) && !isThisComputer(bare)) return { ok: false, problem: missing };
  let url: URL;
  try { url = new URL(scheme ? s : `${local ? 'http' : 'https'}://${s}`); } catch { return { ok: false, problem: 'CUT cannot read that address. Check it for typing mistakes.' }; }
  if (!local && !/\.[a-z0-9-]{2,}$/i.test(url.hostname) && !/^\d+(\.\d+){3}$/.test(url.hostname)) return { ok: false, problem: missing };
  return { ok: true, url: url.href, local };
}
