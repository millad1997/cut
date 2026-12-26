/** Campaign stills: single frames composed for a size, not grabbed from a film. Each is a short 3D scene, so it stays editable. */
import { hashJson, makeSequence, makeTrack, Sequence, type Asset, type StudioContext } from '@cut/core';
import { prepare } from './film.ts';
import { lean, reveal, separate, type Shot } from './shots.ts';

export interface Still { label: string; sequenceId: string; /** Frame to draw, for example with `renderStill`. */ frame: number; width: number; height: number }
export interface StillSet { stills: Still[]; sequences: Sequence[]; assets: Asset[]; warnings: string[] }
export const STILL_SIZES = [{ width: 1920, height: 1080 }, { width: 1080, height: 1080 }, { width: 1080, height: 1350 }];

const LENGTH = 90;
export async function thumbnails(ctx: StudioContext, o: { sizes?: { width: number; height: number }[]; look?: string } = {}): Promise<StillSet> {
  const out: StillSet = { stills: [], sequences: [], assets: [], warnings: [] };
  for (const size of o.sizes ?? STILL_SIZES) {
    ctx.signal.throwIfAborted();
    const scope = hashJson([ctx.project.id, ctx.project.seed, 'stills', size, o.look ?? '']).slice(0, 7), { m, stage, lines, warnings } = await prepare(ctx, { size, look: o.look, scope }), last = m.steps.at(-1), second = last ? last.settled + 0.05 : 0, span = { start: 0, length: LENGTH };
    const shots: { label: string; frame: number; shot: Shot | null }[] = [
      { label: 'The page apart', frame: Math.round(LENGTH * 0.44), shot: separate(stage, span, { line: lines.outcome, second, rest: 0.1 }) },
      { label: 'The device', frame: LENGTH - 1, shot: reveal(stage, span, { name: m.product, line: lines.close, second, land: 14, match: false }) },
      ...(last ? [{ label: 'The answer', frame: LENGTH - 1, shot: lean(stage, span, { step: last, before: Math.max(0, last.t - 0.02), at: 20, line: '' }) }] : []),
    ];
    for (const { label, frame, shot } of shots) {
      if (!shot) continue;
      const s = Sequence.parse(makeSequence({ id: stage.id('still'), name: `${m.product}: ${label.toLowerCase()} ${size.width}×${size.height}`, width: size.width, height: size.height, fps: stage.fps, duration: LENGTH, role: 'film', background: stage.look.background, tracks: [makeTrack('visual', 'Scene', [shot.clip], { id: stage.id('trk') })] }));
      out.sequences.push(s); out.stills.push({ label, sequenceId: s.id, frame, ...size });
    }
    out.sequences.push(...stage.sequences.map((s) => Sequence.parse(s))); out.assets.push(...stage.assets.values()); out.warnings.push(...warnings);
  }
  out.assets = [...new Map(out.assets.map((a) => [a.id, a])).values()]; out.warnings = [...new Set(out.warnings)];
  return out;
}
