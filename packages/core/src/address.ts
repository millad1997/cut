/**
 * Whether an address belongs to this computer or the private network around it. The one place that decides it: the studio offers
 * the demo mark by it, the server stores the mark by it, and the website studio decides by it what a page may reach.
 */

/** A host name as the network reads it: lower case, without brackets and without the dot that may end a name. "LOCALHOST." is "localhost". */
export function plainHost(hostname: string): string {
  let h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  // Numbers can be written in many ways: "127.1", "0x7f.1" and "2130706433" are all 127.0.0.1. URL knows them all.
  try { h = new URL(`http://${h.includes(':') ? `[${h}]` : h}/`).hostname.replace(/^\[|\]$/g, ''); } catch { /* compared as it is */ }
  return h.replace(/\.+$/, '');
}

/** Endings that only exist inside a private network or on one computer. */
const PRIVATE_NAMES = /(^|\.)(localhost|localdomain|local|test|internal|intranet|lan|home|home\.arpa|corp|private|fritz\.box)$/;
/** Public names whose only job is to lead back to the visitor's own computer. */
const BACK_HOME = /(^|\.)(localtest\.me|lvh\.me|vcap\.me|lacolhost\.com|local\.gd|localho\.st)$/;
/** A name that spells out the number it leads to, as "10.0.0.1.nip.io" does. Services for that exist under many names. */
const SPELT_OUT = /(?:^|\.)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\./;
/** The best known of them also take "app-192-168-1-4.sslip.io" and "7f000001.nip.io". */
const IN_THE_NAME = /(^|\.)(nip\.io|sslip\.io|xip\.io|traefik\.me)$/;

/** Numbers that never belong to a server on the public internet. */
function privateNumber(a: number, b: number, c: number): boolean {
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
}
const privatePair = (hi: number, lo: number): boolean => privateNumber(hi >> 8, hi & 255, lo >> 8);

/** The eight groups of an IPv6 address in the form URL writes it, or null. */
function groupsOf(h: string): number[] | null {
  if (!/^[0-9a-f:]+$/.test(h) || !h.includes(':')) return null;
  const [head, tail] = h.split('::'), read = (s: string | undefined) => (s ? s.split(':').map((x) => parseInt(x, 16)) : []);
  const a = read(head), b = read(tail);
  if (tail === undefined) return a.length === 8 ? a : null;
  return a.length + b.length > 7 ? null : [...a, ...Array<number>(8 - a.length - b.length).fill(0), ...b];
}

/** True for this computer and for the private network around it. A name without a dot is only known inside one. */
export function isLocalHost(hostname: string): boolean {
  const h = plainHost(hostname);
  if (!h) return false;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(h);
  if (v4) return privateNumber(Number(v4[1]), Number(v4[2]), Number(v4[3]));
  const v6 = groupsOf(h);
  if (v6) {
    const [a, b, c, d, e, f, g, i] = v6, start = a === 0 && b === 0 && c === 0 && d === 0;
    // "::" and "::1", then addresses that carry an older one inside: mapped, compatible, translated and 6to4.
    if (start && e === 0 && f === 0) return g === 0 && i <= 1 ? true : privatePair(g, i);
    if (start && ((e === 0 && f === 0xffff) || (e === 0xffff && f === 0))) return privatePair(g, i);
    if (a === 0x64 && b === 0xff9b) return privatePair(g, i);
    if (a === 0x2002) return privatePair(b, c);
    return (a & 0xfe00) === 0xfc00 || (a & 0xff80) === 0xfe80 || a >= 0xff00;
  }
  if (!h.includes('.') || PRIVATE_NAMES.test(h) || BACK_HOME.test(h)) return true;
  const spelt = SPELT_OUT.exec(h);
  if (spelt) return privateNumber(Number(spelt[1]), Number(spelt[2]), Number(spelt[3]));
  if (!IN_THE_NAME.test(h)) return false;
  const n = /(?:^|[.-])(\d{1,3})[.-](\d{1,3})[.-](\d{1,3})[.-]\d{1,3}(?=[.-])/.exec(h), hex = /(?:^|[.-])([0-9a-f]{8})\./.exec(h);
  if (n) return privateNumber(Number(n[1]), Number(n[2]), Number(n[3]));
  return hex ? privatePair(parseInt(hex[1].slice(0, 4), 16), parseInt(hex[1].slice(4), 16)) : /--1[.-]/.test(h);
}

/** This computer itself, under any of its names. */
export function isThisComputer(hostname: string): boolean {
  const h = plainHost(hostname), v6 = groupsOf(h);
  if (v6) return v6.slice(0, 5).every((x) => x === 0) && (v6[5] === 0xffff ? v6[6] >> 8 === 127 : v6[5] === 0 && v6[6] === 0 && v6[7] <= 1);
  return /^(localhost|.+\.localhost|0\.0\.0\.0|127(\.\d+){3})$/.test(h);
}
