/**
 * Interchangeable openings. Each is its own short sequence of exactly the same length, nested at the start of one shared body,
 * so swapping them changes nothing after the handoff frame. Music runs on the main sequence, underneath the swap.
 */
import type { Openings, Sequence } from '@cut/core';
import { BuildError, type CutBuilder } from './builder.ts';

export interface OpeningSpec {
  label: string;
  /** What this opening should do differently, phrased so numbers can disprove it. */
  hypothesis: string;
  /** Lays out `seconds` of pictures, words and sounds on its own builder. No music: that belongs to the main sequence. */
  build(b: CutBuilder, seconds: number): void;
}
export interface AssembledOpenings { main: Sequence; variants: Sequence[]; /** Main first, then every opening. */ sequences: Sequence[]; openings: Openings; warnings: string[] }

/** Longest gap at the end of an opening that is closed by holding its last picture. */
const MAX_HOLD_SEC = 0.5;

/** `main` must already hold the body, laid out after `main.openingUntil(handoff)`. */
export function assembleOpenings(o: { main: CutBuilder; openings: OpeningSpec[]; active?: number }): AssembledOpenings {
  const { main } = o, slot = main.opening;
  if (!slot) throw new BuildError('Call openingUntil(seconds) on the main builder before laying out the body.');
  if (!o.openings.length) throw new BuildError('A cut needs at least one opening.');
  const handoff = slot.duration, seconds = main.sec(handoff), warnings: string[] = [];
  const variants = o.openings.map((spec, i) => {
    if (!spec.hypothesis.trim()) throw new BuildError(`The opening “${spec.label}” needs a hypothesis to test.`);
    const b = main.fork(`Opening: ${spec.label}`, `o${i + 1}`, 'opening');
    spec.build(b, seconds);
    if (b.hasMusic()) throw new BuildError(`The opening “${spec.label}” contains music. Put the bed on the main sequence so it plays through the handoff.`);
    const late = b.speechPast(seconds)[0];
    if (late) throw new BuildError(`In the opening “${spec.label}”, “${late.name}” is still being said at the handoff (${seconds.toFixed(2)} s). Shorten the line or move the handoff.`);
    const short = seconds - b.now;
    if (short > MAX_HOLD_SEC) throw new BuildError(`The opening “${spec.label}” ends at ${b.now.toFixed(2)} s, but the handoff is at ${seconds.toFixed(2)} s.`);
    if (short > 0) b.holdLast(b.frame(short));
    b.endAt(seconds);
    const built = b.build();
    if (built.sequence.duration !== handoff) throw new BuildError(`The opening “${spec.label}” is ${built.sequence.duration} frames long; the handoff is at frame ${handoff}.`);
    warnings.push(...built.warnings.map((w) => `Opening “${spec.label}”: ${w}`));
    return { spec, sequence: built.sequence };
  });
  const entries = variants.map((v, i) => ({ id: `${main.scope}v${i + 1}`, label: v.spec.label, hypothesis: v.spec.hypothesis, sequenceId: v.sequence.id }));
  const active = entries[Math.min(o.active ?? 0, entries.length - 1)];
  slot.sequenceId = active.sequenceId;
  const built = main.build();
  const openings: Openings = { handoff, clipId: slot.id, active: active.id, variants: entries };
  built.sequence.openings = openings;
  const seqs = variants.map((v) => v.sequence);
  return { main: built.sequence, variants: seqs, sequences: [built.sequence, ...seqs], openings, warnings: [...built.warnings, ...warnings] };
}
