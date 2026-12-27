/** Follows people by their faces and works out which of them is talking, from whose face and hands move while a voice is heard. */
import { activity, cellsIn, movers, type Box, type FaceTrack, type VisionScan } from '@cut/media';
import type { Span } from './listen.ts';
import type { Person } from './types.ts';

const mid = (b: Box): [number, number] => [b[0] + b[2] / 2, b[1] + b[3] / 2];
/** Links faces from one picture to the next. Steady low scores are usually round objects, so a track has to earn its place. */
export function followFaces(f: FaceTrack): Person[] {
  const tracks: { path: { t: number; box: Box; score: number; look: number }[] }[] = [], n = f.faces.length;
  for (const [look, { t, faces }] of f.faces.entries()) {
    const free = new Set(tracks);
    for (const face of [...faces].sort((a, b) => b.score - a.score)) {
      const [x, y] = mid(face.box), near = [...free].map((k) => { const last = k.path.at(-1)!, [lx, ly] = mid(last.box), gone = t - last.t; return { k, d: Math.hypot(x - lx, y - ly) + Math.abs(Math.log(face.box[3] / last.box[3])) * 0.12, gone }; }).filter((c) => c.d < 0.2 + Math.min(0.15, c.gone * 0.03) && c.gone < 12).sort((a, b) => a.d - b.d)[0];
      if (near) { near.k.path.push({ t, box: face.box, score: face.score, look }); free.delete(near.k); } else if (face.score > 0.55) { const k = { path: [{ t, box: face.box, score: face.score, look }] }; tracks.push(k); }
    }
  }
  // A long recording is looked at more often where something happens, so there a look counts for the time it stands for.
  const times = f.faces.map((x) => x.t), sparse = times.some((t, i) => i > 0 && t - times[i - 1] > FILL), weight = times.map((t, i) => (sparse ? Math.max(1e-3, ((times[i + 1] ?? t) - (times[i - 1] ?? t)) / 2) : 1)), all = weight.reduce((a, b) => a + b, 0) || 1;
  const share = (k: (typeof tracks)[number]) => k.path.reduce((s, p) => s + weight[p.look], 0) / all, mean = (k: (typeof tracks)[number]) => k.path.reduce((s, p) => s + p.score * weight[p.look], 0) / k.path.reduce((s, p) => s + weight[p.look], 0), best = Math.max(0, ...tracks.map(mean));
  return tracks.filter((k) => k.path.length >= Math.max(2, sparse ? 0 : n * 0.04) && share(k) >= (sparse ? 0.02 : 0) && (mean(k) >= 0.72 || (best < 0.72 && mean(k) >= 0.6)))
    .sort((a, b) => share(b) - share(a)).slice(0, 6).map((k, i) => ({ id: `p${i + 1}`, seen: Math.round(share(k) * 100) / 100, path: filled(k.path) }));
}
/** Two looks in a row that found the same face in nearly the same place: it was there all the time in between. */
const FILL = 2.5;
function filled(path: { t: number; box: Box; look: number }[]): Person['path'] {
  return path.flatMap((p, i) => {
    const q = path[i + 1], own = { t: p.t, box: p.box };
    if (!q || q.look !== p.look + 1 || q.t - p.t <= FILL) return [own];
    const n = Math.ceil((q.t - p.t) / 2);
    return [own, ...Array.from({ length: n - 1 }, (_, k) => ({ t: Math.round((p.t + ((q.t - p.t) * (k + 1)) / n) * 1000) / 1000, box: p.box.map((v, j) => Math.round((v + ((q.box[j] - v) * (k + 1)) / n) * 1000) / 1000) as Box }))];
  });
}
/** The face at a moment: between two sightings it moves evenly, outside them it stays where it was last seen. */
export function faceAt(p: Person, t: number): Box {
  const i = p.path.findIndex((k) => k.t > t);
  if (i <= 0) return (i === 0 ? p.path[0] : p.path[p.path.length - 1]).box;
  const a = p.path[i - 1], b = p.path[i], k = (t - a.t) / (b.t - a.t);
  return a.box.map((v, j) => v + (b.box[j] - v) * k) as Box;
}
/** Seconds between a moment and the nearest sighting. */
export const unseen = (p: Person, t: number): number => Math.min(...p.path.map((k) => Math.abs(k.t - t)));

/** Speaker separation sometimes invents somebody who says two words. Such a voice may not claim a face, or the person it belongs to is never found. */
export function realVoices(turns: Map<string, Span[]>): Map<string, Span[]> {
  const sec = (v: Span[]) => v.reduce((n, [a, z]) => n + z - a, 0), all = [...turns.values()].reduce((n, v) => n + sec(v), 0);
  // In an hour of talk one guest may only have half a minute, so the share that is asked for stops growing.
  const kept = [...turns].filter(([, v]) => sec(v) >= Math.min(3, all * 0.1) && sec(v) >= Math.min(6, all * 0.02));
  return new Map(kept.length ? kept : turns);
}

/** Whose voice belongs to this face at a moment. */
export const voiceOf = (p: Pick<Person, 'speaker' | 'voices'>, t: number): string | undefined => (p.voices ? p.voices.find((v) => t >= v.from && t < v.to)?.speaker : p.speaker);

/** Parts of a recording are matched on their own when each is at least this long, in seconds. */
const PART = 45;
/**
 * Matches voices to people. `heard` are the stretches each speaker talks. Leaves a person without a voice when the picture does not
 * tell. `cuts` are the points at which the shot changes: an episode puts a new guest in the same chair, so there every part is
 * matched for itself.
 */
export function matchVoices(people: Person[], heard: Map<string, Span[]>, scan: VisionScan | null, cuts: { t: number }[] = []): Person[] {
  if (!scan || !people.length || !heard.size) return people;
  const whole = matched(people, heard, scan), at = [0, ...cuts.map((c) => c.t), scan.durationSec], parts = at.slice(1).map((to, i) => ({ from: at[i], to })).filter((p) => p.to > p.from);
  if (parts.length < 2 || parts.some((p) => p.to - p.from < PART)) return whole;
  const own = parts.map(({ from, to }) => {
    const here = new Map([...heard].flatMap(([v, spans]): [string, Span[]][] => { const s = spans.filter(([a, z]) => (a + z) / 2 >= from && (a + z) / 2 < to); return s.length ? [[v, s]] : []; }));
    return matched(people.filter((p) => p.path.some((k) => k.t >= from && k.t < to)).map(({ speaker: _, ...p }) => p), here, scan);
  });
  return whole.map((p) => {
    const voices: NonNullable<Person['voices']> = [];
    for (const [i, { from, to }] of parts.entries()) { const speaker = own[i].find((x) => x.id === p.id)?.speaker, last = voices.at(-1); if (last && last.speaker === speaker) last.to = to; else voices.push({ from, to, ...(speaker && { speaker }) }); }
    // The last part is open at its end, because a last word can lie on it.
    voices[voices.length - 1].to = Infinity;
    if (new Set(voices.map((v) => v.speaker)).size === 1) return voices[0].speaker ? { ...p, speaker: voices[0].speaker } : p;
    const sec = new Map<string, number>(); for (const v of voices) if (v.speaker) sec.set(v.speaker, (sec.get(v.speaker) ?? 0) + (heard.get(v.speaker) ?? []).reduce((n, [a, z]) => n + (a >= v.from && a < v.to ? z - a : 0), 0));
    const { speaker: _, ...rest } = p, most = [...sec].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { ...rest, ...(most && { speaker: most }), voices: voices.map((v) => ({ ...v, to: Math.min(v.to, 1e6) })) };
  });
}
function matched(people: Person[], heard: Map<string, Span[]>, scan: VisionScan): Person[] {
  if (!people.length || !heard.size) return people;
  const turns = realVoices(heard), voices = [...turns.keys()];
  if (voices.length === 1 && people.length === 1) return [{ ...people[0], speaker: voices[0] }];
  // For every voice: how much more does each mouth move while that voice is heard than while the others are?
  const energy = (p: Person, spans: Span[]) => { let e = 0, n = 0; for (const [a, b] of spans.slice(0, 80)) { const [x, y, w, h] = faceAt(p, (a + b) / 2), cells = cellsIn([x, y + h * 0.35, w, h * 1.1], scan), g = activity(scan, a, b); cells.forEach((on, i) => { if (on) e += g[i] * (b - a); }); n += b - a; } return n ? e / n : 0; };
  const table = people.map((p) => voices.map((v) => energy(p, turns.get(v)!))), given = new Map<string, string>();
  const pairs = people.flatMap((p, i) => voices.map((v, j) => { const others = table[i].filter((_, k) => k !== j), rest = others.length ? Math.max(...others) : 0; return { p, v, lift: (table[i][j] + 1) / (rest + 1) }; })).sort((a, b) => b.lift - a.lift);
  for (const { p, v, lift } of pairs) if (lift > 1.15 && !given.has(p.id) && ![...given.values()].includes(v)) given.set(p.id, v);
  // Two people, two voices, one match: the other follows.
  if (people.length === 2 && voices.length === 2 && given.size === 1) { const [id, v] = [...given][0]; given.set(people.find((p) => p.id !== id)!.id, voices.find((x) => x !== v)!); }
  return people.map((p) => ({ ...p, ...(given.has(p.id) && { speaker: given.get(p.id) }) }));
}

/** Without faces: where the picture moves while somebody talks. */
export function talkerBox(scan: VisionScan, a: number, b: number): Box | null { return movers(activity(scan, a, b), scan, 0.1)[0]?.box ?? null; }
