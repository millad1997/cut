export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** 7.4 → 0:07, 3723 → 1:02:03 */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec + 1e-6)), p = (v: number) => String(v).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}
/** 7.44 → 0:07.4, for positions where a whole second is too coarse. */
export const clockTenths = (sec: number): string => { const t = Math.round(Math.max(0, sec) * 10); return `${clock(Math.floor(t / 10))}.${t % 10}`; };

export function bytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let v = n, i = -1;
  do { v /= 1000; i++; } while (v >= 999.5 && i < units.length - 1);
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function ago(iso: string, now = Date.now()): string {
  const s = (now - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${plural(Math.floor(s / 3600), 'hour')} ago`;
  if (s < 7 * 86_400) return s < 2 * 86_400 ? 'yesterday' : `${Math.floor(s / 86_400)} days ago`;
  return day(iso);
}
export const day = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
export const dayTime = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
export const fileManager = isMac ? 'Finder' : 'the file manager';
export const mod = isMac ? '⌘' : 'Ctrl+';
/** Long names often differ only at their end, like numbered takes, so the end has to stay readable. */
export function splitName(name: string): [string, string] {
  if (name.length <= 24) return [name, ''];
  const near = name.slice(-14).search(/[\s_-]/), at = near >= 0 && near < 10 ? name.length - 14 + near : name.length - 8;
  return [name.slice(0, at), name.slice(at)];
}
export const baseName = (path: string): string => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
export const hostOf = (address: string): string => { try { const u = new URL(address); return u.host.replace(/^www\./, ''); } catch { return address; } };

const LANGS = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;
export const languageName = (code: string): string => { try { return LANGS?.of(code) ?? code; } catch { return code; } };
