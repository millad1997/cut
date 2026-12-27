import type { Rational, TimeMap } from './schema.ts';

export const fpsNumber = (r: Rational): number => r.num / r.den;
export const FPS_30: Rational = { num: 30, den: 1 };
export const FPS_60: Rational = { num: 60, den: 1 };
export const FPS_24: Rational = { num: 24000, den: 1001 };

export const framesToSec = (f: number, fps: Rational): number => (f * fps.den) / fps.num;
/** Nearest frame. */
export const secToFrames = (s: number, fps: Rational): number => Math.round((s * fps.num) / fps.den);

export function timecode(frame: number, fps: Rational): string {
  const n = Math.round(fpsNumber(fps));
  const f = Math.max(0, Math.floor(frame));
  const p = (v: number) => String(v).padStart(2, '0');
  const s = Math.floor(f / n);
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % n)}`;
}

/** Source seconds for a clip-relative frame. Extrapolates with the slope of the nearest segment. */
export function mapTime(map: TimeMap, f: number): number {
  const n = map.length;
  let i = 0;
  while (i < n - 2 && f >= map[i + 1].f) i++;
  const a = map[i], b = map[i + 1];
  const span = b.f - a.f;
  if (span <= 0) return b.s;
  return a.s + ((f - a.f) / span) * (b.s - a.s);
}

/** Clip-relative frame at which source second `s` is first shown, or null if it never is (including moments a jump skips over). */
export function unmapTime(map: TimeMap, s: number): number | null {
  for (let i = 0; i < map.length - 1; i++) {
    const a = map[i], b = map[i + 1];
    if (b.f <= a.f) continue;
    const lo = Math.min(a.s, b.s), hi = Math.max(a.s, b.s);
    if (s < lo - 1e-6 || s > hi + 1e-6) continue;
    if (hi - lo < 1e-9) return a.f;
    return a.f + ((s - a.s) / (b.s - a.s)) * (b.f - a.f);
  }
  return null;
}

type Timed = { sourceIn: number; speed: number; timeMap?: TimeMap };
export function sourceTimeAt(clip: Timed, clipFrame: number, fps: Rational): number {
  return clip.timeMap ? mapTime(clip.timeMap, clipFrame) : clip.sourceIn + framesToSec(clipFrame, fps) * clip.speed;
}
