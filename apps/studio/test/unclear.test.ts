import { expect, test } from 'vitest';
import { Cut, createProject, makeSequence, makeTrack, type CaptionClip, type Clip } from '@cut/core';
import { fillGap, gapsIn } from '../src/project/unclear.ts';

const cap = (id: string, start: number, text: string): CaptionClip => ({ id, kind: 'caption', name: '', start, duration: 40, locked: false, enabled: true, text, words: text.split(' ').map((w, i) => ({ text: w, f0: i * 8, f1: i * 8 + 7 })) });
test('one answer fills the word in everywhere the sentence appears, and leaves the timing alone', () => {
  const p = createProject('t'), size = { width: 1080, height: 1920 };
  for (const id of ['a', 'b']) p.sequences[id] = makeSequence({ id, name: id, ...size, duration: 60, role: 'opening', tracks: [makeTrack('caption', 'S', [cap(`${id}1`, 0, 'So I sent forty [unclear].')])] });
  const open = { id: 'o', kind: 'sequence', name: '', sequenceId: 'a', sourceIn: 0, start: 0, duration: 60, box: [1080, 1920], locked: false, enabled: true, transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] } as Clip;
  p.sequences.m = { ...makeSequence({ id: 'm', name: 'm', ...size, duration: 200, tracks: [makeTrack('visual', 'V', [open]), makeTrack('caption', 'S', [cap('m1', 90, 'So I sent forty [unclear].'), cap('m2', 140, 'Ask [name] about it')])] }), openings: { handoff: 60, clipId: 'o', active: 'a', variants: [{ id: 'a', label: 'A', hypothesis: '', sequenceId: 'a' }, { id: 'b', label: 'B', hypothesis: '', sequenceId: 'b' }] } };
  const cut = Cut.parse({ id: 'c', ideaId: 'i', destination: 'reels', sequenceId: 'm', name: 'x', look: 'l', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'source' }, post: { caption: '' }, createdAt: '' });
  p.cuts.push(cut);
  expect(gapsIn(p, cut).map((g) => [g.kind, g.at])).toEqual([['unclear', 0], ['name', 140 / 30]]);
  fillGap(p, cut, gapsIn(p, cut)[0], ' croissants ');
  for (const [s, id] of [['a', 'a1'], ['b', 'b1'], ['m', 'm1']]) {
    const c = p.sequences[s].tracks.flatMap((t) => t.clips).find((x) => x.id === id) as CaptionClip;
    expect(c.text).toBe('So I sent forty croissants.');
    expect(c.words.map((w) => [w.text, w.f0])).toEqual([['So', 0], ['I', 8], ['sent', 16], ['forty', 24], ['croissants.', 32]]);
  }
  expect(gapsIn(p, cut)).toHaveLength(1);
});
