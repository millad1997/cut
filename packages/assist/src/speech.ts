/** What is heard on a timeline, and where nothing is: pauses that can go, and pauses that are doing a job. */
import { clipEnd, sourceTimeAt, unmapTime, type AudioClip, type Clip, type Project, type Sequence } from '@cut/core';

export interface Said { from: number; to: number; text: string; /** Clip it is heard in. */ clipId: string }
export interface Pause { from: number; to: number; /** What is said next, or empty. */ before: string; /** Why it should stay, when it does something. */ job?: string }
type Span = [number, number];

const heard = (c: Clip): c is AudioClip => c.kind === 'audio' && c.bus !== 'music' && c.enabled;
const frameOf = (seq: Sequence, c: AudioClip, sec: number): number | null => { const f = c.timeMap ? unmapTime(c.timeMap, sec) : ((sec - c.sourceIn) / c.speed) * (seq.fps.num / seq.fps.den); return f === null ? null : c.start + f; };

/** Every sentence, or the part of it that is kept, in the order it is heard. */
export function spoken(p: Project, seq: Sequence): Said[] {
  const out: Said[] = [];
  for (const t of seq.tracks) if (!t.muted) for (const c of t.clips) {
    if (!heard(c)) continue;
    const tr = Object.values(p.transcripts).find((x) => x.assetId === c.assetId), a = sourceTimeAt(c, 0, seq.fps), b = sourceTimeAt(c, c.duration, seq.fps);
    if (tr) for (const s of tr.sentences) {
      const words = tr.words.slice(s.w0, s.w1).filter((w) => (w.t0 + w.t1) / 2 > a && (w.t0 + w.t1) / 2 < b);
      if (!words.length) continue;
      const from = frameOf(seq, c, words[0].t0), to = frameOf(seq, c, words.at(-1)!.t1);
      if (from !== null && to !== null) out.push({ from: Math.max(c.start, Math.round(from)), to: Math.min(clipEnd(c), Math.round(to)), text: words.map((w) => w.text).join(' '), clipId: c.id });
    }
    // Narration that never went through a recogniser is named after the line it speaks.
    else if (p.assets[c.assetId]?.origin === 'narration' && c.name) out.push({ from: c.start, to: clipEnd(c), text: c.name, clipId: c.id });
  }
  return out.sort((x, y) => x.from - y.from);
}

const without = (spans: Span[], [a, b]: Span): Span[] => spans.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y] as Span] : [[x, Math.min(y, a)] as Span, [Math.max(x, b), y] as Span].filter(([p, q]) => q > p)));

/**
 * Stretches where nobody speaks and nothing else is heard on any track. `unknown` is true when some recording could not be
 * judged; `narrated` when the only voice is one CUT made, whose gaps were placed on purpose.
 */
export async function pausesOf(p: Project, seq: Sequence, quietSpans: (assetId: string) => Promise<Span[] | null>, min: number): Promise<{ found: Pause[]; unknown: boolean; narrated: boolean }> {
  const clips = seq.tracks.filter((t) => !t.muted).flatMap((t) => t.clips.filter(heard)), fps = seq.fps.num / seq.fps.den, loud: Span[] = [], open: { span: Span; c: AudioClip }[] = [], said = spoken(p, seq);
  let unknown = false, voices = 0, made = 0;
  for (const c of clips) {
    if (p.assets[c.assetId]?.origin === 'narration') { made++; loud.push([c.start, clipEnd(c)]); continue; }
    voices++;
    const quiet = await quietSpans(c.assetId);
    if (!quiet || c.timeMap) { unknown ||= !quiet; loud.push([c.start, clipEnd(c)]); continue; }
    const a = c.sourceIn, b = sourceTimeAt(c, c.duration, seq.fps), at = (s: number) => c.start + Math.round(((s - a) / c.speed) * fps);
    let rest: Span[] = [[c.start, clipEnd(c)]];
    for (const [q0, q1] of quiet) { const x = Math.max(a, q0), y = Math.min(b, q1); if (y <= x) continue; const span: Span = [at(x), at(y)]; rest = without(rest, span); open.push({ span, c }); }
    loud.push(...rest);
  }
  for (const t of seq.tracks) if (!t.muted) for (const c of t.clips) if (c.kind === 'synth' && c.bus === 'sfx' && c.enabled) loud.push([c.start, clipEnd(c)]);
  const found: Pause[] = [];
  for (const { span, c } of open) for (const [from, to] of loud.reduce<Span[]>((s, l) => without(s, l), [span])) {
    if ((to - from) / fps < min || found.some((x) => x.from < to && x.to > from)) continue;
    const next = said.find((s) => s.from >= to - 4 && s.from - to < 2.5 * fps);
    found.push({ from, to, before: next?.text ?? '', job: jobOf(p, seq, c, from, to) });
  }
  return { found: found.sort((x, y) => x.from - y.from), unknown, narrated: made > 0 && !voices };
}

/** A silence with something to see or to feel in it is not dead. */
function jobOf(p: Project, seq: Sequence, c: AudioClip, from: number, to: number): string | undefined {
  if (to >= seq.duration - 3) return 'the ending';
  const a = sourceTimeAt(c, from - c.start, seq.fps), b = sourceTimeAt(c, to - c.start, seq.fps);
  for (const e of Object.values(p.evidence)) {
    if (e.source.assetId !== c.assetId || e.source.t0 === undefined || e.source.t1 === undefined || !['action', 'reaction', 'comparison', 'sound'].includes(e.kind)) continue;
    if (Math.min(b, e.source.t1) - Math.max(a, e.source.t0) > (b - a) * 0.4) return e.kind === 'action' ? 'something done by hand' : e.kind === 'reaction' ? 'a reaction' : 'a sound worth hearing';
  }
  return undefined;
}

/**
 * The pauses that set up the punchline. That can mean the moment the promise is kept or the last thing said, and only the
 * person asking knows which, so both are kept when they differ.
 */
export function punchPauses(found: Pause[], said: Said[], payoff: number | null, fps: number, which: 'last' | 'payoff' = 'last'): { pause: Pause; what: string }[] {
  const before = (at: number, near: number) => found.findLast((x) => x.to <= at + 0.5 * fps && x.to > at - near * fps), out: { pause: Pause; what: string }[] = [];
  const add = (pause: Pause | undefined, what: string) => { if (pause && !out.some((x) => x.pause === pause)) out.push({ pause, what }); };
  if (payoff !== null) { const line = said.find((s) => payoff >= s.from - 4 && payoff < s.to); add(before(Math.max(line?.from ?? 0, payoff), 1e6), 'the payoff'); }
  const last = said.at(-1);
  if (last && (which === 'last' || payoff === null)) add(before(last.from, 1.2), 'the last line');
  if (!out.length && which === 'last') add(found.filter((x) => x.before).at(-1), 'the last line');
  return out;
}
