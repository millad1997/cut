import { expect, test } from 'vitest';
import { activateOpening, applyChange, createProject, disclosureOf, edit, flattenAudio, flattenCaptions, makeSequence, makeTrack, type Asset, type AudioClip, type CaptionClip, type Cut, type Project, type TimedWord } from '@cut/core';
import { fitLines, inOnePiece, placeVoice, scriptOf, wordsByLine, type Piece } from '../src/pipelines/voiceover.ts';
import { plan } from './helpers.ts';

const cap = (id: string, start: number, duration: number, text: string): CaptionClip => ({ id, kind: 'caption', name: '', start, duration, locked: false, enabled: true, text, words: [] });
const voice = (id: string, start: number, duration: number, assetId: string, sourceIn = 0): AudioClip => ({ id, kind: 'audio', name: '', start, duration, locked: false, enabled: true, assetId, sourceIn, speed: 1, clean: false, channel: 'both', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [] });
const sound = (id: string, origin: Asset['origin']): Asset => ({ id, kind: 'audio', name: id, origin, file: { path: `media/${id}.wav`, scope: 'project' }, derived: {}, offline: false, rights: { provenance: 't', allowed: {} }, tags: [], testAsset: false, meta: {}, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 20, startSec: 0 } });
/** Words of equal length, spoken one after the other from a given second, with pauses where a number stands. */
const speak = (from: number, ...parts: (string | number)[]): TimedWord[] => { const out: TimedWord[] = []; let t = from; for (const p of parts) if (typeof p === 'number') t += p; else for (const text of p.split(' ')) { out.push({ text, t0: t, t1: t + 0.3 }); t += 0.34; } return out; };

/** A narrated cut: a hook in each of two openings of one second, and two lines in a body of three. */
function narrated(): { p: Project; cut: Cut } {
  const p = createProject('Test'), { cut, sequences } = plan('idea', 'tiktok');
  for (const s of sequences) p.sequences[s.id] = s;
  const [main, a, b] = sequences;
  p.assets.nar = sound('nar', 'narration'); p.assets.film = { ...sound('film', 'import') };
  a.tracks.push(makeTrack('audio', 'Voice', [voice('va', 0, 28, 'nar')]), makeTrack('caption', 'Subtitle file only', [cap('ca', 0, 28, 'Six friends. One weekend.')], { burnIn: false, lang: 'en' }));
  b.tracks.push(makeTrack('audio', 'Voice', [voice('vb', 0, 28, 'nar', 3)]));
  main.tracks.push(makeTrack('audio', 'Voice', [voice('v1', 36, 20, 'nar', 6), voice('v2', 80, 25, 'nar', 8)]), makeTrack('caption', 'Subtitle file only', [cap('c1', 36, 20, 'Two left.'), cap('c2', 80, 25, 'Then Sam taps in.')], { burnIn: false, lang: 'en' }));
  p.cuts.push(cut);
  cut.post.disclosure = 'The narration is a computer-generated voice. Turn on the platform’s AI label if its rules ask for it. Gifted.';
  cut.direction.sound = 'The taps climb in pitch. Narration. Says the premise in the first second while the picture is already moving. Original music.';
  return { p, cut };
}

test('the script of a cut is its narration, opening included, in order', () => {
  const { p, cut } = narrated();
  expect(scriptOf(p, cut.sequenceId).map((l) => [l.text, l.from, l.spoken])).toEqual([['Six friends. One weekend.', 0, true], ['Two left.', 36, true], ['Then Sam taps in.', 80, true]]);
});
test('captions in the picture become sentences again, and a cut without a voice offers the words on screen', () => {
  const { p, cut } = narrated(), main = p.sequences[cut.sequenceId];
  main.tracks = [main.tracks[0], makeTrack('caption', 'Captions', [cap('x', 40, 10, '[hum] It was one'), cap('y', 50, 10, 'loose screw.'), cap('w', 61, 1, '[laughs]'), cap('z', 62, 9, 'Really')], { burnIn: true, lang: 'en' })];
  expect(scriptOf(p, cut.sequenceId).map((l) => l.text)).toEqual(['Six friends. One weekend.', 'It was one loose screw.', 'Really']);
  for (const s of Object.values(p.sequences)) s.tracks = s.tracks.filter((t) => t.kind === 'visual');
  main.tracks[0].clips.push({ ...main.tracks[0].clips[1], id: 'last', start: 60, duration: 30, text: 'Then Sam answered.' } as never);
  const shown = scriptOf(p, cut.sequenceId);
  expect(shown.map((l) => l.text)).toEqual(['First', 'Then Sam answered.']); // “body” is a fragment
  expect(shown.every((l) => !l.spoken)).toBe(true);
});

test('every word goes to its line, also when a line was misheard or a number is said aloud', () => {
  const lines = ['Six friends. One weekend.', 'Two left.', 'Feb 6–7.', 'Okay, who is booking it?'];
  const words = speak(0, 'six friends one weekend', 0.8, 'to left', 0.9, 'the sixth to seventh', 0.7, 'okay who is booking it');
  const { owner, agreement } = wordsByLine(lines, words);
  expect(owner).toEqual([0, 0, 0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3]);
  expect(agreement).toBeGreaterThan(0.6);
  expect(wordsByLine(lines, speak(0, 'nothing here belongs anywhere near that')).agreement).toBeLessThan(0.3);
});

test('each line starts where the narration had it, and a slow line pushes the next one back', () => {
  const { p, cut } = narrated(), script = scriptOf(p, cut.sequenceId);
  const quick = fitLines(script, speak(0.5, 'six friends one weekend', 1, 'two left', 1, 'then sam taps in'), 30);
  expect(quick.pieces.map((x) => x.at)).toEqual([0, 50, 80]); // the hook takes 1.6 s, so “Two left” waits for it and two frames more
  expect(quick.late).toBe(1);
  expect(quick.agreement).toBeGreaterThan(0.95);
  const [first] = quick.pieces;
  expect(first.t0).toBeCloseTo(0.42); expect(first.words.map((w) => w.text)).toEqual(['Six', 'friends.', 'One', 'weekend.']);
});

test('the subtitles keep the script’s spelling where it was said, and what was heard where it was not', () => {
  const line = (text: string) => [{ id: 'l', text, from: 0, to: 30, spoken: true }], words = (text: string, ...heard: string[]) => fitLines(line(text), speak(0, ...heard), 30).pieces[0].words.map((w) => w.text).join(' ');
  expect(words('One.', 'one')).toBe('One.');
  expect(words('Commonday finds it.', 'common day finds it')).toBe('Commonday finds it.');
  expect(words('Feb 6–7.', 'february sixth to seventh,')).toBe('Feb 6–7.');
  expect(words('Okay, who is booking it?', 'tell me which week,')).toBe('Tell me which week.');
});

test('a take recorded while watching stays in step with the picture', () => {
  const { p, cut } = narrated(), words = speak(3.5, 'six friends one weekend', 0.4, 'two left');
  const [piece] = inOnePiece(scriptOf(p, cut.sequenceId), words, 9, 3, 30).pieces;
  expect(piece.t0).toBeCloseTo(3.35); expect(piece.at).toBe(11); // half a second into the film, less a breath
  expect(inOnePiece(scriptOf(p, cut.sequenceId), speak(0, 'I tried to plan it and', 0.5, 'it took three weeks'), 9, 0, 30).pieces[0].words.map((w) => w.text).join(' ')).toBe('I tried to plan it and it took three weeks');
  expect(inOnePiece([], [], 4, 0, 30).pieces).toEqual([{ t0: 0, t1: 4, at: 0, words: [] }]);
});

test('the voice replaces the narration in one undoable change, crosses the handoff without a gap, and the subtitles follow', () => {
  const { p, cut } = narrated(), before = structuredClone(p), mine = sound('mine', 'voiceover');
  const pieces: Piece[] = [{ t0: 1, t1: 2.5, at: 0, words: speak(1, 'six friends one weekend') }, { t0: 3, t1: 3.7, at: 60, words: speak(3, 'two left') }];
  let notes: string[] = [];
  const { project: q, change } = edit(p, 'Use your voice', (d) => { const r = placeVoice(d, { cutId: cut.id, asset: mine, transcript: null, pieces, gain: 3.5, original: 'keep' }); notes = r.notes; expect(r.removed).toBe(3); expect(r.spill).toBe(0); });
  const heard = flattenAudio(q, cut.sequenceId).map((a) => ({ asset: (a.clip as AudioClip).assetId, from: a.from, to: a.to, at: (a.clip as AudioClip).sourceIn }));
  expect(heard.sort((a, b) => a.from - b.from)).toEqual([{ asset: 'mine', from: 0, to: 30, at: 1 }, { asset: 'mine', from: 30, to: 45, at: 2 }, { asset: 'mine', from: 60, to: 81, at: 3 }]);
  const cues = flattenCaptions(q, cut.sequenceId);
  expect(cues.map((c) => c.clip.text).join(' ')).toBe('six friends one weekend two left'); // as handed over
  cues.forEach((c, i) => { if (cues[i + 1]) expect(c.to).toBeLessThanOrEqual(cues[i + 1].from); });
  const next = q.cuts[0], other = q.sequences[q.sequences[cut.sequenceId].openings!.variants[1].sequenceId];
  expect(next.direction.voice).toBe('voiceover'); expect(next.direction.sound).toBe('Your own voice. The taps climb in pitch. Original music.');
  expect(other).toEqual(before.sequences[other.id]); // the opening that is switched off keeps its own line, and the user is told
  expect(notes.join(' ')).toMatch(/other opening still sounds as before/);
  expect(next.post.disclosure).toBe('Gifted.');
  expect(applyChange(q, change.inverse)).toEqual(before);
});
test('once your voice is in, nothing on the card still speaks of the narrator, and an opening that kept it is disclosed by itself', () => {
  const { p, cut } = narrated(), own = 'Segoe UI is not installed in CUT.';
  cut.warnings = [own, 'You asked for your own voice. This cut uses narration until you record it for this cut.', 'These clips have no sound of their own. The music is made by CUT and nothing you hear was recorded.'];
  expect(disclosureOf(p, cut).text).toBe('Gifted. Voice: computer-generated.');
  placeVoice(p, { cutId: cut.id, asset: sound('mine', 'voiceover'), transcript: null, pieces: [{ t0: 0, t1: 2, at: 0, words: [] }], gain: 0, original: 'keep' });
  expect(cut.warnings).toEqual([own, 'These clips have no sound of their own. The music is made by CUT and the voice is yours.']);
  expect(disclosureOf(p, cut).text).toBe('Gifted.');
  activateOpening(p, cut.sequenceId, 'b');
  expect(disclosureOf(p, cut).text).toBe('Gifted. Voice: computer-generated.');
});
test('recording again replaces the first take, and speech past the end is reported', () => {
  const { p, cut } = narrated();
  placeVoice(p, { cutId: cut.id, asset: sound('one', 'voiceover'), transcript: null, pieces: [{ t0: 0, t1: 1, at: 40, words: [] }], gain: 0, original: 'keep' });
  const r = placeVoice(p, { cutId: cut.id, asset: sound('two', 'voiceover'), transcript: null, pieces: [{ t0: 0, t1: 3, at: 60, words: [] }], gain: 0, original: 'keep' });
  expect(flattenAudio(p, cut.sequenceId).map((a) => (a.clip as AudioClip).assetId)).toEqual(['two']);
  expect(r.spill).toBeCloseTo(1); expect(flattenAudio(p, cut.sequenceId)[0].to).toBe(120);
});
test('over real speech, the original is lowered or left out as asked, and its captions stay while it leads', () => {
  const build = () => { const { p, cut } = narrated(), main = p.sequences[cut.sequenceId]; for (const s of Object.values(p.sequences)) for (const t of s.tracks) for (const c of t.clips) if (c.kind === 'audio') c.assetId = 'film'; return { p, cut, main }; };
  const pieces: Piece[] = [{ t0: 0, t1: 1, at: 40, words: speak(0, 'hello there') }];
  const low = build(), lowered = placeVoice(low.p, { cutId: low.cut.id, asset: sound('m', 'voiceover'), transcript: null, pieces, gain: 0, original: 'lower' });
  expect(lowered.subtitles).toBe('there');
  expect(low.main.tracks.find((t) => t.name === 'Voice')!.clips.map((c) => (c as AudioClip).gain)).toEqual([-14, -14]);
  // The voice covers the first line of the body, so only that one gives way.
  expect(flattenCaptions(low.p, low.cut.sequenceId).map((c) => c.clip.text)).toEqual(['Six friends. One weekend.', 'hello there', 'Then Sam taps in.']);
  const keep = build(), kept = placeVoice(keep.p, { cutId: keep.cut.id, asset: sound('m', 'voiceover'), transcript: null, pieces, gain: 0, original: 'keep' });
  expect([kept.subtitles, flattenCaptions(keep.p, keep.cut.sequenceId).map((c) => c.clip.text).includes('Two left.')]).toEqual(['none', true]);
  const off = build(); placeVoice(off.p, { cutId: off.cut.id, asset: sound('m', 'voiceover'), transcript: null, pieces, gain: 0, original: 'off' });
  expect(flattenAudio(off.p, off.cut.sequenceId)).toHaveLength(1);
  expect(flattenCaptions(off.p, off.cut.sequenceId).map((c) => c.clip.text)).toEqual(['hello there']);
});
