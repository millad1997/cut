import { AudioClip, captionClips, createProject, CUE_PRESETS, edit, FPS_30, makeSequence, makeTrack, VideoClip, type Project, type Transcript } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { onTimeline } from '../../src/editor/logic/timeline.ts';
import { addWords, correctWord, missingRuns, placeWords, removeWords, wordAt } from '../../src/editor/logic/words.ts';

// Ten words, one per second, each 0.6 s long.
const words = 'zero one two three four five six seven eight nine'.split(' ').map((text, i) => ({ t0: i, t1: i + 0.6, text }));
const tr: Transcript = { id: 't', assetId: 'a', lang: 'en', engine: 'x', words, sentences: [{ id: 's', w0: 0, w1: 10, t0: 0, t1: 9.6, text: words.map((w) => w.text).join(' ') }], speakers: {}, imported: false };
/** Words 2–4 and 7–8 are in the cut. */
function project(): Project {
  const p = createProject('t'), pair = (id: string, start: number, sourceIn: number, duration: number) => {
    const b = { start, duration, assetId: 'a', sourceIn, linkId: id };
    return [VideoClip.parse({ ...b, kind: 'video', id: `${id}v`, box: [10, 10], transform: { x: 0, y: 0 } }), AudioClip.parse({ ...b, kind: 'audio', id: `${id}a` })] as const;
  };
  const a = pair('one', 0, 1.9, 87), b = pair('two', 87, 6.9, 57);
  p.assets.a = { id: 'a', kind: 'video', name: 'Talk', video: { durationSec: 20 }, audio: { durationSec: 20 } } as never;
  p.transcripts.t = JSON.parse(JSON.stringify(tr));
  const heard = [...words.slice(2, 5).map((w) => ({ ...w, t0: w.t0 - 1.9, t1: w.t1 - 1.9 })), ...words.slice(7, 9).map((w) => ({ ...w, t0: 2.9 + w.t0 - 6.9, t1: 2.9 + w.t1 - 6.9 }))];
  p.sequences.s = makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 144, tracks: [makeTrack('visual', 'V', [a[0], b[0]]), makeTrack('caption', 'C', captionClips(heard, FPS_30, CUE_PRESETS.punchy)), makeTrack('audio', 'A', [a[1], b[1]])] });
  return p;
}
const inCut = (p: Project) => placeWords(p.sequences.s, p.transcripts.t).flatMap((s, i) => (s ? [words[i].text] : []));
const subtitles = (p: Project) => p.sequences.s.tracks[1].clips.map((c) => (c.kind === 'caption' ? c.text : '')).join(' | ');

describe('editing by words', () => {
  it('knows which words are in the cut and when', () => {
    const p = project(), spots = placeWords(p.sequences.s, tr);
    expect(inCut(p)).toEqual(['two', 'three', 'four', 'seven', 'eight']);
    expect(spots[3]!.start).toBeCloseTo(33);
    expect(wordAt(spots, 34, 30)).toBe(3);
    expect(missingRuns(spots, [0, 1, 2, 5, 6])).toEqual([[0, 1], [5, 6]]);
  });
  it('takes a word out of picture, sound and subtitles', () => {
    const p = edit(project(), 'x', onTimeline('s', (s) => { removeWords(s, tr, placeWords(s, tr), [3]); }, { ripple: true })).project;
    expect(inCut(p)).toEqual(['two', 'four', 'seven', 'eight']);
    expect(subtitles(p)).not.toContain('three');
    expect(p.sequences.s.tracks[0].clips.map((c) => c.start)).toEqual(p.sequences.s.tracks[2].clips.map((c) => c.start));
  });
  it('brings words back by lengthening the clip they follow', () => {
    const p = edit(project(), 'x', onTimeline('s', (s, d) => { addWords(d, s, tr, [5, 6], 0); }, { ripple: true })).project;
    expect(inCut(p)).toEqual(['two', 'three', 'four', 'five', 'six', 'seven', 'eight']);
    expect(p.sequences.s.tracks[0].clips).toHaveLength(2);
    expect(subtitles(p)).toContain('five');
  });
  it('inserts words that belong before the first clip', () => {
    const p = edit(project(), 'x', onTimeline('s', (s, d) => { addWords(d, s, tr, [0, 0], 50); }, { ripple: true })).project;
    expect(inCut(p)[0]).toBe('zero');
    expect(placeWords(p.sequences.s, tr)[0]!.start).toBeLessThan(5);
  });
  it('corrects a word in the transcript and its subtitle, keeping its time', () => {
    let changed = 0;
    const p = edit(project(), 'x', (d) => { changed = correctWord(d, 't', 3, 'THREE'); }).project;
    expect(changed).toBe(1);
    expect(p.transcripts.t.words[3]).toMatchObject({ text: 'THREE', original: 'three', t0: 3, flags: ['edited'] });
    expect(p.transcripts.t.sentences[0].text).toContain('two THREE four');
    expect(subtitles(p)).toContain('THREE');
  });
});
