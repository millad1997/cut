import { stableStringify, type TextStyle, type Track } from '@cut/core';

const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const same = (a: unknown, b: unknown): boolean => stableStringify(a ?? null) === stableStringify(b ?? null);

/**
 * Changes how every subtitle on a track looks. One with a style of its own, such as the second speaker's, follows wherever it
 * was the same as the rest, and keeps what sets it apart. A locked subtitle that carries its own style stays as it is.
 */
export function styleTrack(t: Track, base: TextStyle, put: (s: TextStyle) => void): void {
  const was = copy(t.captionStyle ?? base), now = copy(was);
  put(now);
  t.captionStyle = now;
  const changed = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => !same(was[k as keyof TextStyle], now[k as keyof TextStyle])) as (keyof TextStyle)[];
  for (const c of t.clips) {
    if (c.kind !== 'caption' || !c.style || c.locked) continue;
    const own = c.style as Record<string, unknown>;
    for (const k of changed) {
      if (!(k in own)) continue;
      if (same(own[k], was[k])) { if (now[k] === undefined) delete own[k]; else own[k] = copy(now[k]); } else if (k === 'size') own.size = Math.round((Number(own.size) * now.size) / was.size);
    }
  }
}
