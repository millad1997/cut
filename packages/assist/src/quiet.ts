import type { Transcript } from '@cut/core';

/**
 * Finds true silence: nobody is speaking and the level is near this recording's own noise floor.
 * A hum, a click or a clean note between two sentences is louder than the floor, so it is never called a pause.
 */
export function quietSpans(wave: { perSecond: number; min: number[]; max: number[] }, transcript?: Transcript, minSec = 0.3): [number, number][] {
  const n = wave.min.length, rate = wave.perSecond, level = Float32Array.from({ length: n }, (_, i) => Math.max(Math.abs(wave.min[i]), Math.abs(wave.max[i])));
  if (!n) return [];
  const sorted = Float32Array.from(level).sort(), floor = sorted[Math.floor(n * 0.1)], loud = sorted[Math.floor(n * 0.95)];
  const limit = Math.min(Math.max(floor * 2.5, 0.004), Math.max(loud * 0.12, 0.004));
  const spoken = new Uint8Array(n);
  for (const w of transcript?.words ?? []) spoken.fill(1, Math.max(0, Math.floor(w.t0 * rate)), Math.min(n, Math.ceil(w.t1 * rate)));
  const out: [number, number][] = [], allow = Math.round(rate * 0.04); // one stray tick does not end a silence
  let from = -1, noisy = 0;
  for (let i = 0; i <= n; i++) {
    const quiet = i < n && !spoken[i] && level[i] <= limit;
    if (quiet) { if (from < 0) from = i; noisy = 0; continue; }
    if (from < 0) continue;
    if (i < n && !spoken[i] && ++noisy <= allow) continue;
    const to = i - noisy;
    if ((to - from) / rate >= minSec) out.push([from / rate, to / rate]);
    from = -1; noisy = 0;
  }
  return out;
}
