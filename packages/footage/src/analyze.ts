/** Studies each recording once. Results are kept beside the working copies and only the parts that are missing or out of date are made again. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Asset, Evidence, Progress, Project, Transcript } from '@cut/core';
import { activity, analyzePicture, bestStills, energyIn, ffmpeg, findFaces, motionSpans, movers, readText, resolveFile, sameSetup, scanVision, type Box } from '@cut/media';
import { detectSounds, detectSpeech, transcribe } from '@cut/speech';
import { measureSound, type Span } from './listen.ts';
import { followFaces, matchVoices } from './people.ts';
import { findStories } from './stories.ts';
import { byName } from './material.ts';
import type { Action, Closeup, FootageAnalysis, Part } from './types.ts';

/** Raise one of these when the method behind that part changes. */
const METHOD: Record<Part, number> = { sound: 1, vision: 1, faces: 1, text: 1, closeup: 1 };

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

const fileOf = (dir: string, id: string) => join(dir, 'derived', id, 'analysis.json');
async function save(dir: string, a: FootageAnalysis): Promise<void> {
  const f = fileOf(dir, a.assetId), tmp = `${f}.part-${process.pid}`;
  await mkdir(join(dir, 'derived', a.assetId), { recursive: true });
  await writeFile(tmp, JSON.stringify(a));
  await rename(tmp, f);
}
export async function loadAnalysis(dir: string, id: string): Promise<FootageAnalysis | null> {
  try { const a = JSON.parse(await readFile(fileOf(dir, id), 'utf8')) as FootageAnalysis; return a?.version === 1 && a.done ? a : null; } catch { return null; }
}
export async function loadAnalyses(p: Project, dir: string): Promise<Record<string, FootageAnalysis>> {
  const out: Record<string, FootageAnalysis> = {};
  for (const id of Object.keys(p.assets)) { const a = await loadAnalysis(dir, id); if (a) out[id] = a; }
  return out;
}

async function analyzeOne(a: Asset, project: Project, dir: string, signal: AbortSignal, say: (label: string, part: number) => void): Promise<{ analysis: FootageAnalysis; transcript: Transcript | null }> {
  const old = await loadAnalysis(dir, a.id), hash = a.file.hash ?? `${a.file.size}:${a.file.mtimeMs}`, durationSec = a.video?.durationSec ?? a.audio?.durationSec ?? 0;
  const x: FootageAnalysis = old ?? { version: 1, assetId: a.id, durationSec, done: {}, sound: null, vision: null, scenes: [], motion: [], actions: [], people: [], faces: { faces: [] }, text: [], stills: [], unusable: [], skipped: [] };
  const stale = (p: Part) => x.done[p] !== `${METHOD[p]}:${hash}`, finish = async (p: Part) => { x.done[p] = `${METHOD[p]}:${hash}`; await save(dir, x); };
  const note = (s: string) => { if (!x.skipped.includes(s)) x.skipped.push(s); };
  let transcript = a.transcriptId ? project.transcripts[a.transcriptId] ?? null : null, renew = false;

  if (a.audio && a.derived.audio) {
    const wav = join(dir, a.derived.audio);
    if (!transcript) {
      say('listening to what is said', 0.05);
      try {
        const cached = stale('sound') ? null : await readFile(join(dir, 'derived', a.id, 'transcript.json'), 'utf8').then((s) => JSON.parse(s) as Transcript, () => null);
        const t = cached ?? { ...(await transcribe(wav, { assetId: a.id, signal, onProgress: (p) => say((p.label ?? 'listening').toLowerCase(), 0.05 + 0.25 * (p.progress ?? 0)) })), id: `tr_${a.id.replace(/^ast_/, '')}` };
        if (t.words.length) { transcript = colour(t); renew = true; if (!cached) await writeFile(join(dir, 'derived', a.id, 'transcript.json'), JSON.stringify(transcript)); }
      } catch (e) { if (signal.aborted) throw e; note(`Nothing was transcribed: ${message(e)}`); }
    }
    if (stale('sound')) {
      say('measuring the sound', 0.35);
      const speech = await soft(() => detectSpeech(wav, { signal }), (e) => note(`Speech was placed from the transcript only: ${message(e)}`), signal) ?? (transcript?.words ?? []).map((w): Span => [w.t0, w.t1]);
      const m = await measureSound(wav, speech, { signal }), events = await soft(() => detectSounds(wav, { signal }), (e) => note(`Laughter, clicks and other sounds were not looked for: ${message(e)}`), signal) ?? [];
      const inPassage = (t: number) => m.passages.some((p) => t > p.t0 - 2.5 && t < p.t1 + 2.5);
      x.sound = { level: Array.from(m.level, (v) => Math.round(v)), floor: Math.round(m.floor * 10) / 10, speech, passages: m.passages, pairs: m.pairs, jumps: m.jumps.filter((j) => !inPassage(j.t)), clipped: m.clipped, dead: m.dead, events };
      await finish('sound');
    }
  } else if (a.kind === 'video') note('This clip has no sound.');

  if (a.kind === 'video') {
    const file = a.derived.proxy ? join(dir, a.derived.proxy) : resolveFile(a.file, dir);
    if (stale('vision')) {
      say('watching for movement', 0.45);
      const [scan, pic] = [await scanVision(file, { signal, onProgress: (p) => say('watching for movement', 0.45 + 0.15 * p) }), await analyzePicture(a, dir, { signal })];
      x.vision = scan; x.scenes = pic.scenes; x.motion = motionSpans(scan); x.stills = bestStills(scan, 6);
      await finish('vision');
      delete x.done.faces;
    }
    if (stale('faces')) {
      say('looking for faces', 0.62);
      x.faces = await findFaces(file, durationSec, { signal, onProgress: (p) => say('looking for faces', 0.62 + 0.2 * p) });
      x.skipped = x.skipped.filter((s) => !/face finder|Looking for faces/.test(s));
      if (x.faces.skipped) note(x.faces.skipped);
      renew = true;
      // A missing helper is tried again next time; a finished search is not.
      if (!x.faces.skipped) await finish('faces');
    }
    if (stale('text')) {
      say('reading text in the picture', 0.85);
      const times = [...new Set([...x.stills.map((s) => s.t), ...x.scenes.map((s) => Math.min(durationSec - 0.1, s.t + 0.5))])].slice(0, 10), r = await readText(file, times, a.video!, { signal });
      x.text = r.text;
      if (r.skipped) note(r.skipped); else await finish('text');
    }
    if (renew || !old) { x.people = matchVoices(followFaces(x.faces), turnsOf(transcript), x.vision); }
    x.actions = findActions(x);
  }
  x.unusable = unusable(x);
  await save(dir, x);
  say('done', 1);
  return { analysis: x, transcript };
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
  const file = a.derived.proxy ? join(dir, a.derived.proxy) : resolveFile(a.file, dir), full: Box = [0, 0, 1, 1];
  const moments = [...x.motion.map((m) => m.peak), x.durationSec / 2].slice(0, 3), near = (await Promise.all(moments.map((t) => pixels(file, t, full, a.video!, signal)))).filter((b) => b.length).map(colours);
  if (!near.length) return null;
  let best: (Closeup & { gain: number }) | null = null;
  for (const { asset: o, analysis: y } of others) {
    if (o.kind !== 'video' || !y.vision || y.durationSec < x.durationSec * 0.6) continue;
    if (y.vision.cols === x.vision.cols && sameSetup(x.vision, y.vision) > 0.7) continue;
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
