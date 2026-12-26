import type { Project } from '@cut/core';

const ADDRESS = /https?:\/\/[^\s"<>“”‘’]+/gi;
const parse = (s: string): URL | null => { try { return new URL(s); } catch { return null; } };

/**
 * An export is made to be passed on, and the rest of an address can be a key to a private page (`?token=…`). Wherever the
 * project mentions a filmed site, this copy names the page and leaves the rest out. The project itself keeps the full
 * address, because filming again needs it.
 */
export function withoutKeys(p: Project): Project {
  const origins = new Set<string>();
  const note = (...list: string[]) => { for (const s of list) { const u = parse(s); if (u) origins.add(u.origin); } };
  for (const s of p.sites) note(s.url, ...s.pages.map((x) => x.url));
  for (const c of Object.values(p.captures)) note(c.url, c.finalUrl, ...c.fingerprint.resources.map((r) => r.url));
  if (!origins.size) return p;

  const page = (address: string): string => { const u = parse(address); return u && origins.has(u.origin) && (u.search || u.hash) ? u.origin + u.pathname : address; };
  const clean = (v: unknown): unknown => typeof v === 'string' ? (v.includes('://') ? v.replace(ADDRESS, page) : v)
    : Array.isArray(v) ? v.map(clean)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
  return clean(p) as Project;
}
