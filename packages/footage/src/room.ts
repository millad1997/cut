/** Whether this computer can do two heavy things at once. Studying a recording in one go saves time only where neither has to wait for the other. */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { availableParallelism, totalmem } from 'node:os';

/** Two speech processes and a decoder at the same time need about 4 GB; the rest is for the page, the writer and everybody else. */
const NEEDS_GB = 7, NEEDS_CORES = 8;

/** Memory that programs could have without anything being moved to disk, in GB. */
export async function memoryLeft(): Promise<number> {
  if (process.platform === 'linux') { const kb = /MemAvailable:\s+(\d+)/.exec(await readFile('/proc/meminfo', 'utf8').catch(() => ''))?.[1]; const own = process.availableMemory?.() ?? Infinity; if (kb) return Math.min(Number(kb) * 1024, own) / 1e9; }
  if (process.platform === 'darwin') {
    // What macOS calls free is nearly always close to nothing. Pages it can hand over at once count as well.
    const text = await new Promise<string>((ok) => { execFile('/usr/bin/vm_stat', { timeout: 2000 }, (e, out) => ok(e ? '' : out)); }), left = vmStat(text);
    if (left !== null) return left / 1e9;
  }
  return totalmem() / 1e9 / 4;
}
/** Bytes that `vm_stat` reports as free or easy to free, null when it says nothing usable. */
export function vmStat(text: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1]), pages = ['free', 'inactive', 'speculative', 'purgeable'].map((k) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(text)?.[1] ?? 0));
  return page && pages[0] + pages[1] ? page * pages.reduce((a, b) => a + b, 0) : null;
}
/** CUT_PARALLEL=0 keeps everything in a row, 1 runs side by side whatever this finds. */
export async function roomForTwo(): Promise<boolean> {
  const set = process.env.CUT_PARALLEL;
  if (set === '0' || set === '1') return set === '1';
  return availableParallelism() >= NEEDS_CORES && (await memoryLeft()) >= NEEDS_GB;
}
/** Runs both, and lets neither go on alone when the other one fails. */
export async function sideBySide<A, B>(signal: AbortSignal, a: (s: AbortSignal) => Promise<A>, b: (s: AbortSignal) => Promise<B>): Promise<[A, B]> {
  const stop = new AbortController(), s = AbortSignal.any([signal, stop.signal]);
  let first: { why: unknown } | null = null;
  const guard = <T>(p: Promise<T>) => p.catch((e: unknown) => { first ??= { why: e }; stop.abort(); return undefined as T; }), out = await Promise.all([guard(a(s)), guard(b(s))]);
  if (first) throw (first as { why: unknown }).why;
  return out;
}
