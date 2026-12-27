import { CaptionClip, makeTrack, TextStyle, type Track } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { styleTrack } from '../../src/editor/logic/captions.ts';

const base = TextStyle.parse({ family: 'Inter', size: 60, stroke: { color: '#000000', width: 10 } });
const cue = (id: string, style?: object, locked = false) => CaptionClip.parse({ id, kind: 'caption', start: 0, duration: 10, text: id, style, locked });
const track = (): Track => ({ ...makeTrack('caption', 'S', [cue('plain'), cue('second', { ...base, color: '#7fe0c3' }), cue('small', { size: 30 }), cue('fixed', { ...base }, true)]), captionStyle: base });
const seen = (t: Track) => t.clips.map((c) => ({ ...t.captionStyle!, ...(c as CaptionClip).style }));

describe('the style of every subtitle on a track', () => {
  it('reaches the second speaker, who keeps a colour of their own', () => {
    const t = track();
    styleTrack(t, base, (s) => { s.family = 'Geist'; s.color = '#ffee00'; delete s.stroke; });
    const [plain, second, , fixed] = seen(t);
    expect([plain.family, second.family, plain.color, second.color, second.stroke]).toEqual(['Geist', 'Geist', '#ffee00', '#7fe0c3', undefined]);
    expect(fixed).toEqual(base);
  });
  it('scales a size of its own along', () => {
    const t = track();
    styleTrack(t, base, (s) => { s.size = 90; });
    expect(seen(t).map((s) => s.size)).toEqual([90, 90, 45, 60]);
  });
  it('starts from the standard style when the track has none', () => {
    const t = { ...track(), captionStyle: undefined };
    styleTrack(t, base, (s) => { s.weight = 900; });
    expect(t.captionStyle).toMatchObject({ family: 'Inter', weight: 900 });
  });
});
