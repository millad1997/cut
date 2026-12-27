/** Where people are in the picture and how large. Boxes only: no face is recognised, compared or kept. */
import { activity, findFaces, movers, scanVision, type Box, type FaceTrack } from '@cut/media';
import type { Window } from './scan.ts';
import { certaintyFor, least, round, share, spread } from './stats.ts';
import type { Framing, Group } from './types.ts';

/** Turns faces found over time into numbers. The largest face of each look counts as the subject. */
export function framingFromFaces(track: FaceTrack, windows: Window[]): { data: Framing | null; looks: number } {
  const looks = track.faces.filter((f) => windows.some((w) => f.t >= w.from && f.t < w.to)), found = looks.map((f) => f.faces.filter((x) => x.score >= 0.55).sort((a, b) => b.box[3] - a.box[3])).filter((f) => f.length);
  if (!found.length) return { data: null, looks: looks.length };
  const main = found.map((f) => f[0].box), size = spread(main.map((b) => b[3]), 3);
  return {
    looks: looks.length,
    // The detector's box runs from the eyebrows to the chin; the top of the head is about a third of that higher.
    data: { basis: 'faces', seen: share(found.length, looks.length), size, x: spread(main.map((b) => b[0] + b[2] / 2), 3), y: spread(main.map((b) => b[1] + b[3] / 2), 3), headroom: spread(main.map((b) => Math.max(0, b[1] - b[3] * 0.35)), 3), people: round(found.reduce((n, f) => n + f.length, 0) / found.length, 2) },
  };
}
export async function measureFraming(file: string, o: { seconds: number; windows: Window[]; shots: { from: number; to: number }[]; /** Heights between which captions change, which is movement too. */ words?: [number, number] | null; signal?: AbortSignal; onProgress?(done: number): void }): Promise<Group<Framing>> {
  const find = () => findFaces(file, o.seconds, { signal: o.signal, onProgress: (d) => o.onProgress?.(d * 0.8) }), first = await find();
  // On a very busy computer it sometimes does not start. A look is learned once and used often, so this is worth another go.
  const notes: string[] = [], track = first.skipped ? await find() : first, faces = framingFromFaces(track, o.windows);
  if (track.skipped) notes.push('Faces could not be looked for on this computer.');
  if (faces.data && faces.data.seen.value >= 0.12 && faces.data.seen.n * faces.data.seen.value >= 3) {
    if (faces.data.seen.value < 0.5) notes.push(`A face was found in ${Math.round(faces.data.seen.value * 100)}% of the pictures looked at. The other shots are not described here.`);
    if (faces.data.people > 1.3) notes.push('Often there is more than one person. The largest face counts.');
    return { certainty: least(certaintyFor(Math.round(faces.data.seen.value * faces.data.seen.n), 12, 5), faces.data.seen.value >= 0.3 ? 'good' : 'fair'), data: faces.data, notes };
  }
  // Without faces, whatever moves on its own is the best guess at a subject.
  const seen: Box[] = [];
  let asked = 0;
  if (o.seconds <= 600) {
    const scan = await scanVision(file, { signal: o.signal, onProgress: (d) => o.onProgress?.(0.8 + d * 0.2) });
    for (const s of o.shots.slice(0, 80)) { asked++; const m = movers(activity(scan, s.from + 0.1, s.to - 0.1), scan, 0.2).find((q) => !o.words || q.at[1] < o.words[0] || q.at[1] > o.words[1]); if (m && m.share > 0.45 && m.energy > 3 && m.box[2] * m.box[3] < 0.5) seen.push(m.box); }
  }
  o.onProgress?.(1);
  if (!track.skipped) notes.push('CUT found no faces.');
  if (seen.length < 2) return { certainty: 'none', data: null, notes: [...notes, 'Nothing else stood out as one subject, so its size and place are unknown.'] };
  notes.push('The size and place are those of whatever moves, which is a rough guess at the subject.');
  return { certainty: 'low', notes, data: { basis: 'movement', seen: share(seen.length, asked), size: spread(seen.map((b) => b[3]), 3), x: spread(seen.map((b) => b[0] + b[2] / 2), 3), y: spread(seen.map((b) => b[1] + b[3] / 2), 3), headroom: null, people: 0 } };
}
