/**
 * The ten rhythmic beds. Each style is a chord progression plus a `play` function that writes one bar at a time;
 * bed.ts decides the arrangement (intro, build, break, peak, ending), voices the chords and renders the notes.
 *
 * Steps are sixteenths, 0–15. `bar.on(x)` is true once the arrangement is full enough for a layer: 0.2 is always
 * there, 0.5 arrives with the first section, 0.8 and up only at the peak or at high energy.
 */
import type { InstrumentId } from './voices.ts';

export type Quality = keyof typeof CHORDS;
export const CHORDS = {
  maj: [0, 4, 7], maj7: [0, 4, 7, 11], maj9: [0, 4, 7, 11, 14], add9: [0, 4, 7, 14], six9: [0, 4, 7, 9, 14], sus9: [0, 5, 7, 10, 14], sus4: [0, 5, 7],
  min: [0, 3, 7], m7: [0, 3, 7, 10], m9: [0, 3, 7, 10, 14], madd9: [0, 3, 7, 14], dom7: [0, 4, 7, 10], dom13: [0, 4, 10, 14, 21],
} as const;
/** Semitones from the key note, and the chord built there. */
export type Chord = [offset: number, quality: Quality];

export interface NoteOpts { pan?: number; send?: number; /** Milliseconds late (or early). */ late?: number; to?: number; gain?: number }
export interface Bar {
  index: number; section: 'intro' | 'main' | 'lift' | 'break' | 'peak' | 'turn';
  /** 0 none, 1 last beat, 2 last half bar. */
  fill: 0 | 1 | 2;
  /** First bar of a section. */
  fresh: boolean;
  /** Bass note (MIDI) of this chord and the next. */
  root: number; nextRoot: number;
  /** The chord, voiced close to the previous one. */
  chord: number[];
  on(amount: number): boolean;
  /** Seeded choice that stays the same for the whole bed. */
  pick<T>(id: number, options: T[]): T;
  /** Seeded chance for this bar. */
  chance(id: number, p: number): boolean;
  /** Drum steps: X loud, x normal, o soft, - ghost, . rest. */
  hits(inst: InstrumentId, pattern: string, vel?: number, o?: NoteOpts): void;
  /** One note. `len` is in steps. */
  note(inst: InstrumentId, midi: number, step: number, len: number, vel: number, o?: NoteOpts): void;
  /** Every chord tone, slightly strummed. */
  strum(inst: InstrumentId, step: number, len: number, vel: number, o?: NoteOpts & { up?: number; spread?: number }): void;
  /** Chord tone by index; past the top it continues an octave up. */
  tone(i: number, octave?: number): number;
}
export interface Style {
  id: string; label: string; mood: string; bpm: number;
  /** Semitones above C. */
  key: number; minor: boolean;
  /** How late every second sixteenth is, as a share of a sixteenth. */
  swing: number;
  chords: Chord[][]; turn: Chord; home: Chord;
  /** Lowest note of the chord voicings and of the bass. */
  chordLow: number; bassLow: number;
  /** How far each kick pushes the music down, dB. */
  pump: number;
  room: { decay: number; size: number; damp: number };
  /** Group levels, dB. */
  mix: { drums: number; bass: number; music: number; lead: number };
  /** Brings the finished bed to about -18 LUFS. Measured by test/beds.int.test.ts, which fails when it drifts. */
  trim: number;
  /** Instruments that play the last chord. */
  ending: { chord: InstrumentId; bass: InstrumentId; lead?: InstrumentId; hit: InstrumentId; soft?: InstrumentId };
  play(b: Bar): void;
}

const motif = (b: Bar, inst: InstrumentId, notes: [step: number, tone: number, len: number, vel: number][], o: NoteOpts & { octave?: number } = {}): void => { for (const [s, t, l, v] of notes) b.note(inst, b.tone(t, o.octave ?? 0), s, l, v, o); };

export const STYLES: Style[] = [
  {
    id: 'clear', label: 'Clear', mood: 'Calm and clean. Glass notes over a soft pulse; suits product walkthroughs.', bpm: 92, key: 2, minor: false, swing: 0.1,
    chords: [[[0, 'maj9'], [9, 'm9'], [5, 'maj9'], [7, 'sus9']], [[5, 'maj9'], [7, 'add9'], [9, 'm9'], [0, 'add9']]], turn: [7, 'sus9'], home: [0, 'maj9'],
    chordLow: 57, bassLow: 33, pump: 2, room: { decay: 1.9, size: 1.2, damp: 0.45 }, mix: { drums: 0, bass: -1, music: 0, lead: 4 }, trim: -5.6,
    ending: { chord: 'pad', bass: 'sub', lead: 'glass', hit: 'kickSoft', soft: 'wash' },
    play(b) {
      const arp = b.pick(1, [[0, 2, 4, 3, 1, 4, 2, 3], [0, 3, 2, 4, 3, 5, 2, 1], [4, 2, 0, 3, 1, 2, 4, 5]]);
      const steps = b.pick(2, [[0, 3, 6, 8, 10, 12, 14, 15], [0, 2, 5, 8, 10, 11, 13, 14], [0, 3, 6, 9, 12, 14]]);
      steps.forEach((s, i) => b.note('glass', b.tone(arp[i % arp.length], 0), s, 3, s % 8 === 0 ? 0.85 : 0.5 + 0.2 * (i % 2), { pan: (i % 2 ? 1 : -1) * 0.35 }));
      if (b.on(0.38)) b.strum('pad', 0, 15.5, 0.6, { spread: 0 });
      if (b.on(0.4)) { b.note('sub', b.root, 0, 7, 0.9); b.note('sub', b.chance(4, 0.4) ? b.root + 7 : b.root, 10, 4.5, 0.7); }
      if (b.on(0.4)) b.hits('kickSoft', b.fill ? 'X.........x..x..' : 'X.........x.....');
      if (b.on(0.55)) b.hits('snap', '....x.......x...', 0.8);
      if (b.on(0.5)) b.hits('shaker', b.on(0.85) ? 'o-x-o-x-o-x-o-x-' : 'o.x.o.x.o.x.o.x.', 0.75);
      if (b.on(0.9)) b.hits('tick', b.pick(3, ['...x..x....x..x.', '..x..x....x..x..']), 0.7);
      if (b.section === 'peak' && b.index % 2 === 0) b.note('glass', b.tone(4, 1), 4, 6, 0.45, { pan: 0.1 });
    },
  },
  {
    id: 'pocket', label: 'Pocket', mood: 'Warm and unhurried. Dusty drums and electric piano; suits talking and making.', bpm: 84, key: 5, minor: false, swing: 0.3,
    chords: [[[2, 'm9'], [7, 'dom13'], [0, 'maj9'], [9, 'm9']], [[5, 'maj9'], [4, 'm7'], [2, 'm9'], [7, 'sus9']]], turn: [7, 'sus9'], home: [0, 'maj9'],
    chordLow: 53, bassLow: 33, pump: 1.5, room: { decay: 0.9, size: 0.7, damp: 0.65 }, mix: { drums: 0, bass: -1, music: 1, lead: 1 }, trim: -4.1,
    ending: { chord: 'rhodes', bass: 'round', lead: 'rhodes', hit: 'kickDusty' },
    play(b) {
      b.note('dust', 60, 0, 16, 0.5);
      const comp = b.pick(1, [[[0, 6, 0.7], [7, 2, 0.4], [10, 5, 0.6]], [[0, 9, 0.7], [11, 4, 0.55]], [[0, 5, 0.65], [6, 3, 0.45], [13, 2.5, 0.55]]] as [number, number, number][][]);
      comp.forEach(([s, l, v], i) => b.strum('rhodes', s, l, v, { late: i ? 8 : 0, pan: i % 2 ? 0.12 : -0.08 }));
      if (b.on(0.4)) {
        b.hits('kickDusty', b.pick(2, [['X......-..x.....', 'X..o......x.....'], ['X.....x...x.....', 'X......o..x..-..']])[b.index % 2], 1);
        b.hits('snareDusty', b.fill ? '....X..-....X.ox' : '....X.......X..-', 0.95, { late: 9 });
      }
      if (b.on(0.3)) b.hits('hatSoft', b.on(0.75) ? 'x-o-x-o-x-oxx-o-' : 'x.o.x.o.x.o.x.o.', 0.9, { late: 4 });
      if (b.on(0.45)) {
        b.note('round', b.root, 0, 5, 0.85, { late: 6 }); b.note('round', b.root, 7, 2, 0.5, { late: 6 }); b.note('round', b.root + (b.chance(5, 0.5) ? 12 : 7), 10, 3, 0.7, { late: 6 });
        b.note('round', b.nextRoot + (b.nextRoot > b.root ? -1 : 1), 14, 1.6, 0.55, { late: 6 });
      }
      if (b.on(0.7) && b.index % 2) motif(b, 'rhodes', b.pick(3, [[[6, 4, 2, 0.5], [8, 3, 2, 0.55], [10, 2, 4, 0.5]], [[3, 2, 1, 0.45], [4, 3, 3, 0.55], [8, 5, 1.5, 0.5], [10, 4, 4, 0.45]], [[8, 5, 2, 0.5], [11, 3, 4, 0.5]]]), { octave: 1, pan: 0.3, send: 0.3 });
    },
  },
  {
    id: 'runner', label: 'Runner', mood: 'Bright and driving. Four on the floor with chord stabs; suits launches and fast reveals.', bpm: 122, key: 9, minor: true, swing: 0.08,
    chords: [[[0, 'm9'], [8, 'maj9'], [3, 'maj7'], [10, 'six9']], [[5, 'm9'], [0, 'm7'], [8, 'maj9'], [10, 'add9']]], turn: [10, 'sus9'], home: [0, 'madd9'],
    chordLow: 57, bassLow: 33, pump: 5, room: { decay: 1.1, size: 0.9, damp: 0.5 }, mix: { drums: -1, bass: -2, music: 4, lead: 2 }, trim: -5.2,
    ending: { chord: 'stab', bass: 'round', lead: 'pluck', hit: 'kickPunch', soft: 'wash' },
    play(b) {
      const rhythm = b.pick(1, [[0, 3, 6, 10, 13], [0, 3, 7, 10, 14], [2, 5, 8, 11, 14]]);
      rhythm.forEach((s, i) => b.strum('stab', s, i % 2 ? 1.2 : 1.8, b.on(0.6) ? 0.55 + 0.15 * (i % 2) : 0.42, { spread: 0 }));
      if (b.section === 'break') b.note('round', b.root, 0, 14, 0.6);
      if (b.section !== 'break' && b.on(0.3)) b.hits('kickPunch', b.fill === 2 ? 'X...X...X.......' : 'X...X...X...X...');
      if (b.on(0.55)) b.hits('clap', b.fill ? '....x.......x..o' : '....x.......x...', 0.9);
      b.hits('hatOpen', '..x...x...x...x.', b.on(0.5) ? 0.85 : 0.5);
      if (b.on(0.6)) b.hits('hat', 'o-.oo-.oo-.oo-.o', 0.7);
      if (b.on(0.45)) [2, 3, 6, 7, 10, 11, 14].forEach((s, i) => b.note('round', b.root + (i === 3 || i === 6 ? 12 : 0), s, i % 2 ? 0.9 : 1.2, i % 2 ? 0.6 : 0.85));
      if (b.on(0.8)) motif(b, 'pluck', b.pick(2, [[[0, 4, 2, 0.7], [3, 3, 2, 0.6], [6, 2, 2, 0.65], [10, 3, 3, 0.6]], [[2, 2, 2, 0.6], [4, 3, 2, 0.7], [8, 4, 3, 0.7], [12, 3, 2, 0.6], [14, 2, 2, 0.5]]]), { octave: 1, pan: -0.25 });
      if (b.fill === 2) b.hits('snareCrisp', '........o.o.oxxX', 0.75);
    },
  },
  {
    id: 'skip', label: 'Skip', mood: 'Light on its feet. Two-step drums and organ; suits quick demos with attitude.', bpm: 130, key: 0, minor: true, swing: 0.22,
    chords: [[[0, 'm9'], [8, 'maj9'], [5, 'm9'], [7, 'm7']], [[8, 'maj9'], [10, 'six9'], [0, 'm9'], [0, 'm7']]], turn: [7, 'sus9'], home: [0, 'madd9'],
    chordLow: 55, bassLow: 31, pump: 2.5, room: { decay: 0.8, size: 0.7, damp: 0.55 }, mix: { drums: 0, bass: -1, music: 3, lead: 1 }, trim: -4.5,
    ending: { chord: 'organ', bass: 'sub', lead: 'bell', hit: 'kickPunch', soft: 'wash' },
    play(b) {
      const chops = b.pick(1, [['..x..x....x..x..', 'x..x......x..x..'], ['x..o..x....x....', '..x..x.....x..x.'], ['..x...x..x...x..', '..x...x..x..x...']])[b.index % 2];
      [...chops].forEach((c, s) => { if (c !== '.') b.strum('organ', s, 1.4, c === 'x' ? 0.75 : 0.5, { spread: 0, pan: s % 4 < 2 ? -0.15 : 0.15 }); });
      if (b.section === 'break') b.note('sub', b.root, 0, 14, 0.7);
      if (b.on(0.4)) b.hits('kickPunch', b.pick(2, [['X.........x.....', 'X......o..x.....'], ['X.........x.....', 'X..o......x...o.']])[b.index % 2]);
      if (b.on(0.35)) { b.hits('snareCrisp', b.fill ? '....X..-....X-ox' : '....X..-.-..X...', 0.8); }
      if (b.on(0.6)) b.hits('clap', '....x.......x...', 0.55);
      b.hits('hatSoft', b.on(0.5) ? 'x.xo.ox.x.xo.ox-' : 'x.x...x.x.x...x.', 0.95);
      if (b.on(0.7)) b.hits('rim', b.pick(3, ['...x..x..x....x.', '......x..x.x....']), 0.75);
      if (b.on(0.45)) for (const [s, l, d, v] of b.pick(4, [[[0, 3, 0, 0.95], [3, 2, 0, 0.7], [6, 1.5, 12, 0.6], [10, 3, 0, 0.85], [14, 1.5, 7, 0.6]], [[0, 4, 0, 0.95], [6, 2, 0, 0.7], [8, 1, 12, 0.55], [11, 3, 0, 0.85], [14, 2, -2, 0.6]]] as [number, number, number, number][][])) b.note('sub', b.root + d, s, l, v);
      if (b.on(0.8)) motif(b, 'bell', b.pick(5, [[[2, 4, 3, 0.5], [5, 3, 3, 0.45], [10, 2, 4, 0.5]], [[0, 3, 3, 0.5], [3, 4, 4, 0.5], [11, 5, 4, 0.4]]]), { octave: 1, pan: 0.3 });
    },
  },
  {
    id: 'undercurrent', label: 'Undercurrent', mood: 'Quiet tension. A muted pulse and a low heartbeat; suits documentary and problem-solving.', bpm: 100, key: 4, minor: true, swing: 0,
    chords: [[[0, 'madd9'], [0, 'madd9'], [8, 'maj7'], [10, 'add9']], [[5, 'm9'], [0, 'madd9'], [8, 'maj9'], [7, 'sus4']]], turn: [7, 'sus4'], home: [0, 'madd9'],
    chordLow: 52, bassLow: 28, pump: 0, room: { decay: 2.6, size: 1.6, damp: 0.6 }, mix: { drums: 1, bass: -1, music: 1, lead: 1 }, trim: -4.7,
    ending: { chord: 'padDark', bass: 'sub', lead: 'piano', hit: 'kickHeart', soft: 'tom' },
    play(b) {
      const order = b.pick(1, [[0, 2, 1, 2, 3, 2, 1, 2], [0, 1, 2, 1, 0, 1, 3, 1], [0, 2, 3, 2, 0, 2, 1, 2]]), sixteenths = b.on(0.75);
      for (let s = 0; s < 16; s += sixteenths ? 1 : 2) { const i = sixteenths ? s : s / 2, accent = [0, 3, 6, 8, 11, 14].includes(s) ? 0.8 : 0.42; b.note('pulse', b.tone(order[i % 8]), s, 0.9, accent, { pan: i % 2 ? 0.22 : -0.22 }); }
      if (b.on(0.3)) b.strum('padDark', 0, 15.8, 0.6, { spread: 0 });
      b.hits('kickHeart', b.on(0.5) ? 'X..o....X..o....' : 'X..o............', 1);
      b.hits('tick', b.on(0.6) ? 'x...o...x...o...' : 'x.......x.......', 0.8);
      if (b.on(0.45)) b.note('sub', b.root, 0, 15, 0.75);
      if (b.on(0.6)) motif(b, 'piano', b.pick(2, [[[0, 4, 8, 0.45], [10, 3, 6, 0.4]], [[4, 3, 6, 0.4], [12, 5, 4, 0.45]], [[2, 5, 6, 0.42], [8, 4, 8, 0.4]]]), { octave: 1, pan: 0.15, send: 0.4 });
      if (b.on(0.85)) b.hits('tom', '......o.......x.', 0.8);
      if (b.fill === 2) b.hits('tom', '........o..o..xX', 0.85);
    },
  },
  {
    id: 'handmade', label: 'Handmade', mood: 'Playful and wooden. Marimba, claps and an upright bass; suits people, food and tutorials.', bpm: 108, key: 7, minor: false, swing: 0.14,
    chords: [[[0, 'add9'], [5, 'six9'], [9, 'm7'], [7, 'sus4']], [[5, 'maj7'], [7, 'maj'], [4, 'm7'], [9, 'm7']]], turn: [7, 'dom7'], home: [0, 'six9'],
    chordLow: 59, bassLow: 31, pump: 0, room: { decay: 0.7, size: 0.55, damp: 0.55 }, mix: { drums: 1, bass: 1, music: 0, lead: 0 }, trim: -5.7,
    ending: { chord: 'marimba', bass: 'upright', lead: 'pluck', hit: 'stomp' },
    play(b) {
      const riff = b.pick(1, [[[0, 0, 0.9], [2, 2, 0.6], [3, 3, 0.7], [6, 2, 0.75], [8, 4, 0.85], [11, 3, 0.65], [12, 2, 0.7], [14, 1, 0.6]], [[0, 2, 0.9], [3, 3, 0.7], [4, 2, 0.6], [6, 0, 0.75], [8, 2, 0.8], [10, 4, 0.75], [12, 3, 0.7], [15, 1, 0.55]], [[0, 0, 0.9], [3, 2, 0.75], [6, 3, 0.8], [8, 2, 0.6], [10, 3, 0.7], [11, 4, 0.8], [14, 2, 0.65]]] as [number, number, number][][]);
      for (const [s, t, v] of riff) b.note('marimba', b.tone(t), s, 2, v, { pan: t % 2 ? 0.25 : -0.2 });
      if (b.on(0.75)) for (const [s, t, v] of riff) if (s % 4 === 0) b.note('marimba', b.tone(t, 1), s, 2, v * 0.6, { pan: 0.35 });
      if (b.on(0.35)) { b.note('upright', b.root, 0, 3.5, 0.9); b.note('upright', b.root + 7, 6, 2, 0.65); b.note('upright', b.root, 8, 3.5, 0.8); b.note('upright', b.nextRoot + (b.nextRoot > b.root ? -2 : 2), 14, 1.8, 0.6); }
      if (b.on(0.4)) b.hits('stomp', b.fill ? 'X.....o.X.x...x.' : 'X.....o.X.......');
      b.hits(b.on(0.6) ? 'clap' : 'snap', b.fill ? '....x.......x.xx' : '....x.......x...', 0.8);
      if (b.on(0.5)) b.hits('shaker', 'x-x-x-x-x-x-x-x-', 0.8);
      if (b.on(0.65)) b.note('wood', 79, b.pick(2, [3, 6, 11]), 1, 0.6), b.note('wood', 74, b.pick(3, [10, 13, 14]), 1, 0.55);
      if (b.on(0.7) && b.index % 2) motif(b, 'pluck', [[2, 2, 2, 0.6], [4, 3, 2, 0.65], [7, 4, 3, 0.7], [10, 3, 4, 0.55]], { pan: -0.35 });
    },
  },
  {
    id: 'drift', label: 'Drift', mood: 'Tender and slow. Felt piano with brushes; suits personal stories and long looks.', bpm: 72, key: 3, minor: false, swing: 0.06,
    chords: [[[0, 'add9'], [9, 'm7'], [5, 'maj9'], [7, 'sus4']], [[5, 'maj7'], [7, 'add9'], [4, 'm7'], [9, 'madd9']]], turn: [7, 'sus9'], home: [0, 'add9'],
    chordLow: 55, bassLow: 34, pump: 0, room: { decay: 2.8, size: 1.5, damp: 0.5 }, mix: { drums: 2, bass: 1, music: 0, lead: 0 }, trim: -5.3,
    ending: { chord: 'piano', bass: 'sub', lead: 'piano', hit: 'kickSoft' },
    play(b) {
      const roll = b.pick(1, [[0, 1, 2, 3, 2, 4, 3, 2], [0, 2, 1, 3, 4, 3, 2, 1], [0, 1, 3, 2, 4, 2, 3, 1]]);
      roll.forEach((t, i) => b.note('piano', b.tone(t), i * 2, i === 7 ? 2 : 5, (i % 4 === 0 ? 0.58 : 0.4) * (b.section === 'break' ? 0.85 : 1), { pan: (t - 2) * 0.1, late: i ? 6 : 0 }));
      b.note('piano', b.root + 12, 0, 14, 0.5, { pan: -0.15 });
      if (b.on(0.4)) b.strum('pad', 0, 15.8, 0.6, { spread: 0 });
      if (b.on(0.45)) b.note('sub', b.root, 0, 14, 0.7);
      if (b.on(0.45)) b.hits('kickSoft', b.fill ? 'X.........o..o..' : 'X.........o.....', 0.85);
      if (b.on(0.5)) b.hits('brush', '........x.......', 0.95, { late: 8 });
      if (b.on(0.6)) b.hits('shaker', '-.o.-.o.-.o.-.o.', 0.7);
      if (b.on(0.65)) motif(b, 'piano', b.pick(2, [[[4, 4, 4, 0.55], [7, 5, 3, 0.5], [10, 4, 6, 0.55]], [[2, 5, 6, 0.55], [8, 4, 3, 0.5], [11, 3, 5, 0.5]], [[0, 4, 6, 0.55], [6, 3, 4, 0.5], [12, 5, 4, 0.5]]]), { octave: 1, pan: 0.12, send: 0.4 });
    },
  },
  {
    id: 'circuit', label: 'Circuit', mood: 'Neon and precise. Octave bass and an arpeggio; suits software and night scenes.', bpm: 116, key: 6, minor: true, swing: 0,
    chords: [[[0, 'madd9'], [8, 'maj7'], [3, 'add9'], [10, 'add9']], [[8, 'maj7'], [10, 'add9'], [0, 'madd9'], [3, 'maj7']]], turn: [7, 'sus4'], home: [0, 'madd9'],
    chordLow: 54, bassLow: 30, pump: 3.5, room: { decay: 1.7, size: 1.3, damp: 0.4 }, mix: { drums: -1, bass: -1, music: 1, lead: 1 }, trim: -5.8,
    ending: { chord: 'pad', bass: 'sawBass', lead: 'arp', hit: 'kickPunch', soft: 'wash' },
    play(b) {
      const order = b.pick(1, [[0, 1, 2, 3, 4, 3, 2, 1], [0, 2, 4, 2, 1, 3, 4, 3], [4, 3, 2, 1, 0, 1, 2, 3]]), full = b.on(0.5);
      for (let s = 0; s < 16; s += full ? 1 : 2) b.note('arp', b.tone(order[(full ? s : s / 2) % 8]), s, 0.8, (s % 4 === 0 ? 0.8 : 0.5) * (full ? 1 : 0.8), { pan: s % 2 ? 0.45 : -0.45 });
      if (b.on(0.35)) b.strum('pad', 0, 15.8, 0.7, { spread: 0 });
      if (b.on(0.4)) for (let s = 0; s < 16; s += 2) b.note('sawBass', b.root + (s % 4 === 2 ? 12 : 0), s, 1.5, s % 8 === 0 ? 0.9 : 0.65);
      if (b.on(0.4)) b.hits('kickPunch', b.pick(2, ['X.....x.X.......', 'X.......X.x.....', 'X...X...X...X...']));
      if (b.on(0.5)) b.hits('snareGated', b.fill === 2 ? '....X.....x.xxXX' : '....X.......X...', 0.9);
      if (b.on(0.45)) b.hits('hat', b.on(0.8) ? 'x---x---x---x---' : 'x.o.x.o.x.o.x.o.', 0.8);
      if (b.section === 'peak') motif(b, 'bell', b.pick(3, [[[0, 4, 6, 0.6], [6, 3, 4, 0.5], [10, 5, 6, 0.55]], [[2, 3, 4, 0.55], [8, 4, 8, 0.6]]]), { octave: 1, pan: -0.1, send: 0.4 });
    },
  },
  {
    id: 'afterdark', label: 'After dark', mood: 'Heavy and sparse. Half-time drums and a sliding low end; suits reveals and swagger.', bpm: 140, key: 10, minor: true, swing: 0,
    chords: [[[0, 'min'], [0, 'min'], [8, 'maj7'], [7, 'min']], [[5, 'min'], [0, 'min'], [8, 'maj'], [7, 'dom7']]], turn: [7, 'dom7'], home: [0, 'madd9'],
    chordLow: 53, bassLow: 28, pump: 2, room: { decay: 1.8, size: 1.3, damp: 0.5 }, mix: { drums: 0, bass: -3, music: 2, lead: 1 }, trim: -5.8,
    ending: { chord: 'padDark', bass: 'slide', lead: 'bell', hit: 'kickPunch', soft: 'wash' },
    play(b) {
      const tune = b.pick(1, [[[[0, 2, 3, 0.7], [3, 1, 3, 0.55], [6, 0, 4, 0.6], [12, 3, 3, 0.55]], [[0, 2, 3, 0.7], [3, 4, 3, 0.6], [8, 1, 6, 0.6]]], [[[0, 0, 4, 0.65], [4, 2, 2, 0.55], [6, 3, 5, 0.65], [14, 2, 2, 0.5]], [[0, 4, 4, 0.7], [6, 3, 2, 0.55], [8, 2, 6, 0.6]]]] as [number, number, number, number][][][]);
      motif(b, 'bell', tune[b.index % 2], { octave: 1, pan: b.index % 2 ? 0.18 : -0.18 });
      if (b.on(0.3)) b.strum('padDark', 0, 15.8, 0.6, { spread: 0 });
      const low = b.pick(2, [['X......x..x.....', 'X.....x....x..o.'], ['X..x......x.....', 'X.........x..x..']])[b.index % 2];
      if (b.on(0.4)) {
        b.hits('kickPunch', low);
        const at = [...low].flatMap((c, s) => (c === '.' ? [] : [s]));
        at.forEach((s, i) => b.note('slide', b.root, s, Math.min(7, (at[i + 1] ?? 16) - s) * 0.95, i ? 0.7 : 0.95, i === at.length - 1 && b.chance(3, 0.6) ? { to: b.root + (b.nextRoot === b.root ? 12 : b.nextRoot - b.root) } : {}));
        b.hits('clap', '........X.......', 0.8); b.hits('snareTight', '........X.......', 0.85);
      }
      if (b.on(0.5)) {
        // Every second bar one pair of hats breaks into a fast roll.
        const roll = b.pick(4, [{ at: 6, every: 1 / 2 }, { at: 12, every: 1 / 3 }, { at: 14, every: 1 / 2 }]), rolling = b.on(0.6) && b.index % 2 === 1;
        for (let s = 0; s < 16; s += 2) if (!rolling || s !== roll.at) b.note('hat', 60, s, 1, s % 4 ? 0.5 : 0.75);
        if (rolling) for (let i = 0; i * roll.every < 1.99; i++) b.note('hat', 60, roll.at + i * roll.every, 0.3, 0.35 + 0.1 * (i % 3), { pan: 0.1 + i * 0.06 });
        b.hits('hatOpen', b.index % 2 ? '..........o.....' : '...............-', 0.8);
      }
      if (b.fill === 2) b.hits('snareTight', '............o.xX', 0.7);
      if (b.on(0.85)) b.hits('rim', '...o..o......o..', 0.8);
    },
  },
  {
    id: 'sunline', label: 'Sunline', mood: 'Loose and warm. Afrobeats rhythm with plucked guitar; suits travel, movement and joy.', bpm: 104, key: 2, minor: false, swing: 0.12,
    chords: [[[5, 'maj9'], [7, 'add9'], [4, 'm7'], [9, 'm7']], [[2, 'm9'], [7, 'sus9'], [0, 'maj9'], [9, 'm7']]], turn: [7, 'sus9'], home: [0, 'maj9'],
    chordLow: 57, bassLow: 33, pump: 2, room: { decay: 1.1, size: 0.9, damp: 0.5 }, mix: { drums: 0, bass: 0, music: 1, lead: 1 }, trim: -4.8,
    ending: { chord: 'rhodes', bass: 'log', lead: 'pluck', hit: 'kickSoft', soft: 'wash' },
    play(b) {
      const riff = b.pick(1, [[[0, 2, 0.75], [2, 3, 0.6], [3, 4, 0.7], [6, 3, 0.7], [8, 2, 0.6], [11, 4, 0.75], [14, 3, 0.6]], [[0, 4, 0.75], [3, 3, 0.7], [6, 2, 0.7], [7, 3, 0.5], [10, 4, 0.7], [12, 5, 0.65], [14, 3, 0.55]], [[2, 2, 0.6], [3, 3, 0.7], [6, 4, 0.75], [10, 3, 0.65], [11, 2, 0.6], [14, 4, 0.7]]] as [number, number, number][][]);
      for (const [s, t, v] of riff) b.note('pluck', b.tone(t), s, 2.4, v, { pan: -0.28 });
      if (b.on(0.75)) for (const [s, t, v] of riff) if (s >= 6) b.note('pluck', b.tone(t + 2), s, 2, v * 0.6, { pan: 0.42 });
      b.hits('shaker', b.on(0.45) ? 'x--x--x-x--x--x-' : 'x..x..x.x..x..x.', 0.85);
      if (b.on(0.35)) b.hits('kickSoft', b.fill ? 'X...o.o.X...x.x.' : 'X...o.o.X...o.o.');
      if (b.on(0.45)) b.hits('rim', '...x..x....x..x.', 0.95);
      if (b.on(0.45)) for (const [s, d, v] of b.pick(2, [[[0, 0, 0.8], [3, 0, 0.65], [6, 7, 0.75], [8, 0, 0.8], [11, 12, 0.6], [14, 7, 0.65]], [[0, 0, 0.8], [6, 0, 0.75], [7, 12, 0.5], [10, 7, 0.7], [14, 0, 0.7]]] as [number, number, number][][])) b.note('log', b.root + d, s, 2, v);
      if (b.on(0.4)) { b.strum('rhodes', 0, 5, 0.45); b.strum('rhodes', 6, 7, 0.4); }
      if (b.on(0.65)) { b.hits('conga', '..o..x....o..x..', 0.75); b.hits('bongo', b.fill ? '.......o.o.xx.xx' : '.......o.......o', 0.7); }
      if (b.section === 'peak' && b.index % 2) motif(b, 'bell', [[4, 4, 4, 0.45], [8, 3, 4, 0.4], [11, 2, 5, 0.4]], { octave: 1, pan: 0.2 });
    },
  },
];
