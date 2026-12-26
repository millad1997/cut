/**
 * Directs a film from a project: what the product shows, in which order, on which beat. The interface is the lead actor and
 * every line of type passes the fact guard; the music is composed first and the turn of the story lands where it returns.
 */
import {
  Clip, clipEnd, fpsNumber, hashJson, keys, makeSequence, makeTrack, Sequence, type Asset, type Cut, type CutPlan, type Scene3DClip, type StudioContext, type SynthClip,
} from '@cut/core';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { bedGrid } from '@cut/audio';
import { checkCut, LOOKS, type Hit } from '@cut/director';
import { captureFrameAt } from '@cut/renderer';
import { filmLook, type FilmLook } from './looks.ts';
import { isBlank, liftOf, linesFor, readMaterial, spokenOf, unionOf, withRoom, type Lines, type Material, type Pixels, type Spoken, type Step } from './material.ts';
import { takeApart } from './parts.ts';
import { compose, pickBed, type Score } from './score.ts';
import { aside, glide, lean, reveal, separate, signpost, skim, sway, work, type Cue, type Shot } from './shots.ts';
import { Stage } from './stage.ts';

export type FilmKind = 'launch' | 'hero-loop' | 'teaser';
export interface FilmOptions { kind: FilmKind; size?: { width: number; height: number }; targetSec?: [number, number]; /** A look id; otherwise the page decides. */ look?: string; variation?: number }
export const DEFAULT_SEC: Record<FilmKind, [number, number]> = { launch: [26, 34], 'hero-loop': [7, 9], teaser: [12, 17] };
/** A product that shows itself in a single action is told sooner. */
const ONE_ACTION_SEC: [number, number] = [20, 24];

async function readPicture(dir: string, file: string): Promise<Pixels> {
  const i = await loadImage(await readFile(join(dir, file))), c = createCanvas(i.width, i.height).getContext('2d');
  c.drawImage(i, 0, 0);
  return { data: c.getImageData(0, 0, i.width, i.height).data, width: i.width, height: i.height };
}

export interface Prepared { m: Material; look: FilmLook; lines: Lines; stage: Stage; warnings: string[] }
/** Reads the project, takes the page apart and sets the stage. Shared by films and stills. */
export async function prepare(ctx: StudioContext, o: { size: { width: number; height: number }; look?: string; scope: string }): Promise<Prepared> {
  const wide = o.size.width >= o.size.height, m = readMaterial(ctx.project, wide), look = filmLook(ctx.project, o.look), lines = linesFor(m, ctx.project.brand.avoid), warnings = [...lines.warnings, ...look.notes];
  ctx.onProgress({ stage: 'film', label: 'Taking the page apart', progress: 0.1 });
  const f = m.capture.frames, pictures = await Promise.all([...new Set([f[0], f[captureFrameAt(m.capture, m.steps.at(-1)?.settled ?? 0)]])].map((x) => readPicture(ctx.projectDir, x.file)));
  m.panel = withRoom(m.capture, m.panel, pictures);
  m.spots = m.spots.filter((r) => !isBlank(m.capture, r, pictures[0])).map((r) => withRoom(m.capture, r, pictures));
  if (m.result) m.lift = liftOf(m.capture, m.result, pictures);
  const parts = await takeApart(ctx, m);
  if (!parts) warnings.push('The page could not be taken apart exactly, so nothing separates in this film. Film the site again to add that.');
  return { m, look, lines, stage: new Stage({ material: m, look, parts, width: o.size.width, height: o.size.height, scope: o.scope }), warnings };
}

/** Beats at which steps happen: unhurried at first, then quicker. `least` keeps each step long enough to be seen finishing. */
export function rhythm(beats: number, least: number[]): number[] {
  const n = least.length;
  if (!n) return [];
  const need = least.reduce((a, b) => a + b, 0), lead = Math.max(1, Math.min(3, Math.round((beats - need) * 0.2))), room = Math.max(need, beats - lead), spare = room - need;
  const want = least.map((_, i) => (n === 1 ? 1 : 1.5 - (0.9 * i) / (n - 1))), sum = want.reduce((a, b) => a + b, 0), extra = want.map((w) => Math.floor((w / sum) * spare));
  for (let left = spare - extra.reduce((a, b) => a + b, 0), i = 0; left > 0; left--, i++) extra[i % n]++;
  const out: number[] = [];
  let at = lead;
  for (let i = 0; i < n; i++) { out.push(at); at += least[i] + extra[i]; }
  return out;
}

// ───────────────────────────── the cut ─────────────────────────────

interface Laid { shots: Shot[]; total: number; score: Score; payoff: number; said?: Spoken }

function launch(p: Prepared, score: Score, teaser: boolean, said: Spoken | null): Laid {
  const { stage: st, m, lines } = p, { beat, bars, drop } = score, F = (b: number) => Math.round(b * beat * 30), total = Math.round(score.seconds * 30), end = bars * 4, last = m.steps.at(-1)!;
  const turn = teaser ? 4 * Math.ceil(1.9 / (beat * 4)) : drop * 4, breath = beat * 4 < 2.7 ? 4 : 3, hold = Math.max(3, Math.ceil(1.9 / beat)), out = Math.max(3, Math.ceil(2.7 / beat)), shots: Shot[] = [];
  // A teaser puts the situation next to the deciding moment and shows what follows; a launch film earns it first.
  const early = teaser ? [] : m.steps.slice(0, -1), leanFrom = teaser ? 0 : turn - breath;
  // How long the premise may take: about five seconds, less when there is much to do afterwards.
  const least = early.map((s, i) => Math.max(1, Math.ceil((s.settled - s.t) / beat - 0.35)) + (i === early.length - 1 ? 1 : 0)), busy = least.reduce((a, b) => a + b, 0) + 1;
  const spoken = said && !teaser && Math.ceil((said.t1 - said.t0 + 0.2) / beat) <= leanFrom - busy ? said : null;
  const premise = spoken ? Math.ceil((spoken.t1 - spoken.t0 + 0.2) / beat) : early.length ? Math.max(Math.ceil(2.4 / beat), Math.min(Math.round(5.6 / beat / 2) * 2, leanFrom - busy)) : Math.min(leanFrom, Math.round(5.6 / beat / 2) * 2);
  const first = m.steps.length > 1 ? unionOf(m.steps.map((s) => s.rect)) : last.rect, controls = m.facts?.kind === 'input' && early.length ? early.slice(0, 2).map((s) => s.rect) : [first], later = m.facts?.kind === 'input' && early.length > 2 ? unionOf(early.slice(2).map((s) => s.rect)) : (m.options ?? m.result ?? last.rect);
  if (spoken) shots.push(aside(st, { start: 0, length: F(premise) }, { said: spoken }));
  else if (premise > 0) shots.push(signpost(st, { start: 0, length: F(premise) }, { lines: lines.premise, first: unionOf(controls), second: later }));
  // With a single action there is nothing to work through: the page is passed slowly, as it is before anything happens.
  if (!early.length && !teaser && leanFrom > premise) shots.push(glide(st, { start: F(premise), length: F(leanFrom) - F(premise) }, { area: m.panel, side: 1, close: false }));
  if (early.length && leanFrom > premise) {
    const at = rhythm(leanFrom - premise, least).map((b) => premise + b), near = early.length > 2 ? early.length >> 1 : 0, gap = near ? at[near] - at[near - 1] : 0, cut = near ? at[near] - (gap - least[near - 1] >= 2 ? 2 : 1) : premise, close = near > 0 && (cut - premise) * beat > 1.7;
    // The first actions from close by, following the hand; then back, to see what they add up to.
    if (close) shots.push(skim(st, { start: F(premise), length: F(cut) - F(premise) }, { steps: early.slice(0, near), at: at.slice(0, near).map(F) }));
    const from = close ? near : 0;
    shots.push(work(st, { start: F(close ? cut : premise), length: F(leanFrom) - F(close ? cut : premise) }, { steps: early.slice(from), at: at.slice(from).map(F), readout: lines.readout.slice(from), start: from ? lines.readout[from - 1] : lines.start, before: early[from - 1]?.settled }));
  }
  const typed = last.strokes.length ? Math.round(last.strokes.at(-1)! * 30) : 0, strike = F(turn) - Math.min(typed, F(turn) - F(leanFrom) - 8);
  let after = turn + hold;
  const revealFrom = end - out;
  if (revealFrom - after < 4 / beat) after = Math.max(turn + Math.ceil(1.5 / beat), Math.min(after, revealFrom - Math.ceil(4 / beat)));
  shots.push(lean(st, { start: F(leanFrom), length: F(after) - F(leanFrom) }, { step: last, before: m.steps.at(-2)?.settled ?? Math.max(0, last.t - 0.02), at: strike, done: F(turn), line: teaser ? lines.premise.join(' ') : lines.turn }));
  const apart = separate(st, { start: F(after), length: F(revealFrom) - F(after) }, { line: lines.outcome, second: last.settled + 0.05, rest: 0.5 });
  shots.push(apart, ending(p, F(revealFrom), total, F(end), lines.close, last.settled + 0.05, true));
  return { shots, total, score, payoff: F(turn) + 6, ...(spoken ? { said: spoken } : {}) };
}

/** From the panel lying flat, the rest of the page fades in around it while not a pixel of the panel moves; then the camera pulls back. */
function ending(p: Prepared, from: number, total: number, land: number, line: string, second: number, match: boolean): Shot {
  const lap = match ? 10 : 0, shot = reveal(p.stage, { start: from - lap, length: total - from + lap }, { name: p.m.product, line, second, land, match, still: lap + 3 });
  // The shot below stays solid while this one fades in, so whatever is the same in both does not change.
  if (match) shot.clip.transform.opacity = keys([0, 0, 'linear'], [lap, 1]);
  return shot;
}

/** A site without anything to operate: its own words, its own page, and the device it lives on. */
function portrait(p: Prepared, score: Score): Laid {
  const { stage: st, m, lines } = p, { beat, bars, drop } = score, F = (b: number) => Math.round(b * beat * 30), total = Math.round(score.seconds * 30), end = bars * 4, out = Math.max(3, Math.ceil(2.7 / beat)), shots: Shot[] = [], parts = !!st.parts?.list.length, turn = parts ? drop * 4 : end - out;
  // One section after another, on the bar, each long enough to be read; the first is seen whole, then closer.
  const areas = m.spots.length ? m.spots : [m.panel], count = Math.max(1, Math.min(Math.max(2, areas.length), Math.floor((turn * beat) / 3.4))), cut = Array.from({ length: count + 1 }, (_, i) => Math.round((turn * i) / count / 2) * 2);
  cut[count] = turn;
  for (let i = 0; i < count; i++) shots.push(glide(st, { start: F(cut[i]), length: F(cut[i + 1]) - F(cut[i]) }, { area: areas[i % areas.length], side: i % 2 ? 1 : -1, close: i % 2 === 1 || i >= areas.length }));
  const apart = parts ? separate(st, { start: F(turn), length: F(end - out) - F(turn) }, { line: lines.outcome, second: 0, rest: 0.5, gentle: true }) : null;
  if (apart) shots.push(apart);
  shots.push(ending(p, F(end - out), total, F(end), lines.close, 0, !!apart));
  return { shots, total, score, payoff: F(turn) + 10 };
}

// ───────────────────────────── sound ─────────────────────────────

type Sound = { f: number; gen: SynthClip['generator']; sec: number; gain: number; params?: SynthClip['params']; pan?: number };
function soundsFor(cues: Cue[], steps: Step[], look: FilmLook, none: boolean): Sound[] {
  const s = look.base.sound, out: Sound[] = [], hit = (f: number, h: Hit | null, sec: number, extra = 0, params: SynthClip['params'] = {}) => { if (h) out.push({ f, gen: h.gen, sec, gain: h.gain + extra, params: { ...h.params, ...params } }); };
  let typed = 0;
  for (const c of cues) switch (c.what) {
    // Each step a little higher than the one before, so a run of taps climbs towards the answer.
    case 'tap': hit(c.f, s.tap, 0.4, c.n === 99 ? 3 : 0, { pitch: c.n === 99 ? 7 : Math.min(6, (c.n ?? 0) * 1) }); break;
    case 'key': { const step = c.n === 99 ? steps.at(-1)! : steps[c.n ?? 0]; hit(c.f, s.tap, 0.3, -5); step.strokes.forEach((t, i) => hit(c.f + Math.round(t * 30), s.key, 0.2, 2, { pitch: [0, 2, -1, 1][(typed + i) % 4] })); typed++; break; }
    case 'answer': if (!none) hit(c.f, s.reveal ?? { gen: 'shimmer', gain: 0 }, 2.4); out.push({ f: c.f - 5, gen: 'sub-drop', sec: 1.6, gain: none ? 0 : -5 }); break;
    case 'open': out.push({ f: c.f, gen: 'whoosh', sec: 1.5, gain: -7, params: { bright: 0.3, peak: 0.6 } }); break;
    case 'close': out.push({ f: c.f - 14, gen: 'whoosh', sec: 0.7, gain: -12, params: { bright: 0.25, peak: 0.75, travel: -0.6 } }, { f: c.f + 3, gen: 'tap', sec: 0.4, gain: -3, params: { pitch: -9, bright: 0.2 } }); break;
    case 'move': out.push({ f: c.f, gen: 'whoosh', sec: 1.3, gain: -13, params: { bright: 0.2, peak: 0.5 } }); break;
    case 'name': out.push({ f: c.f, gen: 'impact', sec: 2.2, gain: -11, params: { bright: 0.25, decay: 1.4 } }); break;
    case 'type': break;
  }
  return out.filter((x) => x.f >= 0);
}

// ───────────────────────────── the plan ─────────────────────────────

export async function plan(ctx: StudioContext, o: FilmOptions): Promise<CutPlan> {
  const size = o.size ?? { width: 1920, height: 1080 }, scope = hashJson([ctx.project.id, ctx.project.seed, o.kind, size, o.look ?? '', o.variation ?? 0]).slice(0, 7);
  const p = await prepare(ctx, { size, look: o.look, scope }), { stage: st, m, look, lines, warnings } = p, target = o.targetSec ?? (o.kind === 'launch' && m.steps.length === 1 ? ONE_ACTION_SEC : DEFAULT_SEC[o.kind]), seed = (ctx.project.seed + (o.variation ?? 0) * 97) % 100000;
  ctx.onProgress({ stage: 'film', label: 'Composing the music and laying out the shots', progress: 0.5 });
  ctx.signal.throwIfAborted();
  let laid: Laid;
  if (o.kind === 'hero-loop') {
    // The tempo is chosen so that whole bars are whole frames; otherwise the loop would click.
    const sec = (target[0] + target[1]) / 2, bars = Math.max(2, Math.round(sec / 2.1)), frames = Math.round(sec * 30), bpm = (240 * bars * 30) / frames;
    const params = { style: look.beds[0], bpm, bars, loop: 1, energy: 0.45 }, bar = 240 / bpm;
    laid = { shots: [sway(st, { start: 0, length: frames }, { second: (m.steps.at(-1)?.settled ?? 0) + 0.05 })], total: frames, payoff: Math.round(frames / 2), score: { params, seed, beat: bar / 4, bar, bars, drop: 0, seconds: frames / 30, lift: 0 } };
  } else {
    const score = pickBed(look.beds, { targetSec: target, seed, energy: 0.64, ring: o.kind === 'teaser' ? 2.2 : 2.8, least: o.kind === 'teaser' ? 4 : 6 });
    laid = m.steps.length ? launch(p, score, o.kind === 'teaser', spokenOf(ctx.project)) : portrait(p, score);
  }
  const { shots, total, score } = laid, fps = fpsNumber(st.fps), none = m.facts?.outcome.type === 'none';
  const audio = (id: string, x: Sound) => Clip.parse({ id, name: x.gen, kind: 'synth', start: x.f, duration: Math.max(3, Math.min(total - x.f, Math.round(x.sec * fps))), generator: x.gen, params: x.params ?? {}, seed: seed + x.f, gain: x.gain, bus: 'sfx', fadeOut: x.f + x.sec * fps > total ? 6 : 0 });
  const sounds = soundsFor(shots.flatMap((s) => s.cues), m.steps, look, none).filter((x) => x.f < total - 4).sort((a, b) => a.f - b.f), lanes: ReturnType<typeof audio>[][] = [];
  for (const x of sounds) { const c = audio(st.id('snd'), x), lane = lanes.find((l) => l[l.length - 1].start + l[l.length - 1].duration <= c.start); if (lane) lane.push(c); else lanes.push([c]); }
  const bed = Clip.parse({ id: st.id('bed'), name: 'Music', kind: 'synth', start: 0, duration: total, generator: 'bed', params: score.params, seed: score.seed, gain: look.bedGain, bus: 'music' });
  // A person's own sound plays as recorded and the music steps back for it.
  const voice = laid.said ? [Clip.parse({ id: st.id('voice'), name: laid.said.asset.name, kind: 'audio', start: 0, duration: Math.min(shots[1].clip.start, Math.round((laid.said.t1 - laid.said.t0) * fps) + 4), assetId: laid.said.asset.id, sourceIn: laid.said.t0, bus: 'voice', fadeIn: 2, fadeOut: 4, evidenceId: laid.said.evidence.id })] : [];
  // The words stand in the scene already; this track carries them into the subtitle files.
  const words = laid.said?.quote ? Clip.parse({ id: st.id('cue'), kind: 'caption', start: voice[0].start, duration: voice[0].duration, text: laid.said.quote }) : null;
  const spoken = [...(words ? [makeTrack('caption', 'Subtitles', [words], { id: st.id('trk'), burnIn: false, lang: ctx.project.brief.language })] : []), ...(voice.length && laid.said!.asset.audio ? [makeTrack('audio', 'Voice', voice, { id: st.id('trk') })] : [])];
  const under: Scene3DClip[] = [], over: Scene3DClip[] = [];
  for (const { clip } of shots) (under.length && clipEnd(under.at(-1)!) > clip.start ? over : under).push(clip);
  const names = { launch: 'Launch film', 'hero-loop': 'Hero loop', teaser: 'Teaser' }[o.kind], grid = bedGrid(score.params, score.seconds);
  const main = makeSequence({
    id: st.id('film'), name: `${m.product}: ${names.toLowerCase()}`, width: size.width, height: size.height, fps: st.fps, duration: total, role: 'film', background: look.background,
    tracks: [makeTrack('visual', 'Scenes', under, { id: st.id('trk') }), ...(over.length ? [makeTrack('visual', 'Scenes above', over, { id: st.id('trk') })] : []), ...spoken,  makeTrack('audio', 'Music', [bed], { id: st.id('trk') }), ...lanes.map((l, i) => makeTrack('audio', `Effects ${i + 1}`, l, { id: st.id('trk') }))],
  });
  main.markers = [...shots.map((s) => ({ id: st.id('mk'), frame: s.clip.start, label: s.clip.name, kind: 'note' as const })), ...grid.downbeats.filter((t) => t * fps < total).map((t) => ({ id: st.id('mk'), frame: Math.round(t * fps), label: 'Bar', kind: 'beat' as const })), ...(m.proof ? [{ id: st.id('mk'), frame: laid.payoff, label: lines.outcome || 'Result', kind: 'payoff' as const }] : [])];
  const sequences = [Sequence.parse(main), ...st.sequences.map((s) => Sequence.parse(s))], assets: Asset[] = [...st.assets.values()].filter((a) => !ctx.project.assets[a.id]), cut = cutFor(ctx, p, o.kind, main.id, scope, laid, warnings);
  const byId = <T extends { id: string }>(list: T[]): Record<string, T> => Object.fromEntries(list.map((x) => [x.id, x]));
  cut.checks = checkCut({ ...ctx.project, sequences: byId(sequences), assets: { ...ctx.project.assets, ...byId(assets) } }, cut);
  cut.warnings = [...new Set([...cut.warnings, ...cut.checks])];
  ctx.onProgress({ stage: 'film', label: 'Film laid out', progress: 1, detail: `${(total / fps).toFixed(1)} s, ${shots.length} shots` });
  return { cut, sequences, assets };
}

/** Shot names as someone would say them, for the card under the film. */
const SAID: Record<string, string> = {
  signpost: 'The words stand beside what they name', aside: 'a person states the problem', skim: 'a close pass follows the hand', work: 'the wide view counts along', glide: 'a slow pass over the page',
  lean: 'the camera leans in for the deciding step', separate: 'the page comes apart and closes again', reveal: 'the view pulls back to the device', sway: 'one slow movement around the working screen',
};
function told(names: string[]): string {
  const words = names.map((n) => SAID[n]).filter((w, i, all) => w && all.indexOf(w) === i), text = words.length > 1 ? `${words.slice(0, -1).join(', ')}, then ${words.at(-1)!}` : words[0] ?? '';
  return text && `${text[0].toUpperCase()}${text.slice(1)}.`;
}

function cutFor(ctx: StudioContext, p: Prepared, kind: FilmKind, sequenceId: string, scope: string, laid: Laid, warnings: string[]): Cut {
  const { m, look, lines } = p, shots = laid.shots.map((s) => s.clip), at = (name: string, share: number) => { const c = shots.find((x) => x.name === name) as Scene3DClip | undefined; return c ? Math.round(c.start + c.duration * share) : null; };
  const covers = ([['The turn', at('Lean in', 0.8)], ['The page apart', at('Separate', 0.42)], ['The device', at('Reveal', 0.85)], ['Loop', at('Sway', 0)]] as const).flatMap(([label, frame]) => (frame === null ? [] : [{ frame, label }]));
  return {
    id: `cut_${scope}`, ideaId: `film:${kind}`, destination: 'web', sequenceId, name: `${m.product}: ${{ launch: 'launch film', 'hero-loop': 'hero loop', teaser: 'teaser' }[kind]}`, look: LOOKS[look.id] ? look.id : look.base.id,
    direction: {
      opening: kind === 'hero-loop' ? 'Starts and ends on the same frame, so it plays without a seam.' : laid.said ? `Opens on ${laid.said.asset.name}, with its own sound, in the same room as the product.` : `Opens on the page itself with “${lines.premise[0]}” standing beside what it names.`,
      shots: told(laid.shots.map((s) => s.name)), sound: kind === 'hero-loop' ? 'A quiet bed that loops in whole bars.' : 'Composed for this film. The deciding action lands where the music returns, and it ends on its own last chord.',
      text: 'Type stands in the scene and only says what was seen on the page or written there.', ending: kind === 'hero-loop' ? 'Loops.' : 'Pulls back from the working screen to the device and the name.', voice: laid.said ? 'source' : 'captions',
    },
    post: { caption: [lines.outcome, lines.close].filter(Boolean).join(' '), title: m.product, searchPhrases: [], hashtags: [] }, covers,
    testPlan: ['Watch it once with the sound off. Every step should still make sense.', 'Use the still “The page apart” or “The device” as the cover, and check that the name can be read at the size it will be shown.'],
    ...(m.proof ? { promise: { text: (kind === 'launch' ? lines.premise.join(' ') : kind === 'teaser' ? lines.premise.join(' ') : lines.outcome) || m.product, paidAtFrame: laid.payoff, evidenceId: m.proof.id } } : {}), warnings: [...new Set(warnings)], approved: false, createdAt: new Date().toISOString(),
  };
}

