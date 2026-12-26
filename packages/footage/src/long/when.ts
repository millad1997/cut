/** When each recording was really made. The camera's own date counts first, then a date in the file name, then numbered names; the date of the file on disk is only a last resort, because copying changes it. */
import type { Asset } from '@cut/core';
import { ffprobe, resolveFile } from '@cut/media';
import { byName } from '../material.ts';

export interface Recorded { ms: number; basis: 'camera' | 'name' | 'file' }
const plausible = (ms: number) => ms > Date.UTC(1995, 0, 1) && ms < Date.now() + 86_400_000;
/** 2026-03-02, 20260302_101500, 2026.03.02 10.15.00 */
export function dateInName(name: string): number | null {
  const m = /(?:^|\D)((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:\D{0,3}([01]\d|2[0-3])[-_.:h]?([0-5]\d)(?:[-_.:m]?([0-5]\d))?)?(?!\d)/.exec(name);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 12), Number(m[5] ?? 0), Number(m[6] ?? 0));
  return plausible(ms) ? ms : null;
}
export async function recordedAt(a: Asset, projectDir: string): Promise<Recorded> {
  // A file that is offline or damaged has no date to read; that is said through `basis`, never guessed.
  const read = await ffprobe(['-print_format', 'json', '-show_entries', 'format_tags:stream_tags', resolveFile(a.file, projectDir)]).then((r) => r.stdout, () => '');
  if (read) {
    const out = JSON.parse(read) as { format?: { tags?: Record<string, string> }; streams?: { tags?: Record<string, string> }[] };
    for (const tags of [out.format?.tags, ...(out.streams ?? []).map((s) => s.tags)]) for (const [k, v] of Object.entries(tags ?? {})) if (/^(?:com\.apple\.quicktime\.creationdate|creation_time|date_utc|datetimeoriginal)$/i.test(k)) { const ms = Date.parse(v); if (plausible(ms)) return { ms, basis: 'camera' }; }
  }
  const named = dateInName(a.name);
  return named !== null ? { ms: named, basis: 'name' } : { ms: a.file.mtimeMs ?? 0, basis: 'file' };
}
/** The order things happened in, and in words what that order rests on. */
export function chronological<T extends { asset: Asset }>(list: T[], when: Record<string, Recorded>): { list: T[]; because: string } {
  const dated = list.every((x) => when[x.asset.id]?.basis !== 'file'), out = [...list].sort((a, b) => { const x = when[a.asset.id], y = when[b.asset.id]; if (dated || (x?.basis !== 'file' && y?.basis !== 'file')) return x.ms - y.ms; const n = byName(b.asset.name, a.asset.name); return n ?? (x?.ms ?? 0) - (y?.ms ?? 0); });
  return { list: out, because: list.length < 2 ? '' : dated ? 'In the order of the recording dates in the files.' : out.every((x, i) => !i || (byName(out[i - 1].asset.name, x.asset.name) ?? -1) > 0) ? 'In the order of the numbers in the file names, because the files hold no recording dates.' : 'In the order of the dates of the files on disk, because they hold no recording dates. Check that this is right.' };
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
export const sameDay = (a: number, b: number): boolean => new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
