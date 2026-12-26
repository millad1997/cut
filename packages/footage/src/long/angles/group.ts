/** Finds recordings of the same event in a project, puts them on one clock, and works out what each of them shows and how good it sounds. */
import { join } from 'node:path';
import { hashString, newId, type Asset, type Progress, type Project, type Transcript } from '@cut/core';
import { hann, Fft } from '@cut/audio/fft.ts';
import { Wav, type Span } from '../../listen.ts';
import { faceAt, matchVoices } from '../../people.ts';
import type { FootageAnalysis } from '../../types.ts';
import { align, coarse, onsetCurve, type Alignment } from './align.ts';
import type { Angle, AngleGroup } from '../model.ts';

export interface FindOptions { project: Project; projectDir: string; analyses: Record<string, FootageAnalysis>; assetIds?: string[]; signal: AbortSignal; onProgress: Progress }
export interface FoundGroups { groups: AngleGroup[]; notes: string[]; pairs: { a: string; b: string; result: Alignment | null; score: number; z: number }[] }

export async function findGroups(o: FindOptions): Promise<FoundGroups> {
  const { project: p, projectDir, signal } = o, wanted = o.assetIds?.length ? new Set(o.assetIds) : null;
  const list = Object.values(p.assets).filter((a) => a.origin === 'import' && a.audio && a.derived.audio && a.audio.durationSec > 8 && (!wanted || wanted.has(a.id))), notes: string[] = [], pairs: FoundGroups['pairs'] = [];
  const deaf = Object.values(p.assets).filter((a) => a.origin === 'import' && a.kind === 'video' && !a.audio && (!wanted || wanted.has(a.id)));
  if (deaf.length) notes.push(`${deaf.map((a) => `“${a.name}”`).join(', ')} ${deaf.length === 1 ? 'has' : 'have'} no sound, so CUT cannot tell where ${deaf.length === 1 ? 'it belongs' : 'they belong'}.`);
  const curves = new Map<string, Float32Array>();
  for (const [i, a] of list.entries()) { o.onProgress({ stage: 'sync', label: `Listening to ${a.name}`, progress: (0.35 * i) / list.length }); curves.set(a.id, await onsetCurve(join(projectDir, a.derived.audio!), signal)); }
  const side = (a: Asset) => ({ path: join(projectDir, a.derived.audio!), curve: curves.get(a.id)! }), byLength = [...list].sort((a, b) => b.audio!.durationSec - a.audio!.durationSec), taken = new Set<string>(), groups: AngleGroup[] = [];
  let done = 0; const all = (list.length * (list.length - 1)) / 2 || 1;
  for (const a of byLength) {
    if (taken.has(a.id)) continue;
    const with_: { asset: Asset; to: Alignment }[] = [];
    for (const b of byLength) {
      if (b === a || taken.has(b.id) || byLength.indexOf(b) < byLength.indexOf(a)) continue;
      signal.throwIfAborted();
      o.onProgress({ stage: 'sync', label: `Comparing ${a.name} with ${b.name}`, progress: 0.35 + (0.55 * done++) / all });
      const rough = coarse(curves.get(a.id)!, curves.get(b.id)!), r = await align(side(a), side(b), { signal });
      pairs.push({ a: a.id, b: b.id, result: r, score: rough.score, z: rough.z });
      if (r) with_.push({ asset: b, to: r });
    }
    if (!with_.length) continue;
    o.onProgress({ stage: 'sync', label: 'Working out who each angle shows', progress: 0.92 });
    taken.add(a.id); for (const x of with_) taken.add(x.asset.id);
    groups.push(await build(p, projectDir, o.analyses, a, with_, signal));
  }
  if (!groups.length && list.length > 1) notes.push('None of these recordings seem to have heard the same event. Angles need at least 20 seconds of the same sound.');
  const alone = list.filter((a) => !taken.has(a.id));
  if (groups.length && alone.length) notes.push(`${alone.map((a) => `“${a.name}”`).join(', ')} ${alone.length === 1 ? 'was' : 'were'} recorded at another time, or with sound that does not match.`);
  return { groups, notes, pairs };
}

async function build(p: Project, dir: string, analyses: Record<string, FootageAnalysis>, first: Asset, others: { asset: Asset; to: Alignment }[], signal: AbortSignal): Promise<AngleGroup> {
  const raw = [{ asset: first, rate: 1, offset: 0, errorMs: 0, confidence: 1 }, ...others.map((x) => ({ asset: x.asset, rate: x.to.rate, offset: x.to.offset, errorMs: x.to.worstMs, confidence: x.to.confidence }))];
  const sounds = new Map<string, Angle['sound']>();
  for (const x of raw) sounds.set(x.asset.id, await soundOf(join(dir, x.asset.derived.audio!), analyses[x.asset.id], signal));
  // The best sound carries the whole master, unless it misses part of the event.
  const longest = Math.max(...raw.map((x) => x.asset.audio!.durationSec / x.rate)), whole = raw.filter((x) => x.asset.audio!.durationSec / x.rate >= longest * 0.9), best = (whole.length ? whole : raw).sort((a, b) => sounds.get(b.asset.id)!.score - sounds.get(a.asset.id)!.score)[0];
  // From here on the clock of the best sound is the clock of the event.
  const own = raw.map((x) => ({ ...x, rate: x.rate / best.rate, offset: x.offset - (x.rate / best.rate) * best.offset })), t = p.assets[best.asset.id].transcriptId ? p.transcripts[p.assets[best.asset.id].transcriptId!] : null;
  const angles = own.sort((a, b) => a.asset.name.localeCompare(b.asset.name, undefined, { numeric: true })).map((x): Angle => {
    const seen = shown(analyses[x.asset.id], t, x);
    return { assetId: x.asset.id, label: x.asset.name, offset: x.asset.id === best.asset.id ? 0 : x.offset, rate: x.asset.id === best.asset.id ? 1 : x.rate, errorMs: x.errorMs, confidence: x.confidence, shows: seen.shows, wide: false, sound: sounds.get(x.asset.id)! };
  });
  // Everybody together: the angle with the most people, or else the one that shows them smallest.
  const video = angles.filter((a) => p.assets[a.assetId].video), size = (a: Angle) => { const v = Object.values(a.shows); return v.length ? Math.max(...v) : 0; }, most = Math.max(0, ...video.map((a) => Object.keys(a.shows).length));
  if (video.length > 1) { const w = most > 1 ? video.filter((a) => Object.keys(a.shows).length === most) : video.filter((a) => !Object.keys(a.shows).length); for (const a of w.sort((x, y) => size(x) - size(y)).slice(0, 1)) a.wide = true; }
  return { id: `grp_${hashString(own.map((x) => x.asset.file.hash ?? x.asset.id).sort().join()).slice(0, 8)}`, name: best.asset.name, refId: best.asset.id, soundId: best.asset.id, angles: angles.filter((a) => p.assets[a.assetId].video || a.assetId === best.asset.id), overrides: [], options: { minShot: 2, reactions: true } };
}
export const newGroupId = () => newId('grp');

/** Speaker separation sometimes invents somebody who says two words. Such a voice may not claim a face, or the person it belongs to loses their camera. */
export function realVoices(turns: Map<string, Span[]>): Map<string, Span[]> {
  const sec = (v: Span[]) => v.reduce((n, [a, z]) => n + z - a, 0), all = [...turns.values()].reduce((n, v) => n + sec(v), 0), kept = [...turns].filter(([, v]) => sec(v) >= Math.min(3, all * 0.1) && sec(v) >= all * 0.02);
  return new Map(kept.length ? kept : turns);
}

/** Which voices of the event have a face in this angle: a mouth that moves while they are heard, on the event's clock. */
function shown(a: FootageAnalysis | undefined, t: Transcript | null, clock: { rate: number; offset: number }): { shows: Record<string, number> } {
  if (!a?.people.length || !t) return { shows: {} };
  const turns = new Map<string, Span[]>();
  for (const s of t.sentences) { const f = s.t0 * clock.rate + clock.offset, z = s.t1 * clock.rate + clock.offset; if (s.speaker && f > 0 && z < a.durationSec && z - f > 0.6) turns.set(s.speaker, [...(turns.get(s.speaker) ?? []), [f, z]]); }
  const people = matchVoices(a.people.filter((x) => x.seen > 0.25).map(({ speaker: _, ...x }) => x), realVoices(turns), a.vision), shows: Record<string, number> = {};
  for (const x of people) if (x.speaker) shows[x.speaker] = Math.max(shows[x.speaker] ?? 0, Math.round(faceAt(x, a.durationSec / 2)[3] * 100) / 100);
  return { shows };
}

/** How clearly a recording holds the voices: distance to the noise, and how far up the voice reaches. */
async function soundOf(path: string, a: FootageAnalysis | undefined, signal: AbortSignal): Promise<Angle['sound']> {
  const level = a?.sound?.level ?? [], floor = a?.sound?.floor ?? -60, loud = level.filter((v) => v > floor + 10).sort((x, y) => x - y), voice = loud[Math.floor(loud.length * 0.7)] ?? floor, wav = await Wav.open(path), n = 4096, f = new Fft(n), win = hann(n), power = new Float64Array(n / 2), quiet = new Float64Array(n / 2);
  try {
    let c = 0, q = 0;
    for (let k = 1; k <= 24; k++) { signal.throwIfAborted(); const { mono } = await wav.read((wav.seconds * k) / 25, (wav.seconds * k) / 25 + 0.5); for (let at = 0; at + n <= mono.length; at += n / 2) { const re = new Float64Array(n), im = new Float64Array(n); let e = 0; for (let i = 0; i < n; i++) { re[i] = mono[at + i] * win[i]; e += mono[at + i] ** 2; } const db = 10 * Math.log10(e / n + 1e-12); f.run(re, im); const into = db > voice - 8 ? power : db < floor + 6 ? quiet : null; if (into === power) c++; else if (into) q++; if (into) for (let i = 0; i < n / 2; i++) into[i] += re[i] ** 2 + im[i] ** 2; } }
    // Where the voice still stands above the noise.
    let top = 0; for (let i = 8; i < n / 2; i += 8) { let v = 0, r = 0; for (let j = i - 8; j < i; j++) { v += power[j] / Math.max(1, c); r += quiet[j] / Math.max(1, q); } if (v > r * 4 && v > 1e-5) top = (i * 48000) / n; }
    const clip = (a?.sound?.clipped ?? []).reduce((s, [x, y]) => s + y - x, 0), clear = Math.min(45, voice - floor), score = clear / 45 + Math.min(1, top / 10000) * 0.6 - Math.min(0.5, clip / Math.max(1, wav.seconds) * 20);
    return { floorDb: Math.round(floor), voiceDb: Math.round(voice), topHz: Math.round(top / 100) * 100, score: Math.round(score * 100) / 100 };
  } finally { await wav.close(); }
}
