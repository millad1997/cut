/** Reads what people actually type into the website field: no scheme, localhost, stray quotes, a pasted sentence. */
export type AddressCheck = { ok: true; url: string; local: boolean } | { ok: false; problem: string };

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|[\w-]+\.(local|localhost|test|internal))$/i;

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
  const local = LOCAL.test(bare);
  let url: URL;
  try { url = new URL(scheme ? s : `${local ? 'http' : 'https'}://${s}`); } catch { return { ok: false, problem: 'CUT cannot read that address. Check it for typing mistakes.' }; }
  if (!local && !/\.[a-z0-9-]{2,}$/i.test(url.hostname) && !/^\d+(\.\d+){3}$/.test(url.hostname)) return { ok: false, problem: `“${bare}” is missing its ending, for example ${bare}.com.` };
  return { ok: true, url: url.href, local };
}
