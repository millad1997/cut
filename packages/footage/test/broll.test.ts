import { describe, expect, it } from 'vitest';
import { namedFor } from '../src/broll.ts';
import { findStories } from '../src/stories.ts';
import { analysis, asset, talk } from './helpers.ts';

const lines: [string, string, number?][] = [
  ['s1', 'What was your strangest delivery?'], ['s2', 'I carried a piano up nine floors for the wrong family.'], ['s1', 'What?'], ['s2', 'They tipped me, played it, and closed the door.'],
  ['s2', 'Then the right family called from the street, and the lift was broken.'], ['s2', 'So now I ring twice, even when the door is open.'],
];
const withClips = (...names: string[]) => {
  const m = talk(lines);
  names.forEach((name, i) => { const id = `c${i}`; m.assets[id] = asset(id, { name }); m.analyses[id] = analysis(id, { durationSec: 6 }); });
  return findStories(m).stories.filter((s) => s.shape === 'exchange')[0];
};

describe('clips that show what is said', () => {
  it('reads what a name says, not what a camera wrote', () => {
    const names = (name: string, tags: string[] = []) => [...namedFor({ asset: asset('x', { name, tags }) })].sort();
    expect(names('IMG_2041.mp4')).toEqual([]);
    expect(names('DJI_0042.MP4')).toEqual([]);
    expect(names('B-roll final 3.mov')).toEqual([]);
    expect(names('GrandPiano_wide-02.mov')).toEqual(names('grand piano.mp4'));
    expect(names('IMG_1.mov', ['lift'])).toHaveLength(1);
  });
  it('finds the sentence a clip goes with', () => {
    const s = withClips('piano on stairs.mp4', 'IMG_2042.mp4', 'harbour.mp4', 'Front-Door.mov');
    expect(s.inserts.map((i) => [i.assetId, i.says!.word])).toEqual([['c0', 'piano'], ['c3', 'door']]);
    expect(s.inserts.every((i) => i.change[1] - i.change[0] >= 1.2 && i.change[1] <= 6)).toBe(true);
  });
  it('says that only the name was matched', () => {
    const m = talk(lines); m.assets.c = asset('c', { name: 'piano.mp4' }); m.analyses.c = analysis('c', { durationSec: 6 });
    const f = findStories(m), s = f.stories.find((x) => x.shape === 'exchange')!;
    expect(f.evidence.find((e) => e.id === s.inserts[0].evidenceId)).toMatchObject({ basis: 'attributed', claim: '“piano.mp4” goes with “piano”, going by its name. What it shows was not checked.' });
  });
  it('leaves the ending to whoever says it', () => {
    expect(withClips('broken lift.mp4', 'ring twice.mp4').inserts).toEqual([]);
  });
});
