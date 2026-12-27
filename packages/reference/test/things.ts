/** Hand-made measurements and cuts for tests that need no video. */
import { Capture, createProject, openProject, type Asset, type Cut, type Evidence, type Project } from '@cut/core';
import { assembleOpenings, CutBuilder, getLook } from '@cut/director';
import { share, spread } from '../src/stats.ts';
import { JOINS, Measurement, type Backing, type Join } from '../src/types.ts';

export interface Wish { shots?: number[]; size?: number; caps?: boolean; backing?: Backing; words?: number; y?: number; stem?: number; tone?: [number, number, number, number]; still?: number; push?: number; rate?: number; held?: number; shake?: number; joins?: Partial<Record<Join, number>>; face?: number; music?: number; bpm?: number | null; effects?: number | null; range?: number; captions?: boolean; sound?: boolean }
export function measurement(w: Wish = {}): Measurement {
  const shots = w.shots ?? [0.8, 0.9, 1, 1, 1.1, 1.2, 0.7, 1, 0.9, 1.4, 1, 1.1], size = w.size ?? 96, tone = w.tone ?? [0.45, 0.75, 0.3, 0.1], joins: Partial<Record<Join, number>> = { cut: 10, ...w.joins }, n = Object.values(joins).reduce((a, b) => a + b, 0), some = (v: number, by = 0.05) => spread(Array.from({ length: 10 }, (_, i) => v * (1 + (i - 4.5) * by * 0.2)));
  return Measurement.parse({
    version: 1, seconds: 14, measured: 14, width: 1080, height: 1920, fps: 30,
    rhythm: { certainty: 'good', notes: [], data: { shots: spread(shots), cutsPerMinute: 50, first: shots[0], beats: w.bpm ? { bpm: w.bpm, on: share(9, 11), chance: 0.3 } : null, speech: null } },
    captions: w.captions === false ? { certainty: 'none', notes: [], data: null } : { certainty: 'good', notes: [], data: { shown: 0.9, cues: 14, size: some(size), y: some(w.y ?? 0.6, 0.01), align: 'center', lineChars: some(12), words: some(w.words ?? 2), lines: some(1, 0), hold: some(0.8), wordsPerSec: 2.4, caps: share(w.caps ? 14 : 0, 14), stem: some(w.stem ?? 0.17), weight: 'heavy', backing: { box: 0, outline: 0, plain: 0, bare: 0, [w.backing ?? 'outline']: 1 }, color: '#ffffff', boxColor: w.backing === 'box' ? '#101010' : null, titles: null } },
    camera: { certainty: 'good', notes: [], data: { still: w.still ?? 0.6, push: w.push ?? 0.3, pan: 0, handheld: w.held ?? 0.1, unclear: 0, shots: 12, pushRate: spread([w.rate ?? 3]), panRate: null, shake: spread([0.1, 0.1, w.shake ?? 3, w.shake ?? 3]) } },
    colour: { certainty: 'good', notes: [], data: { brightness: some(tone[0]), contrast: some(tone[1]), saturation: some(tone[2]), warmth: some(tone[3]), blacks: 0.05, whites: 0.9, palette: [{ hex: '#aa3322', share: 0.6 }] } },
    transitions: { certainty: 'good', notes: [], data: { n, counts: Object.fromEntries(JOINS.map((k) => [k, joins[k] ?? 0])), seconds: n > (joins.cut ?? 0) ? spread([0.4]) : null } },
    framing: w.face ? { certainty: 'good', notes: [], data: { basis: 'faces', seen: share(20, 24), size: some(w.face), x: some(0.5), y: some(0.35), headroom: some(0.1), people: 1 } } : { certainty: 'none', notes: [], data: null },
    sound: w.sound === false ? { certainty: 'none', notes: [], data: null } : { certainty: 'good', notes: [], data: { lufs: -14, range: w.range ?? 3, peak: -1, silence: 0, speech: 0.5, music: w.music ?? 1, bpm: w.bpm === undefined ? 128 : w.bpm, pulse: 0.9, effects: w.effects === undefined ? 20 : w.effects } },
  });
}
export const FAST = (): Measurement => measurement({ caps: true, joins: { whip: 3 }, bpm: 128 });
export const SLOW = (): Measurement => measurement({ shots: [4, 5, 5.5, 6, 4.5, 5, 7, 4.8, 5.2, 6.1, 4.4, 5], size: 56, backing: 'box', words: 9, y: 0.75, stem: 0.11, tone: [0.36, 0.55, 0.07, -0.05], still: 0.2, push: 0.3, held: 0.5, shake: 4, joins: { cut: 6, dissolve: 6 }, face: 0.45, music: 0, bpm: null, effects: 1, range: 12 });

const video = (id: string, sec = 60): Asset => ({ id, kind: 'video', name: `${id}.mp4`, origin: 'import', file: { path: `/nowhere/${id}.mp4`, scope: 'original' }, video: { width: 3840, height: 2160, rotation: 0, durationSec: sec, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: sec, startSec: 0 }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {} });
const SAID = 'We opened the panel. The fuse looked fine, so we kept looking for something else. Then the lamp came on by itself. Nobody had touched the switch at all. It was the bulb the whole time, and we had laughed about it earlier.'.split(' ');

/** A footage cut and a website cut, each with a payoff, captions or labels, music and two openings. */
export function project(): Project {
  const p = createProject('Test', {}, 'prj_test');
  p.assets = { a: video('a'), b: video('b') };
  p.sites = [{ url: 'http://localhost', title: 'Pick', productName: 'Commonday', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01' }];
  p.captures = { cap: Capture.parse({ id: 'cap', name: 'Pick', url: 'http://localhost', finalUrl: 'http://localhost', capturedAt: '2026-01-01', viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: 'a.png', hash: 'a' }], durationSec: 12, events: [{ t: 1, type: 'tap', point: [180, 300], rect: [120, 280, 120, 40] }, { t: 5, type: 'tap', point: [180, 360], rect: [120, 340, 120, 40] }], anchors: [], fingerprint: { text: '', dom: '', style: '' } }) };
  const ev = (id: string, source: Evidence['source'], studio: Evidence['studio']): Evidence => ({ id, studio, kind: 'state', roles: ['payoff'], claim: 'It works.', basis: 'observed', source, strength: 0.8, context: [], data: {} });
  p.evidence = { e1: ev('e1', { assetId: 'a', t0: 12, t1: 16 }, 'footage'), e2: ev('e2', { captureId: 'cap', t0: 6, rect: [100, 420, 180, 60] }, 'website') };
  const cut = (id: string, look: string, destination: Cut['destination'], draw: (b: CutBuilder) => void): void => {
    const b = new CutBuilder({ project: p, name: id, scope: id, look: getLook(look), destination });
    b.openingUntil(2);
    draw(b);
    const made = assembleOpenings({ main: b, openings: ['One', 'Two'].map((label) => ({ label, hypothesis: 'It holds attention longer.', build: (o: CutBuilder, sec: number) => { if (id === 'film') o.videoClip('b', { from: label === 'One' ? 1 : 20, to: (label === 'One' ? 1 : 20) + sec, sound: 'none' }); else o.captureClip('cap', { from: 0, to: sec, view: [195, 300, 390] }); o.hook(`${label}: why did the lamp come on?`, { to: sec }); } })) });
    for (const s of made.sequences) p.sequences[s.id] = s;
    p.cuts.push({ id: `cut_${id}`, ideaId: 'idea1', destination, sequenceId: made.main.id, name: id, look, direction: { opening: 'o', shots: 's', sound: 'x', text: 't', ending: 'e', voice: 'source' }, post: { caption: '', title: '', searchPhrases: [], hashtags: [] }, covers: [], testPlan: [], promise: b.promise, warnings: [], approved: true, createdAt: '2026-01-01T00:00:00Z' });
  };
  cut('film', 'creator', 'tiktok', (b) => {
    const one = b.videoClip('a', { from: 5, to: 12, beat: 'setup' });
    b.captionsFromWords(SAID.slice(0, 18).map((text, i) => ({ text, t0: 2.1 + i * 0.36, t1: 2.4 + i * 0.36 })));
    const two = b.videoClip('a', { from: 12, to: 16, beat: 'payoff', evidenceId: 'e1' });
    b.videoClip('b', { from: 30, to: 35, beat: 'reaction' });
    b.captionsFromWords(SAID.slice(18).map((text, i) => ({ text, t0: 9.1 + i * 0.34, t1: 9.4 + i * 0.34 })));
    b.payoff({ at: b.sec(two.picture.start) + 1, text: 'The lamp comes on', evidenceId: 'e1' });
    b.label('Still the bulb', { at: 13, to: 16 });
    b.bed(); b.accent('hook', 3); void one;
  });
  cut('site', 'premium-minimal', 'reels', (b) => {
    b.captureClip('cap', { from: 0, to: 5, view: [195, 330, 300], beat: 'choose' });
    b.captureClip('cap', { from: 5, to: 9, view: [195, 440, 260], evidenceId: 'e2', beat: 'payoff' });
    b.payoff({ at: 8.4, text: 'One date is left', evidenceId: 'e2' });
    b.hook('Pick a date', { at: 2, to: 5 }); b.label('Commonday', { at: 8, to: 11 });
    b.bed();
  });
  p.ideas = [];
  return openProject(JSON.parse(JSON.stringify(p)));
}
