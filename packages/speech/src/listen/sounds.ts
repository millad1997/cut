/** Turns per-window scores from the audio tagger into events with a start and an end. */
import { listener } from '../engine/listen.ts';
import type { TagReply } from '../engine/protocol.ts';
import { withWav } from '../engine/wav-file.ts';
import { requireModel } from '../models/install.ts';
import { piece, type Pieces } from './pieces.ts';
import { round3 } from './words.ts';

export interface SoundEvent { label: string; t0: number; t1: number; score: number }
interface Kind {
  /** Class names in the AudioSet list; `a–b` in `ranges` are inclusive class numbers. */
  names: string[]; ranges?: [number, number][];
  /** Score needed to report it. */
  need: number;
  /** The moment itself matters (a slam, a click), so it is placed on its onset. */
  sharp?: boolean;
}

/** Labels CUT reports. Speech is left out on purpose: `detectSpeech` places it far more exactly. */
export const SOUNDS: Record<string, Kind> = {
  laughter: { names: ['Laughter', 'Baby laughter', 'Giggle', 'Snicker', 'Belly laugh', 'Chuckle, chortle'], need: 0.35 },
  applause: { names: ['Applause', 'Clapping'], need: 0.4 },
  cheering: { names: ['Cheering', 'Whoop'], need: 0.4 },
  gasp: { names: ['Gasp'], need: 0.25 },
  sigh: { names: ['Sigh'], need: 0.3 },
  shout: { names: ['Shout', 'Bellow', 'Yell', 'Battle cry', 'Screaming', 'Children shouting'], need: 0.4 },
  crying: { names: ['Crying, sobbing', 'Baby cry, infant cry', 'Whimper', 'Wail, moan'], need: 0.45 },
  cough: { names: ['Cough', 'Throat clearing', 'Sneeze'], need: 0.4 },
  singing: { names: ['Singing', 'Choir', 'Male singing', 'Female singing', 'Child singing', 'Rapping', 'A capella', 'Vocal music'], need: 0.5 },
  music: { names: ['Music'], ranges: [[138, 199], [208, 282]], need: 0.5 },
  whistle: { names: ['Whistling', 'Whistle'], need: 0.4 },
  impact: { names: ['Slam', 'Knock', 'Hammer', 'Explosion', 'Gunshot, gunfire', 'Burst, pop', 'Boom', 'Crack', 'Shatter', 'Thump, thud', 'Thunk', 'Bang', 'Slap, smack', 'Whack, thwack', 'Smash, crash', 'Breaking', 'Clang', 'Basketball bounce'], need: 0.35, sharp: true },
  click: { names: ['Clicking', 'Tick', 'Tap', 'Finger snapping', 'Camera', 'Single-lens reflex camera'], need: 0.35, sharp: true },
  typing: { names: ['Typing', 'Computer keyboard', 'Typewriter'], need: 0.4 },
  bell: { names: ['Bell', 'Bicycle bell', 'Doorbell', 'Ding-dong', 'Chime', 'Ding', 'Telephone', 'Telephone bell ringing', 'Ringtone'], need: 0.4 },
  alarm: { names: ['Alarm', 'Siren', 'Civil defense siren', 'Smoke detector, smoke alarm', 'Fire alarm', 'Buzzer', 'Beep, bleep', 'Alarm clock', 'Car alarm'], need: 0.45 },
  hum: { names: ['Hum', 'Mains hum', 'Buzz', 'Sine wave', 'Harmonic', 'Dial tone', 'Vibration'], need: 0.28 },
  noise: { names: ['Noise', 'White noise', 'Pink noise', 'Static', 'Environmental noise', 'Wind noise (microphone)', 'Mechanical fan', 'Air conditioning', 'Vacuum cleaner', 'Hair dryer', 'Distortion'], need: 0.4 },
  squeal: { names: ['Squeal', 'Squeak', 'Creak'], need: 0.35 },
  tools: { names: ['Tools', 'Power tool', 'Drill', 'Jackhammer', 'Sawing', 'Sanding', 'Filing (rasp)', 'Chainsaw', 'Blender', 'Sewing machine'], need: 0.4 },
  footsteps: { names: ['Walk, footsteps', 'Run', 'Shuffle'], need: 0.4 },
  water: { names: ['Water', 'Rain', 'Raindrop', 'Rain on surface', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Splash, splatter', 'Pour', 'Trickle, dribble', 'Water tap, faucet'], need: 0.45 },
  vehicle: { names: ['Vehicle', 'Car', 'Motor vehicle (road)', 'Motorcycle', 'Truck', 'Bus', 'Train', 'Aircraft', 'Helicopter', 'Engine', 'Accelerating, revving, vroom', 'Vehicle horn, car horn, honking'], need: 0.45 },
  animal: { names: ['Animal'], ranges: [[73, 136]], need: 0.5 },
};

export interface SoundOptions { pieces?: Pieces; /** Listens in a second process, so that another recording or the recogniser can go on. */ beside?: boolean; signal?: AbortSignal; onProgress?(done: number): void }
const WINDOW = 2, HOP = 0.5, BLOCK = 60;

/** Laughter, applause, impacts, music and so on, with times. Scores are the tagger's own confidence, 0 to 1. */
export async function detectSounds(wav: string, o: SoundOptions = {}): Promise<SoundEvent[]> {
  requireModel('tag-ced-mini');
  const seconds = withWav(wav, (w) => w.seconds);
  const names: string[] = [], rows: number[][] = [], level: number[] = [];
  let used: Set<number> | null = null;
  for (let from = 0; from < seconds; from += BLOCK) {
    const r = await piece(o.pieces, `sounds:${from}`, async () => {
      const t = await listener(o.beside).call<TagReply>('tag', { wav, from, to: Math.min(seconds, from + BLOCK + WINDOW - HOP), window: WINDOW, hop: HOP }, o.signal);
      used ??= new Set(Object.values(SOUNDS).flatMap((k) => classesOf(k, t.names)));
      // Only the classes CUT reports on are kept, as [class, score] pairs: an hour of all 527 would be hundreds of megabytes.
      return { names: t.names, scores: t.scores.slice(0, BLOCK / HOP).map((row) => [...used!].flatMap((i) => (row[i] ? [i, row[i]] : []))), level: t.level.slice(0, BLOCK * 100) };
    });
    Object.assign(names, r.names);
    for (const pairs of r.scores) { const row: number[] = []; for (let i = 0; i < pairs.length; i += 2) row[pairs[i]] = pairs[i + 1]; rows.push(row); }
    for (const v of r.level) level.push(v);
    o.onProgress?.(Math.min(1, (from + BLOCK) / seconds));
  }
  return soundEvents(names, rows, level, seconds);
}

const classesOf = (kind: Kind, names: string[]): number[] => [...kind.names.map((n) => names.indexOf(n)).filter((i) => i >= 0), ...(kind.ranges ?? []).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))];

/** Exposed for tests. `rows[i]` holds class scores for the window starting at `i × 0.5 s`. */
export function soundEvents(names: string[], rows: number[][], level: number[], seconds: number): SoundEvent[] {
  const cells = Math.max(1, Math.ceil(seconds / HOP)), span = WINDOW / HOP, out: SoundEvent[] = [];
  for (const [label, kind] of Object.entries(SOUNDS)) {
    const index = classesOf(kind, names);
    // Related classes split one sound between them (snicker 0.4, chuckle 0.2), so their scores are combined.
    const window = rows.map((r) => { const own = index.map((i) => r[i] ?? 0).sort((a, b) => b - a); return 1 - own.slice(0, 3).reduce((p, s) => p * (1 - s), 1); });
    if (!window.some((s) => s >= kind.need)) continue;
    // A sound lifts every window it falls in, so a moment is as likely as the windows around it agree.
    const cell = Array.from({ length: cells }, (_, c) => {
      const over = window.slice(Math.max(0, c - span + 1), c + 1);
      return over.length ? over.reduce((a, b) => a + b, 0) / over.length : 0;
    });
    for (let c = 0; c < cells; c++) {
      if (cell[c] < kind.need * 0.75) continue;
      const from = c;
      while (c < cells && cell[c] >= kind.need * 0.6) c++;
      const score = Math.max(...window.slice(Math.max(0, from - span + 1), c));
      if (score < kind.need) continue;
      const a = from * HOP, b = Math.min(seconds, c * HOP);
      if (kind.sharp) out.push(...onsets(level, a - 0.5, b + 0.5).map((t) => ({ label, ...t, score: round3(score) })));
      else {
        // The tagger hears an unwavering tone as music. Real music moves.
        const tone = label === 'music' || label === 'hum' ? steadyTone(level, a, b) : null;
        out.push(tone ? { label: 'hum', ...tone, score: round3(score) } : { label, ...trim(level, a, b), score: round3(score) });
      }
    }
  }
  // One hit can look like both a click and an impact; the stronger reading wins.
  const weaker = (e: SoundEvent) => SOUNDS[e.label].sharp && out.some((x) => x !== e && SOUNDS[x.label].sharp && Math.abs(x.t0 - e.t0) < 0.03 && x.score > e.score);
  return joined(out.filter((e) => !weaker(e)).sort((a, b) => a.t0 - b.t0));
}
/** Two readings of the same sound become one event. */
function joined(events: SoundEvent[]): SoundEvent[] {
  const out: SoundEvent[] = [];
  for (const e of events) {
    const same = SOUNDS[e.label].sharp ? undefined : out.findLast((x) => x.label === e.label && e.t0 <= x.t1);
    if (same) { same.t1 = Math.max(same.t1, e.t1); same.score = Math.max(same.score, e.score); } else out.push(e);
  }
  return out;
}

/** The stretch around the middle of [a, b] whose level hardly changes, if it is most of it. Its ends may lie up to 1.5 s outside. */
function steadyTone(level: number[], a: number, b: number): { t0: number; t1: number } | null {
  const tenth = (k: number) => level.slice(k * 10, k * 10 + 10).reduce((x, y) => x + y, 0) / 10;
  const mid = Math.floor((a + b) * 5), at = tenth(mid);
  let i = mid, j = mid;
  while (i > Math.max(0, a * 10 - 15) && Math.abs(tenth(i - 1) - at) < 1.5) i--;
  while (j < Math.min(b * 10 + 15, Math.floor(level.length / 10)) && Math.abs(tenth(j) - at) < 1.5) j++;
  return j - i >= 15 && j - i > (b - a) * 6 ? { t0: i / 10, t1: j / 10 } : null;
}

/** Pulls the ends in over silence. */
function trim(level: number[], a: number, b: number): { t0: number; t1: number } {
  let i = Math.round(a * 100), j = Math.min(level.length, Math.round(b * 100));
  const own = level.slice(i, j).sort((x, y) => x - y), floor = own[Math.floor(own.length * 0.1)] ?? -100, loud = own[Math.floor(own.length * 0.9)] ?? -100;
  if (loud - floor >= 12) {
    const edge = floor + (loud - floor) * 0.3;
    while (i < j - 10 && level[i] < edge) i++;
    while (j > i + 10 && level[j - 1] < edge) j--;
  }
  return { t0: round3(i / 100), t1: round3(j / 100) };
}

/** Sudden rises in level: each is one hit. */
export function onsets(level: number[], a: number, b: number): { t0: number; t1: number }[] {
  const lo = Math.max(2, Math.round(a * 100)), hi = Math.min(level.length, Math.round(b * 100)), hits: { k: number; rise: number }[] = [];
  for (let k = lo; k < hi; k++) {
    // Compared with the loudest of the previous 50 ms; an attack may take two steps to reach its height.
    const before = Math.max(...level.slice(Math.max(0, k - 6), k - 1)), rise = Math.max(level[k], level[k + 1] ?? -100) - before;
    if (rise < 10 || level[k] - before < 5) continue;
    const last = hits.at(-1);
    if (!last || k - last.k >= 12) hits.push({ k, rise });
  }
  const best = Math.max(0, ...hits.map((h) => h.rise));
  return hits.filter((h) => h.rise >= best * 0.6).map(({ k }) => {
    const peak = Math.max(...level.slice(k, k + 5));
    let e = k + 3;
    while (e < level.length && e - k < 100 && level[e] > peak - 20) e++;
    return { t0: round3(k / 100), t1: round3(e / 100) };
  });
}
