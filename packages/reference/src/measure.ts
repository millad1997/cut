/** Everything CUT measures about one reference video. The file is read where it is and nothing of it is kept but numbers. */
import { mkdir } from 'node:fs/promises';
import { detectScenes, MediaError, probe } from '@cut/media';
import { cameraOf, classify, stepsIn, type ShotMove } from './camera.ts';
import { paletteOf, toneOf } from './colour.ts';
import { measureFraming } from './framing.ts';
import { decodeSmall, eachFrame, windowsFor, type Small, type Window } from './scan.ts';
import { measureSound, type Heard } from './sound.ts';
import { certaintyFor, least, median, round, share, spread } from './stats.ts';
import { measureText } from './text.ts';
import { findJoins, type JoinAt } from './transitions.ts';
import { JOINS, Measurement, type Colour, type Group, type Join, type Rhythm, type Transitions } from './types.ts';

export interface MeasureOptions { /** For the sound while it is measured. Emptied again. */ workDir: string; signal?: AbortSignal; onProgress?(p: { stage: string; progress: number }): void }
export interface Shot { from: number; to: number; /** The part that is not inside a transition. */ clear: [number, number]; whole: boolean }

/** Shots between joins. The first and last shot of a sampled stretch are cut off by it, so their length is unknown. */
export function shotsOf(joins: JoinAt[], win: Window, complete: boolean): Shot[] {
  const at = [win.from, ...joins.map((j) => j.t), win.to];
  return at.slice(1).map((to, i) => ({ from: at[i], to, clear: [i ? joins[i - 1].to + 0.03 : win.from, i < joins.length ? joins[i].from - 0.01 : to] as [number, number], whole: complete || (i > 0 && i < joins.length) })).filter((s) => s.to - s.from > 0.05);
}

/** Where cuts fall compared with beats and with pauses, next to what chance alone would give. */
export function rhythmOf(shots: Shot[], joins: JoinAt[], heard: Heard, seconds: number): Rhythm {
  const cuts = joins.map((j) => j.t), lengths = shots.filter((s) => s.whole).map((s) => s.to - s.from), near = 0.08;
  const steady = heard.pulse > 0.35 && heard.bpm > 0 && heard.beats.length > 3, on = cuts.filter((t) => heard.beats.some((b) => Math.abs(b - t) <= near)).length;
  let speech: Rhythm['speech'] = null;
  if (heard.speech && heard.speech.length > 1 && (heard.group.data?.speech ?? 0) > 0.2) { // less than that is as likely to be singing or a drum
    const talk = heard.speech, from = talk[0][0], to = talk[talk.length - 1][1], inside = cuts.filter((t) => t > from && t < to), pause = (t: number) => !talk.some(([a, b]) => t > a + 0.06 && t < b - 0.06), spoken = talk.reduce((n, [a, b]) => n + Math.max(0, b - a - 0.12), 0);
    if (inside.length >= 2 && to - from > 3) speech = { inPause: share(inside.filter(pause).length, inside.length), chance: round(1 - spoken / (to - from), 3) };
  }
  return { shots: spread(lengths, 2), cutsPerMinute: round((cuts.length / seconds) * 60, 1), first: round(shots[0] ? shots[0].to - shots[0].from : seconds, 2), beats: steady && cuts.length >= 3 ? { bpm: round(heard.bpm, 1), on: share(on, cuts.length), chance: round(Math.min(1, (near * 2 * heard.bpm) / 60), 3) } : null, speech };
}

export function transitionsOf(joins: JoinAt[]): Transitions {
  const counts = Object.fromEntries(JOINS.map((k) => [k, joins.filter((j) => j.kind === k).length])) as Record<Join, number>, slow = joins.filter((j) => j.kind !== 'cut').map((j) => j.seconds);
  return { n: joins.length, counts, seconds: slow.length ? spread(slow, 2) : null };
}

/** Bars that stay black for the whole film are the frame, not the picture. */
function bars(s: Small): { top: number; bottom: number } {
  const step = Math.max(1, Math.floor(s.cells.length / 40)), dark = (y: number) => { for (let i = 0; i < s.cells.length; i += step) for (let x = 0; x < s.cw; x++) { const k = (y * s.cw + x) * 3, c = s.cells[i]; if (c[k] + c[k + 1] + c[k + 2] > 36) return false; } return true; };
  let top = 0, bottom = 0;
  while (top < s.ch / 3 && dark(top)) top++;
  while (bottom < s.ch / 3 && dark(s.ch - 1 - bottom)) bottom++;
  return { top: top / s.ch, bottom: bottom / s.ch };
}

export async function measureReference(file: string, o: MeasureOptions): Promise<Measurement> {
  const { signal } = o, p = await probe(file, { signal }), say = (stage: string, progress: number) => o.onProgress?.({ stage, progress });
  if (!p.video || p.kind !== 'video') throw new MediaError('This is not a video, so there is no style to learn from it.');
  const seconds = p.video.durationSec;
  if (seconds < 2) throw new MediaError('This reference is shorter than two seconds, which is too little to measure.');
  await mkdir(o.workDir, { recursive: true });
  const windows = windowsFor(seconds), complete = windows.length === 1, measured = windows.reduce((n, w) => n + w.to - w.from, 0), part = complete ? [] : [`This reference is long, so ${windows.length} stretches of ${Math.round(windows[0].to - windows[0].from)} seconds were measured.`];

  // Sound and picture do not wait for each other.
  const sound = measureSound(file, { hasAudio: !!p.audio, seconds, workDir: o.workDir, signal, onProgress: (d) => say('sound', d) });
  sound.catch(() => undefined);
  say('picture', 0);
  const scenes = (await detectScenes(file, { signal, onProgress: (q) => say('picture', q.progress * 0.3) })).map((s) => s.t);
  const joins: JoinAt[] = [], shots: Shot[] = [], moves: ShotMove[] = [], tones: ReturnType<typeof toneOf>[] = [], colours: number[][] = [];
  let seenBars = false;
  for (const [i, win] of windows.entries()) {
    const s = await decodeSmall(file, win, { signal, onProgress: (d) => say('picture', 0.3 + (0.6 * (i + d)) / windows.length) });
    if (!s.gray.length) continue;
    const found = findJoins(s, scenes.filter((t) => t > win.from + 0.05 && t < win.to - 0.02)), own = shotsOf(found, win, complete), edge = bars(s);
    joins.push(...found); shots.push(...own);
    if (edge.top + edge.bottom > 0.04) seenBars = true;
    for (const q of own) {
      signal?.throwIfAborted();
      moves.push(classify(stepsIn(s, ...q.clear), ...q.clear, s.fps / Math.max(1, Math.round(s.fps / 10))));
      const px = await tonePixels(file, q.clear, { w: s.w, h: s.h, edge, signal });
      if (px.length) { tones.push(toneOf(px)); for (let k = 0; k < px.length; k += 4 * Math.max(1, Math.floor(px.length / 4 / 40))) colours.push([px[k], px[k + 1], px[k + 2]]); }
    }
  }
  say('picture', 1);
  if (!shots.length) throw new MediaError('The picture of this reference could not be read.');

  const captions = await measureText(file, { size: p.video, windows, moments: shots.map((s) => (s.clear[0] + s.clear[1]) / 2), signal, onProgress: (d) => say('words', d) });
  const band = captions.data && ([captions.data.y.p10 - captions.data.size.median / 1080 / 1.5, captions.data.y.p90 + captions.data.size.median / 1080 / 1.5] as [number, number]);
  const framing = await measureFraming(file, { seconds, windows, shots, words: band, signal, onProgress: (d) => say('framing', d) });
  const heard = await sound;

  const n = shots.filter((s) => s.whole).length, rhythm: Group<Rhythm> = { certainty: certaintyFor(n, 12, 5), data: rhythmOf(shots, joins, heard, measured), notes: [...part, ...(joins.length ? [] : ['There is no cut in what was measured, so the shot length is only the length of the film.']), ...(heard.group.data && !(heard.pulse > 0.35) ? ['No steady beat was found, so cuts could not be compared with one.'] : [])] };
  const camera = cameraOf(moves), unsure = camera.unclear > 0.3;
  const slow = JOINS.filter((k) => k !== 'cut' && joins.some((j) => j.kind === k));
  const colour: Colour = { brightness: spread(tones.map((t) => t.brightness), 3), contrast: spread(tones.map((t) => t.contrast), 3), saturation: spread(tones.map((t) => t.saturation), 3), warmth: spread(tones.map((t) => t.warmth), 3), blacks: round(median(tones.map((t) => t.blacks)), 3), whites: round(median(tones.map((t) => t.whites)), 3), palette: paletteOf(colours) };
  const out: Measurement = {
    version: 1, seconds: round(seconds, 2), measured: round(measured, 2), width: p.video.width, height: p.video.height, fps: round(p.video.fps, 2),
    rhythm, captions: { ...captions, notes: [...part, ...captions.notes] },
    camera: { certainty: least(certaintyFor(shots.length, 8, 3), unsure ? 'low' : 'good'), data: camera, notes: [...part, ...(camera.unclear > 0.05 ? [`In ${Math.round(camera.unclear * 100)}% of the time CUT could not tell what the camera does, because the shot is too short or too plain.`] : []), 'A push of the camera and a zoom of the lens look the same here.'] },
    colour: { certainty: certaintyFor(tones.length, 6, 2), data: colour, notes: [...part, 'This is the finished picture. CUT cannot tell a warm grade from a warm room.', ...(seenBars ? ['Black bars were left out.'] : [])] },
    transitions: { certainty: joins.length ? certaintyFor(joins.length, 10, 4) : 'low', data: transitionsOf(joins), notes: [...part, ...(joins.length ? [] : ['There is no transition in what was measured.']), ...(slow.includes('other') ? ['Some transitions are of a kind CUT does not know by name.'] : [])] },
    framing: { ...framing, notes: [...part, ...framing.notes] }, sound: heard.group,
  };
  // Parsed on the way out, so nothing that is not in the format can slip into a project.
  return Measurement.parse(JSON.parse(JSON.stringify(out)));
}

/** A few pictures from one shot, small, without the black bars. */
export async function tonePixels(file: string, [from, to]: [number, number], o: { w: number; h: number; edge?: { top: number; bottom: number }; signal?: AbortSignal }): Promise<Uint8ClampedArray> {
  const win = { from: Math.max(0, from), to: Math.max(from + 0.1, to) }, looks = Math.min(4, Math.max(1, Math.round((win.to - win.from) / 0.8))), W = 32, H = Math.max(8, Math.round((32 * o.h) / o.w)), y0 = Math.ceil((o.edge?.top ?? 0) * H), y1 = H - Math.ceil((o.edge?.bottom ?? 0) * H), out: number[] = [];
  await eachFrame(file, { win, fps: looks / (win.to - win.from), width: W, height: H, format: 'rgb24', signal: o.signal }, (d) => { for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; out.push(d[i], d[i + 1], d[i + 2], 255); } });
  return Uint8ClampedArray.from(out);
}
