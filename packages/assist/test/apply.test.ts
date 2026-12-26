import { describe, expect, it } from 'vitest';
import { createProject, makeSequence, makeTrack, type AudioClip, type CaptionClip, type Project, type SequenceClip, type SynthClip, type TextClip, type Transcript, type VideoClip } from '@cut/core';
import { propose, quietSpans } from '../src/index.ts';

const T = { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1 };
const base = { locked: false, enabled: true, name: '' };
const vis = { ...base, transform: T, blend: 'normal' as const, effects: [] };
const words = [['It', 0, 0.3], ['still', 0.35, 0.7], ['hums.', 0.75, 1.2], ['One', 3, 3.3], ['screw.', 3.35, 3.9], ['Forty', 6, 6.4], ['dollars.', 6.45, 7]] as const;

function project(): Project {
  const p = createProject('t');
  const tr: Transcript = { id: 'tr', assetId: 'a', lang: 'en', engine: 'test', imported: false, speakers: {}, words: words.map(([text, t0, t1]) => ({ text, t0, t1 })), sentences: [{ id: 's0', w0: 0, w1: 3, t0: 0, t1: 1.2, text: 'It still hums.' }, { id: 's1', w0: 3, w1: 5, t0: 3, t1: 3.9, text: 'One screw.' }, { id: 's2', w0: 5, w1: 7, t0: 6, t1: 7, text: 'Forty dollars.' }] };
  p.transcripts.tr = tr;
  const text: TextClip = { ...vis, id: 'hook', kind: 'text', start: 0, duration: 60, text: 'One bad speaker', role: 'hook', maxWidth: 900, spans: [], style: { family: 'Inter', weight: 700, italic: false, size: 100, lineHeight: 1, tracking: 0, color: '#ffffff', align: 'center', uppercase: false } };
  p.sequences.o1 = makeSequence({ id: 'o1', name: 'A', width: 1080, height: 1920, duration: 60, role: 'opening', tracks: [makeTrack('visual', 'Hook', [text])] });
  const open: SequenceClip = { ...vis, id: 'open', kind: 'sequence', sequenceId: 'o1', sourceIn: 0, start: 0, duration: 60, box: [1080, 1920] };
  const pic: VideoClip = { ...vis, id: 'v', kind: 'video', assetId: 'a', linkId: 'l', start: 60, duration: 240, sourceIn: 0, speed: 1, box: [1080, 1920], fit: 'cover' };
  const snd: AudioClip = { ...base, id: 's', kind: 'audio', assetId: 'a', linkId: 'l', start: 60, duration: 240, sourceIn: 0, speed: 1, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'source', fx: [], clean: false, channel: 'both' };
  const bed: SynthClip = { ...base, id: 'bed', kind: 'synth', generator: 'bed', params: { style: 'x', bpm: 100 }, seed: 1, start: 0, duration: 300, gain: -18, pan: 0, fadeIn: 0, fadeOut: 10, bus: 'music', fx: [] };
  const cap: CaptionClip = { ...base, id: 'c', kind: 'caption', start: 240, duration: 40, text: 'Forty dollars.', words: [{ f0: 0, f1: 12, text: 'Forty' }, { f0: 13, f1: 30, text: 'dollars.' }] };
  p.sequences.m = { ...makeSequence({ id: 'm', name: 'Main', width: 1080, height: 1920, duration: 300, tracks: [makeTrack('visual', 'Picture', [open, pic]), makeTrack('caption', 'Subtitles', [cap], { captionStyle: { family: 'Inter', weight: 700, italic: false, size: 60, lineHeight: 1.1, tracking: 0, color: '#ffffff', align: 'center', uppercase: false } }), makeTrack('audio', 'Sound', [snd]), makeTrack('audio', 'Music', [bed])] }), markers: [{ id: 'pay', frame: 150, label: 'Fixed', kind: 'payoff' }], openings: { handoff: 60, clipId: 'open', active: 'o1', variants: [{ id: 'o1', label: 'A', hypothesis: '', sequenceId: 'o1' }] } };
  return p;
}
const wave = () => { const level = new Array(900).fill(0.001); for (const [, a, b] of words) for (let i = a * 100; i < b * 100; i++) level[Math.floor(i)] = 0.3; return { perSecond: 100, min: level.map((x) => -x), max: level }; };
const env = (p: Project) => ({ quietSpans: async () => quietSpans(wave(), p.transcripts.tr) });

describe('direction by chat', () => {
  it('puts the payoff first without touching the body', async () => {
    const p = project(), body = JSON.stringify(p.sequences.m.tracks.map((t) => t.clips.filter((c) => c.start >= 60)));
    const r = await propose({ project: p, sequenceId: 'm', text: 'Put the payoff first and leave the next ten seconds alone', env: env(p) });
    expect(r.skipped).toEqual([]);
    const { applyChange } = await import('@cut/core');
    const q = applyChange(p, r.changes[0].patches);
    expect(q.sequences.m.openings!.active).not.toBe('o1');
    expect(q.sequences[q.sequences.m.openings!.active].duration).toBe(60);
    expect(JSON.stringify(q.sequences.m.tracks.map((t) => t.clips.filter((c) => c.start >= 60)))).toBe(body);
    expect(q.sequences.m.duration).toBe(300);
    expect(JSON.stringify(applyChange(q, r.changes[0].inverse))).toBe(JSON.stringify(p));
  });
  it('keeps the pause before the punchline and removes the others, while the music plays on', async () => {
    const p = project();
    const r = await propose({ project: p, sequenceId: 'm', text: 'Keep her pause before the punchline, lose the other dead air', env: env(p) });
    const { applyChange } = await import('@cut/core');
    const q = applyChange(p, r.changes[0].patches), s = q.sequences.m, snd = s.tracks[2].clips as AudioClip[];
    expect(r.changes[0].detail).toContain('Forty dollars');
    expect(s.duration).toBeLessThan(300);
    expect(snd.length).toBeGreaterThan(1);
    // The 2.1 s before “Forty dollars” is still one uninterrupted stretch of source.
    expect(snd.some((c) => c.sourceIn <= 3.95 && c.sourceIn + c.duration / 30 >= 6)).toBe(true);
    expect(s.tracks[3].clips).toHaveLength(1);
    expect(s.tracks[3].clips[0].duration).toBe(s.duration);
    snd.slice(1).forEach((c, i) => expect(c.start).toBe(snd[i].start + snd[i].duration));
  });
  it('restyles without moving a single frame', async () => {
    const p = project();
    const r = await propose({ project: p, sequenceId: 'm', text: 'Make the website feel more expensive without slowing it down', env: env(p) });
    const { applyChange } = await import('@cut/core');
    const q = applyChange(p, r.changes[0].patches), when = (x: Project) => Object.values(x.sequences).map((s) => [s.duration, s.tracks.map((t) => t.clips.map((c) => [c.start, c.duration]))]);
    expect(when(q)).toEqual(when(p));
    expect((q.sequences.o1.tracks[0].clips[0] as TextClip).style.family).not.toBe('Inter');
  });
  it('refuses to touch locked captions and says why', async () => {
    const p = project();
    p.sequences.m.locks.push({ id: 'k', from: 0, to: 300, trackIds: [], what: ['captions'], reason: 'approved' });
    const r = await propose({ project: p, sequenceId: 'm', text: 'Make the captions bigger', env: env(p) });
    expect(r.changes).toEqual([]);
    expect(r.skipped[0].why).toMatch(/locked/);
  });
  it('does not call a hum silence', () => {
    const w = wave();
    for (let i = 130; i < 290; i++) { w.max[i] = 0.12; w.min[i] = -0.12; }
    expect(quietSpans(w, project().transcripts.tr).some(([a, b]) => a < 2 && b > 2)).toBe(false);
  });
  it('explains when a length cannot be reached honestly', async () => {
    const p = project();
    const r = await propose({ project: p, sequenceId: 'm', text: 'Cut it to 3 seconds', env: env(p) });
    expect(r.changes).toEqual([]);
    expect(r.skipped[0].why).toMatch(/said or shown/);
  });
});
