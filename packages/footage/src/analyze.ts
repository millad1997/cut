/** Studies each recording once. Results are kept beside the working copies and only the parts that are missing or out of date are made again. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Asset, Evidence, Progress, Project, Transcript } from '@cut/core';
import { activity, bestStills, energyIn, ffmpeg, findFaces, lookAt, motionSpans, movers, readText, resolveFile, sameSetup, watchPicture, type Box } from '@cut/media';
import { detectSounds, detectSpeech, transcribe } from '@cut/speech';
import { measureSound, type Span } from './listen.ts';
import { followFaces, matchVoices } from './people.ts';
import { Pieces } from './pieces.ts';
import { hearAgain } from './rehear.ts';
import { roomForTwo, sideBySide } from './room.ts';
import { between, faceTimes, sameView, textTimes, usualRate } from './sampling.ts';
import { findStories } from './stories.ts';
import { byName } from './material.ts';
import { loadAnalyses, loadAnalysis, save } from './shelf.ts';
import type { Action, Closeup, FootageAnalysis, Part } from './types.ts';

/** Raise one of these when the method behind that part changes. */
const METHOD: Record<Part, number> = { heard: 1, words: 1, sound: 2, vision: 1, faces: 3, text: 1, closeup: 2 };

export interface AnalyzeOptions { assets: Asset[]; project: Project; projectDir: string; signal: AbortSignal; onProgress: Progress }
export async function analyzeFootage(o: AnalyzeOptions): Promise<{ transcripts: Transcript[]; evidence: Evidence[]; analyses: Record<string, FootageAnalysis> }> {
  const { project, projectDir, signal } = o, assets = o.assets.filter((a) => a.kind !== 'image'), transcripts: Transcript[] = [], analyses: Record<string, FootageAnalysis> = {};
  for (const [i, a] of assets.entries()) {
    signal.throwIfAborted();
    const say = (label: string, part: number) => o.onProgress({ stage: 'understand', label: `${a.name}: ${label}`, progress: (i + part) / assets.length });
    const r = await analyzeOne(a, project, projectDir, signal, say);
    analyses[a.id] = r.analysis;
    if (r.transcript) transcripts.push(r.transcript);
  }
  // Recordings studied earlier still count when looking for a nearer view of the same thing.
  const all = { ...(await loadAnalyses(project, projectDir)), ...analyses }, known = { ...project.assets, ...Object.fromEntries(assets.map((a) => [a.id, a])) };
  for (const a of assets) {
    const x = analyses[a.id], others = Object.values(all).filter((y) => y.assetId !== a.id && known[y.assetId]), key = [METHOD.closeup, a.file.hash, ...others.map((y) => known[y.assetId].file.hash).sort()].join(':');
    if (x.done.closeup === key) continue;
    x.closeup = await findCloseup(a, x, others.map((y) => ({ asset: known[y.assetId], analysis: y })), projectDir, signal);
    x.done.closeup = key;
    await save(projectDir, x);
  }
  const merged = { ...project.transcripts, ...Object.fromEntries(transcripts.map((t) => [t.id, t])) };
  const linked = Object.fromEntries(Object.entries(known).map(([id, a]) => [id, { ...a, transcriptId: transcripts.find((t) => t.assetId === id)?.id ?? a.transcriptId }]));
  const { evidence } = findStories({ assets: linked, transcripts: merged, analyses: all, brief: project.brief });
  const fresh = new Set(assets.map((a) => a.id));
  return { transcripts, evidence: evidence.filter((e) => !e.source.assetId || fresh.has(e.source.assetId) || e.context.some((c) => c.assetId && fresh.has(c.assetId))), analyses };
}

/** Roughly how long the stages of an hour take next to each other, for a progress bar that moves evenly. */
const WEIGHT = { speech: 4, words: 40, speakers: 30, sound: 16, again: 12, watch: 12, faces: 10, text: 3 };
type Stage = keyof typeof WEIGHT;
/** How the note about words that did not get a second listen begins. When it is gone, somebody asked to listen again. */
const TIME_UP = 'There was no time to listen again to';

/**
 * Listening and watching do not need each other until faces are matched to voices. Each stage writes down what it found as soon as
 * it is done, and the long ones do so piece by piece, so a study that was interrupted anywhere goes on from there.
 */
async function analyzeOne(a: Asset, project: Project, dir: string, signal: AbortSignal, tell: (label: string, part: number) => void): Promise<{ analysis: FootageAnalysis; transcript: Transcript | null }> {
  const old = await loadAnalysis(dir, a.id), hash = a.file.hash ?? `${a.file.size}:${a.file.mtimeMs}`, durationSec = a.video?.durationSec ?? a.audio?.durationSec ?? 0;
  const x: FootageAnalysis = old ?? { version: 1, assetId: a.id, durationSec, done: {}, sound: null, vision: null, scenes: [], motion: [], actions: [], people: [], faces: { faces: [] }, text: [], stills: [], unusable: [], skipped: [] };
  const stale = (p: Part) => x.done[p] !== `${METHOD[p]}:${hash}`, finish = async (p: Part) => { x.done[p] = `${METHOD[p]}:${hash}`; await save(dir, x); };
  const note = (s: string) => { if (!x.skipped.includes(s)) x.skipped.push(s); };
  const pieces = Pieces.open(dir, a.id, `${hash}:${JSON.stringify(METHOD)}`), written = join(dir, 'derived', a.id, 'transcript.json');
  let transcript = a.transcriptId ? project.transcripts[a.transcriptId] ?? null : null;

  const hears = !!a.audio && !!a.derived.audio, sees = a.kind === 'video';
  const share = new Map<Stage, number>(([...(hears ? ['speech', 'words', 'speakers', 'sound', 'again'] : []), ...(sees ? ['watch', 'faces', 'text'] : [])] as Stage[]).map((s) => [s, 0])), all = [...share.keys()].reduce((n, s) => n + WEIGHT[s], 0) || 1;
  let far = 0;
  const say = (stage: Stage, label: string, done: number | null = 0) => { share.set(stage, Math.max(share.get(stage) ?? 0, done ?? 0)); far = Math.max(far, [...share].reduce((n, [s, d]) => n + WEIGHT[s] * Math.min(1, d), 0) / all); tell(label, far * 0.98); };
  const over = (...stages: Stage[]) => { for (const s of stages) share.set(s, 1); };

  const listening = async (signal: AbortSignal, beside: boolean) => {
    const wav = join(dir, a.derived.audio!);
    let speech: Span[] | null = null;
    /** Where people talk. Needed by two stages and looked for once. */
    const spoken = async () => (speech ??= await soft(() => detectSpeech(wav, { signal, pieces, onProgress: (p) => { if (share.get('speech')! < 1) say('speech', 'finding speech', p); } }), (e) => note(`Speech was placed from the transcript only: ${message(e)}`), signal));
    if (!transcript) {
      try {
        // Written down before a pause or a restart: the project does not know about it yet, but it is all there.
        const cached = stale('heard') && stale('sound') ? null : await readFile(written, 'utf8').then((s) => JSON.parse(s) as Transcript, () => null);
        if (!cached) say('speech', 'listening to what is said');
        const t = cached ?? { ...(await transcribe(wav, { assetId: a.id, signal, pieces, beside, speech: (await spoken()) ?? undefined, onProgress: (p) => say(p.stage === 'speakers' ? 'speakers' : p.stage === 'words' ? 'words' : 'speech', (p.label ?? 'listening').toLowerCase(), p.progress) })), id: `tr_${a.id.replace(/^ast_/, '')}` };
        if (t.words.length) transcript = colour(t);
        if (!cached) { await writeFile(written, JSON.stringify(transcript ?? t)); await finish('heard'); }
      } catch (e) { if (signal.aborted) throw e; note(`Nothing was transcribed: ${message(e)}`); }
    }
    over('speech', 'words', 'speakers');
    if (stale('sound')) {
      say('sound', 'measuring the sound');
      const heard = (await spoken()) ?? (transcript?.words ?? []).map((w): Span => [w.t0, w.t1]);
      const m = await measureSound(wav, heard, { signal, onProgress: (p) => say('sound', 'measuring the sound', p * 0.2) }), events = await soft(() => detectSounds(wav, { signal, pieces, beside, onProgress: (p) => say('sound', 'measuring the sound', 0.2 + 0.8 * p) }), (e) => note(`Laughter, clicks and other sounds were not looked for: ${message(e)}`), signal) ?? [];
      const inPassage = (t: number) => m.passages.some((p) => t > p.t0 - 2.5 && t < p.t1 + 2.5);
      x.sound = { level: Array.from(m.level, (v) => Math.round(v)), floor: Math.round(m.floor * 10) / 10, speech: heard, passages: m.passages, pairs: m.pairs, jumps: m.jumps.filter((j) => !inPassage(j.t)), clipped: m.clipped, dead: m.dead, events };
      await finish('sound');
    }
    over('sound');
    const more = !!x.again?.left && !x.skipped.some((s) => s.startsWith(TIME_UP));
    if (transcript && (stale('words') || more)) {
      say('again', 'listening again to unclear words');
      const t = transcript, before = stale('words') ? null : x.again ?? null;
      const again = await soft(() => hearAgain(t, wav, { signal, pieces, matters: worthOf(a, t, x, project), heard: before?.heard, onProgress: (p) => say('again', 'listening again to unclear words', p) }), (e) => note(`Unclear words were not listened to again: ${message(e)}`), signal);
      if (again) {
        transcript = again.transcript; x.again = { heard: again.heard, left: again.left };
        x.doubts = [...(before ? x.doubts ?? [] : []).filter((d) => !again.doubts.some((y) => Math.abs(y.t0 - d.t0) < 0.02)), ...again.doubts].sort((p, q) => p.t0 - q.t0);
        if (again.left) note(`${TIME_UP} ${again.left === 1 ? 'one passage' : `${again.left} passages`} with unclear words, because that would have taken too long for a recording of this length. What stories are likely to use came first. The words are marked in the transcript.`);
        if (!transcript.imported) await writeFile(written, JSON.stringify(transcript));
        await finish('words');
      }
    }
    over('again');
  };

  const file = a.derived.proxy ? join(dir, a.derived.proxy) : resolveFile(a.file, dir);
  const watching = async (signal: AbortSignal) => {
    if (stale('vision')) {
      say('watch', 'watching for movement');
      const { vision, picture } = await watchPicture(file, { signal, pieces, onProgress: (p) => say('watch', 'watching for movement', p) });
      x.vision = vision; x.scenes = picture.scenes; x.motion = motionSpans(vision); x.stills = bestStills(vision, 6);
      delete x.done.faces;
      await finish('vision');
    }
    over('watch');
  };
  if (!hears && sees) note('This clip has no sound.');
  if (hears && sees && (stale('vision') || !transcript) && await roomForTwo()) await sideBySide(signal, (s) => listening(s, true), watching);
  else { if (hears) await listening(signal, false); if (sees) await watching(signal); }

  if (sees) {
    if (stale('faces')) {
      say('faces', 'looking for faces');
      const times = faceTimes(x.vision!, x.scenes, [...turnsOf(transcript).values()].flat().sort((p, q) => p[0] - q[0]), durationSec);
      x.faces = await findFaces(file, durationSec, { signal, perSecond: usualRate(durationSec), onProgress: (p) => say('faces', 'looking for faces', p), ...(times && { times, pieces, more: (t) => between(t, durationSec, x.scenes) }) });
      x.skipped = x.skipped.filter((s) => !/face finder|Looking for faces/.test(s));
      if (x.faces.skipped) note(x.faces.skipped);
      // A missing helper is tried again next time; a finished search is not.
      if (!x.faces.skipped) await finish('faces');
    }
    over('faces');
    if (stale('text')) {
      say('text', 'reading text in the picture');
      const times = textTimes(x.stills, x.scenes, durationSec), look = (t: number) => lookAt(x.vision!, t);
      // A view in which nothing could be read is not read a second time.
      const r = await readText(file, times, a.video!, { signal, onProgress: (p) => say('text', 'reading text in the picture', p), skip: (t, empty) => empty.some((e) => sameView(look(e), look(t))) });
      x.text = r.text;
      if (r.skipped) note(r.skipped); else await finish('text');
    }
    over('text');
    x.people = matchVoices(followFaces(x.faces), turnsOf(transcript), x.vision, x.scenes);
    x.actions = findActions(x);
  }
  x.unusable = unusable(x);
  await save(dir, x);
  pieces.done();
  tell('done', 1);
  return { analysis: x, transcript };
}
/** How much a stretch is likely to be worth to a cut: the strength of the best story it belongs to, going by the first transcript. */
function worthOf(a: Asset, t: Transcript, x: FootageAnalysis, project: Project): (t0: number, t1: number) => number {
  const id = 'first', { stories } = findStories({ assets: { [a.id]: { ...a, transcriptId: id } }, transcripts: { [id]: { ...t, id } }, analyses: { [a.id]: x }, brief: project.brief });
  const used = stories.filter((s) => !s.weak).flatMap((s) => s.beats.map((b) => ({ t0: b.t0, t1: b.t1, worth: s.strength })));
  return (t0, t1) => used.reduce((n, u) => (u.t0 < t1 && u.t1 > t0 ? Math.max(n, u.worth) : n), 0);
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
async function soft<T>(f: () => Promise<T>, failed: (e: unknown) => void, signal: AbortSignal): Promise<T | null> { try { return await f(); } catch (e) { if (signal.aborted) throw e; failed(e); return null; } }

/** One colour per voice, kept with the transcript so captions, labels and the editor agree. */
const VOICES = ['#FFFFFF', '#FFD23F', '#7FE0C3', '#FF9E80', '#A8C7FF', '#E9B3FF'];
function colour(t: Transcript): Transcript { const ids = Object.keys(t.speakers); return ids.length < 2 ? t : { ...t, speakers: Object.fromEntries(ids.map((id, i) => [id, { ...t.speakers[id], color: t.speakers[id].color ?? VOICES[i % VOICES.length] }])) }; }
export function turnsOf(t: Transcript | null): Map<string, Span[]> {
  const out = new Map<string, Span[]>();
  for (const s of t?.sentences ?? []) if (s.speaker) out.set(s.speaker, [...(out.get(s.speaker) ?? []), [s.t0, s.t1]]);
  return out;
}

/** Work with the hands: clicks and knocks close together, or lively movement while nobody talks. */
function findActions(x: FootageAnalysis): Action[] {
  const s = x.vision, out: Action[] = [];
  if (!s) return out;
  const hits = (x.sound?.events ?? []).filter((e) => ['click', 'impact', 'tools', 'typing'].includes(e.label)).map((e) => e.t0), quiet = (a: number, b: number) => !(x.sound?.speech ?? []).some(([p, q]) => Math.min(b, q) - Math.max(a, p) > 0.25);
  const groups: number[][] = [];
  for (const h of hits) { const g = groups.at(-1); if (g && h - g[g.length - 1] < 1.1) g.push(h); else groups.push([h]); }
  const add = (a: number, b: number, own: number[]) => {
    const found = movers(activity(s, a, b), s, 0.12).filter((m) => m.share > 0.1), top = found[0];
    if (top) out.push({ t0: Math.round(a * 100) / 100, t1: Math.round(b * 100) / 100, box: top.box, hits: own, energy: Math.round(top.energy) });
  };
  for (const g of groups) if (g.length >= 2) add(Math.max(0, g[0] - 0.35), Math.min(x.durationSec, g[g.length - 1] + 0.45), g);
  const e = energyIn(s), usual = [...e].sort((a, b) => a - b)[Math.floor(e.length * 0.5)] || 1;
  for (const m of x.motion) {
    if (m.to - m.from > 12 && x.sound?.speech.length) continue;
    if (quiet(m.from, m.to) && m.strength > 0.25 && !out.some((a) => Math.min(a.t1, m.to) - Math.max(a.t0, m.from) > 0.3) && Math.max(...e.slice(Math.floor(m.from * s.perSecond), Math.ceil(m.to * s.perSecond))) > usual * 2) add(m.from, m.to, []);
  }
  return out.sort((a, b) => a.t0 - b.t0);
}

function unusable(x: FootageAnalysis): FootageAnalysis['unusable'] {
  const out: FootageAnalysis['unusable'] = [];
  for (const [t0, t1] of x.sound?.clipped ?? []) if (t1 - t0 >= 0.3) out.push({ t0, t1, why: 'The sound is overloaded and distorts here.' });
  for (const [t0, t1] of x.sound?.dead ?? []) if (t1 - t0 >= 1) out.push({ t0, t1, why: 'The sound track is completely empty here.' });
  let from = -1;
  x.vision?.looks.forEach((l, i, all) => { const dark = l.luma < 0.03; if (dark && from < 0) from = l.t; if ((!dark || i === all.length - 1) && from >= 0) { if (l.t - from >= 1) out.push({ t0: from, t1: l.t, why: 'The picture is black here.' }); from = -1; } });
  return out;
}

// ── a nearer view of the same thing ──

const PIX = 160;
async function pixels(file: string, t: number, crop: Box, size: { width: number; height: number }, signal: AbortSignal): Promise<Buffer> {
  const w = Math.max(8, Math.round(crop[2] * size.width)), h = Math.max(8, Math.round(crop[3] * size.height)), x = Math.round(crop[0] * size.width), y = Math.round(crop[1] * size.height);
  return ffmpeg(['-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', `scale=${size.width}:${size.height},crop=${w}:${h}:${x}:${y},scale=${PIX}:${PIX}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { signal, capture: 'stdout' });
}
/** Share of the picture per colour, by hue where there is one and by brightness where there is not. */
export function colours(rgb: Uint8Array): Float32Array {
  const h = new Float32Array(30), n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2], max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 28 || d / (max || 1) < 0.2) { h[24 + Math.min(5, Math.floor(max / 43))] += 1 / n; continue; }
    const hue = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 2, k = Math.floor(hue) % 12;
    h[k * 2 + (max > 130 ? 1 : 0)] += 1 / n;
  }
  return h;
}
/** Shared colours count more when the rest of the first picture does not have them, so a brown table alone proves nothing. */
export function colourMatch(near: Float32Array, spot: Float32Array, whole: Float32Array): number {
  let hit = 0, all = 0;
  for (let i = 0; i < near.length; i++) { const rare = 1 / (0.03 + whole[i]); hit += Math.min(Math.sqrt(near[i]), Math.sqrt(spot[i])) * rare; all += Math.max(Math.sqrt(near[i]), Math.sqrt(spot[i])) * rare; }
  return all ? hit / all : 0;
}
async function findCloseup(a: Asset, x: FootageAnalysis, others: { asset: Asset; analysis: FootageAnalysis }[], dir: string, signal: AbortSignal): Promise<Closeup | null> {
  // Only clips that carry no story of their own are offered as inserts.
  if (a.kind !== 'video' || !x.vision || x.durationSec > 60 || (x.sound?.speech ?? []).reduce((s, [p, q]) => s + q - p, 0) > 2) return null;
  // Clips filmed from one spot belong together; an insert is a view of its own, and shorter than what it belongs to.
  if (others.some((o) => o.analysis.vision && sameSetup(x.vision!, o.analysis.vision) > 0.75)) return null;
  const file = a.derived.proxy ? join(dir, a.derived.proxy) : resolveFile(a.file, dir), full: Box = [0, 0, 1, 1];
  const moments = [...x.motion.map((m) => m.peak), x.durationSec / 2].slice(0, 3), near = (await Promise.all(moments.map((t) => pixels(file, t, full, a.video!, signal)))).filter((b) => b.length).map(colours);
  if (!near.length) return null;
  let best: (Closeup & { gain: number }) | null = null;
  for (const { asset: o, analysis: y } of others) {
    if (o.kind !== 'video' || !y.vision || y.durationSec < x.durationSec) continue;
    const src = o.derived.proxy ? join(dir, o.derived.proxy) : resolveFile(o.file, dir), whole = colours(await pixels(src, y.durationSec / 2, full, o.video!, signal));
    const spots = [...y.actions.map((s) => ({ t0: s.t0, t1: s.t1, box: s.box })), ...y.motion.filter(() => !y.actions.length).map((m) => ({ t0: m.from, t1: m.to, box: m.box }))].slice(0, 12);
    const scores: { t0: number; t1: number; score: number }[] = [];
    for (const s of spots) { const spot = colours(await pixels(src, (s.t0 + s.t1) / 2, pad(s.box, 0.25), o.video!, signal)); scores.push({ t0: s.t0, t1: s.t1, score: Math.max(...near.map((n) => colourMatch(n, spot, whole))) }); }
    const next = byName(o.name, a.name) === 1;
    for (const s of scores) {
      const score = s.score + (next ? 0.08 : 0), gain = score - (scores.reduce((p, q) => p + q.score, 0) / scores.length);
      if (score > 0.3 && (!best || score > best.score)) best = { of: o.id, t0: s.t0, t1: s.t1, score: Math.round(score * 100) / 100, gain, why: `The colours match what moves at ${clock(s.t0)} in “${o.name}” better than the rest of that picture${next ? ', and it is the next file' : ''}.` };
    }
  }
  if (!best) return null;
  const { gain: _, ...found } = best;
  return found;
}
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const pad = ([x, y, w, h]: Box, k: number): Box => { const X = Math.max(0, x - w * k), Y = Math.max(0, y - h * k); return [X, Y, Math.min(1 - X, w * (1 + 2 * k)), Math.min(1 - Y, h * (1 + 2 * k))]; };
