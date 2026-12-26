/** The same requests on shapes real cuts have: pages with numerals, work done in silence, shots that end just after the payoff. */
import { applyChange, AudioClip, CaptionClip, Capture, CaptureClip, clipEnd, createProject, Cut, Evidence, makeSequence, makeTrack, SequenceClip, SynthClip, TextClip, VideoClip, type Project, type Transcript, type Writer } from '@cut/core';
import { contrast, LOOKS, measureText } from '@cut/director';
import { describe, expect, it } from 'vitest';
import { propose } from '../src/index.ts';

const at = { x: 540, y: 960 }, silent = { quietSpans: async () => null }, box: [number, number] = [1080, 1420];
const T = LOOKS.creator.type;
/** A page cut in the creator look: opening, choices, payoff at 200, a last line at 260. */
function pageCut(): Project {
  const p = createProject('t');
  p.captures.c = Capture.parse({ id: 'c', name: 'Page', url: 'http://x/', finalUrl: 'http://x/', capturedAt: '', viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: 'a', hash: 'a' }], durationSec: 12, events: [], anchors: [], fingerprint: { text: '', dom: '', style: '' } });
  p.assets.n = { id: 'n', kind: 'audio', name: 'Narration', origin: 'narration', file: { path: 'n.wav', scope: 'project' }, audio: { streams: 1, channels: 1, sampleRate: 48000, durationSec: 9, startSec: 0 }, derived: {}, offline: false, rights: { provenance: '', allowed: {} }, tags: [], testAsset: false, meta: {} };
  const page = (id: string, start: number, duration: number) => CaptureClip.parse({ id, name: id, kind: 'capture', start, duration, captureId: 'c', timeMap: [{ f: 0, s: start / 30 }, { f: duration, s: (start + duration) / 30 }], box, view: [195, 256, 390], transform: { x: 540, y: 1210 } });
  const text = (id: string, start: number, duration: number, words: string, style: object, role: string, y: number) => TextClip.parse({ id, kind: 'text', start, duration, text: words, role, style, maxWidth: 880, transform: { x: 540, y, anchor: [0.5, 0] }, animIn: { type: 'pop', frames: 6 } });
  p.sequences.o1 = makeSequence({ id: 'o1', name: 'A', width: 1080, height: 1920, duration: 60, role: 'opening', background: '#111214', tracks: [makeTrack('visual', 'Picture', [page('ask', 0, 60)]), makeTrack('visual', 'Hook', [text('hook', 0, 60, 'When you’re the one planning', T.hook, 'hook', 182)])] });
  p.sequences.m = { ...makeSequence({ id: 'm', name: 'Main', width: 1080, height: 1920, duration: 300, background: '#111214', tracks: [
    makeTrack('visual', 'Picture', [SequenceClip.parse({ id: 'open', kind: 'sequence', start: 0, duration: 60, sequenceId: 'o1', box: [1080, 1920], transform: at }), page('choices', 60, 140), page('answer', 200, 50), page('end', 250, 50)]),
    makeTrack('visual', 'Graphics', [text('count', 100, 90, '4', T.number, 'label', 200), text('last', 252, 48, 'Okay, who’s booking it?', T.hook, 'hook', 182)]),
    makeTrack('audio', 'Voice', [AudioClip.parse({ id: 'v1', name: 'Four left.', kind: 'audio', start: 100, duration: 30, assetId: 'n', sourceIn: 0 }), AudioClip.parse({ id: 'v2', name: 'February sixth.', kind: 'audio', start: 205, duration: 40, assetId: 'n', sourceIn: 2 })]),
    makeTrack('audio', 'Taps', [SynthClip.parse({ id: 'tap', kind: 'synth', generator: 'tap', start: 98, duration: 5, bus: 'sfx', gain: 3 })]),
    makeTrack('audio', 'Music', [SynthClip.parse({ id: 'bed', kind: 'synth', generator: 'bed', start: 0, duration: 300, bus: 'music', params: { style: 'pocket' } })]),
  ] }), openings: { handoff: 60, clipId: 'open', active: 'a', variants: [{ id: 'a', label: 'A', hypothesis: '', sequenceId: 'o1' }] } };
  p.cuts.push(Cut.parse({ id: 'k', ideaId: 'i', destination: 'tiktok', sequenceId: 'm', name: 'Cut', look: 'creator', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'narration' }, post: { caption: '' }, promise: { text: 'One date works', paidAtFrame: 203 }, createdAt: '' }));
  return p;
}
const ask = async (p: Project, text: string, o = {}) => { const r = await propose({ project: p, sequenceId: 'm', text, env: silent, ...o }); return { r, q: r.changes.reduce((x, c) => applyChange(x, c.patches), p) }; };

describe('on a cut of a page', () => {
  it('opens on the shot with the payoff, from its first frame, and never flashes the next one', async () => {
    const { r, q } = await ask(pageCut(), 'Put the payoff first and leave the next ten seconds alone'), o = q.sequences.m.openings!, first = q.sequences[o.variants.find((v) => v.id === o.active)!.sequenceId];
    expect(r.skipped).toEqual([]);
    const shots = first.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'capture');
    expect(shots.map((c) => [c.name, c.start, c.duration])).toEqual([['answer', 0, 60]]);
    expect(first.duration).toBe(60);
    expect(first.tracks.flatMap((t) => t.clips).some((c) => c.kind === 'text')).toBe(false);
  });
  it('makes it look more expensive inside the same room, and says so on the cut', async () => {
    const p = pageCut(), { r, q } = await ask(p, 'Make the website feel more expensive without slowing it down'), was = p.sequences.m.tracks[1].clips as TextClip[], now = q.sequences.m.tracks[1].clips as TextClip[], look = LOOKS['premium-minimal'];
    expect(r.changes[0].detail).toMatch(/same frame/);
    expect(q.cuts[0].look).toBe('premium-minimal');
    now.forEach((c, i) => { const size = (x: TextClip) => { const m = measureText(x.text, x.style, x.maxWidth - (x.style.box?.padX ?? 0) * 2); return m.height + (x.style.box?.padY ?? 0) * 2; }; expect(size(c)).toBeLessThanOrEqual(size(was[i]) * 1.04); expect(c.style.size).toBeGreaterThan(was[i].style.size * 0.6); });
    expect(now[0].style).toMatchObject({ family: look.type.number.family, color: look.palette.accent });
    expect(now[0].style.box).toBeUndefined(); // the words stand on the ground now, not on the page
    expect(now[1].animIn!.frames).toBeLessThanOrEqual(6);
    expect(q.sequences.m.tracks.map((t) => t.clips.map((c) => [c.start, c.duration]))).toEqual(p.sequences.m.tracks.map((t) => t.clips.map((c) => [c.start, c.duration])));
    expect((q.sequences.m.tracks[4].clips[0] as SynthClip).params.style).toBe(look.sound.beds[0]);
  });
  /** Two people talking: the second one has a colour, and so a style, of their own. */
  const twoVoices = () => {
    const p = pageCut(), cue = (id: string, start: number, speaker: string, style?: object) => CaptionClip.parse({ id, kind: 'caption', start, duration: 30, text: 'some words', speaker, style });
    p.sequences.m.tracks.push({ ...makeTrack('caption', 'Subtitles', [cue('a', 70, 's1'), cue('b', 110, 's2', { ...T.caption, color: '#7FE0C3', highlight: { mode: 'color', color: '#FFFFFF' } })]), captionStyle: { ...T.caption }, captionY: 1500 });
    return p;
  };
  const cues = (p: Project) => { const t = p.sequences.m.tracks.at(-1)!; return t.clips.map((c) => ({ ...t.captionStyle!, ...(c as { style?: object }).style })); };
  it('gives both speakers the new type and keeps them apart by colour', async () => {
    const [one, two] = cues((await ask(twoVoices(), 'Make it feel more like a documentary')).q), look = LOOKS.documentary.type.caption;
    expect([one.family, two.family, one.weight, two.weight]).toEqual([look.family, look.family, look.weight, look.weight]);
    expect(two.stroke).toBeUndefined(); expect(two.box).toEqual(one.box); expect(two.size).toBe(one.size);
    expect(two.color).toBe('#7FE0C3'); expect(two.color).not.toBe(one.color);
  });
  it('picks another colour when the old one would be hard to read on the new ground', async () => {
    const [one, two] = cues((await ask(twoVoices(), 'Give it a handmade look')).q);
    expect(two.color).not.toBe('#7FE0C3'); expect(two.color).not.toBe(one.color);
    expect(contrast(two.color, one.box!.color)).toBeGreaterThanOrEqual(4.5);
  });
  it('makes every speaker’s captions bigger, and none when one of them is locked', async () => {
    const p = twoVoices(), [one, two] = cues((await ask(p, 'Make the captions bigger')).q);
    expect(one.size).toBe(Math.round(T.caption.size * 1.2)); expect(two.size).toBe(one.size);
    p.sequences.m.tracks.at(-1)!.clips[1].locked = true;
    expect((await ask(p, 'Make the captions bigger')).r).toMatchObject({ changes: [], skipped: [{ why: expect.stringContaining('locked') }] });
  });
  it('rewrites the headline of the opening in use, inside the room it had', async () => {
    const p = pageCut(), { r, q } = await ask(p, 'Make the hook say “When you are the only one in the whole group who ever plans anything”'), was = p.sequences.o1.tracks[1].clips[0] as TextClip, now = q.sequences.o1.tracks[1].clips[0] as TextClip;
    expect(r.changes[0]).toMatchObject({ range: [0, 60], detail: expect.stringContaining('“A”') });
    expect(now.text).toMatch(/^When you are the only one/);
    expect(now.style.size).toBeLessThan(was.style.size); expect(now.style.size).toBeGreaterThan(was.style.size * 0.55);
    expect(q.sequences.m).toEqual(p.sequences.m);
  });
  it('leaves the opening alone when the part it plays in is locked', async () => {
    const p = pageCut(), lock = (from: number, to: number) => { p.sequences.m.locks = [{ id: 'k', from, to, trackIds: [], what: ['all'], reason: 'approved' }]; };
    p.sequences.o2 = { ...structuredClone(p.sequences.o1), id: 'o2' };
    p.sequences.m.openings!.variants.push({ id: 'b', label: 'B', hypothesis: '', sequenceId: 'o2' });
    lock(0, 300);
    for (const wish of ['Change “When you’re the one planning” to “Else”', 'Make the hook say “Else”', 'Make it look more expensive', 'Turn the music down', 'Put the payoff first', 'Captions off']) expect((await ask(p, wish)).r, wish).toMatchObject({ changes: [], skipped: [{ why: expect.any(String) }] });
    // Only the opening is approved: the rest takes the new look, the opening and its alternative keep theirs, and so does the ground under all of it.
    lock(0, 60);
    const { q } = await ask(p, 'Make it look more expensive');
    expect([q.sequences.o1, q.sequences.o2, q.sequences.m.background]).toEqual([p.sequences.o1, p.sequences.o2, p.sequences.m.background]);
    expect((q.sequences.m.tracks[1].clips[0] as TextClip).style.family).not.toBe((p.sequences.m.tracks[1].clips[0] as TextClip).style.family);
    // Several wishes at once, and taking the lock off, which is asked for by a person.
    expect((await ask(p, 'Unlock everything')).q.sequences.m.locks).toEqual([]);
  });
  it('keeps covers and the payoff on their shots when it takes time out or adds some', async () => {
    const p = pageCut();
    p.cuts[0].covers = [{ frame: 210, label: 'The answer' }];
    const shorter = await ask(p, 'Remove the second shot'), n = 300 - shorter.q.sequences.m.duration;
    expect(n).toBeGreaterThan(0);
    expect([shorter.q.cuts[0].promise!.paidAtFrame, shorter.q.cuts[0].covers[0].frame]).toEqual([203 - n, 210 - n]);
    expect(shorter.q.sequences.m.markers).toEqual([]);
    delete p.sequences.m.openings;
    const longer = await ask(p, 'Put the payoff first');
    expect(longer.q.cuts[0].promise!.paidAtFrame - 203).toBe(longer.q.sequences.m.duration - 300);
  });
  it('leaves locked clips in the old look and says how many', async () => {
    const p = pageCut();
    (p.sequences.m.tracks[1].clips[0] as TextClip).locked = true;
    const { r, q } = await ask(p, 'Make it look more expensive');
    expect(r.changes[0].detail).toContain('One locked clip keeps the old look');
    expect(q.sequences.m.tracks[1].clips[0]).toEqual(p.sequences.m.tracks[1].clips[0]);
    expect((await ask(q, 'Make it look more expensive')).r.skipped[0].why).toMatch(/already has/);
  });
  it('knows that gaps between narrated lines are not dead air', async () => {
    expect((await ask(pageCut(), 'Lose the dead air')).r.skipped[0].why).toMatch(/something happens on the page/);
  });
  it('takes a narrated line out and leaves the picture', async () => {
    const { q } = await ask(pageCut(), 'Remove the line “Four left”');
    expect(q.sequences.m.tracks[2].clips.map((c) => c.id)).toEqual(['v2']);
    expect(q.sequences.m.duration).toBe(300);
  });
  it('holds the payoff by letting the page stand still', async () => {
    const { q } = await ask(pageCut(), 'Hold the payoff 1 second longer'), s = q.sequences.m, shot = s.tracks[0].clips.find((c) => c.id === 'answer') as CaptureClip;
    expect([shot.duration, s.tracks[0].clips.find((c) => c.id === 'end')!.start, s.duration, s.tracks[4].clips.length, clipEnd(s.tracks[4].clips[0])]).toEqual([80, 280, 330, 1, 330]);
    expect(shot.timeMap.at(-1)!.s).toBeCloseTo(shot.timeMap.at(-2)!.s);
  });
});

describe('on speech with work in between', () => {
  const words = [['Same', 0, 0.3], ['song.', 0.3, 0.8], ['It', 4, 4.2], ['is', 4.2, 4.4], ['clean.', 4.4, 5], ['Forty', 7, 7.4], ['dollars.', 7.4, 8]] as const;
  function talk(): Project {
    const p = createProject('t');
    p.transcripts.tr = { id: 'tr', assetId: 'a', lang: 'en', engine: 't', imported: false, speakers: {}, words: words.map(([text, t0, t1]) => ({ text, t0, t1 })), sentences: [{ id: 'a', w0: 0, w1: 2, t0: 0, t1: 0.8, text: 'Same song.' }, { id: 'b', w0: 2, w1: 5, t0: 4, t1: 5, text: 'It is clean.' }, { id: 'c', w0: 5, w1: 7, t0: 7, t1: 8, text: 'Forty dollars.' }] } satisfies Transcript;
    p.evidence.work = Evidence.parse({ id: 'work', studio: 'footage', kind: 'action', claim: 'A screw is turned', basis: 'observed', source: { assetId: 'a', t0: 1, t1: 3.8 } });
    const shot = VideoClip.parse({ id: 'v', kind: 'video', start: 0, duration: 270, assetId: 'a', sourceIn: 0, box: [1080, 1920], transform: at, linkId: 'l' });
    p.sequences.m = makeSequence({ id: 'm', name: 'm', width: 1080, height: 1920, duration: 270, tracks: [makeTrack('visual', 'V', [shot]), makeTrack('audio', 'A', [AudioClip.parse({ id: 's', kind: 'audio', start: 0, duration: 270, assetId: 'a', sourceIn: 0, linkId: 'l' })])] });
    return p;
  }
  const quiet = { quietSpans: async (): Promise<[number, number][]> => [[0.85, 3.95], [5.05, 6.95], [8.05, 9]] };
  it('keeps silence in which something is done, and the ending', async () => {
    const { r } = await ask(talk(), 'Cut the dead air', { env: quiet });
    expect(r.changes[0]).toMatchObject({ summary: 'Remove 1 pause' });
    expect(r.changes[0].detail).toMatch(/Also keeps the 3.1 s pause at 0.9 s before “It is clean”, because there is something done by hand in it/);
  });
  it('does not cut into somebody else speaking on another track', async () => {
    const p = talk();
    p.sequences.m.tracks.push(makeTrack('audio', 'B', [AudioClip.parse({ id: 'b', kind: 'audio', start: 150, duration: 70, assetId: 'b', sourceIn: 0 })]));
    const { r } = await ask(p, 'Cut the dead air', { env: { quietSpans: async (id: string) => (id === 'a' ? quiet.quietSpans() : []) } });
    expect(r.changes).toEqual([]);
  });
  it('proposes again without a change that was unticked, and asks the writer only once', async () => {
    let asked = 0;
    const writer = { id: 'fake', label: 'Fake', local: true, async json() { asked++; return { intents: [{ do: 'captions', size: 1.2 }, { do: 'closer', where: 'all', amount: 1.1 }] }; } } as unknown as Writer, p = talk(), text = `Do something nice ${Math.random()}`;
    const first = await ask(p, text, { writer });
    expect(first.r.changes.map((c) => [c.step, c.summary])).toEqual([[1, 'Frame everything tighter']]);
    expect(first.r.skipped).toMatchObject([{ step: 0 }]);
    const again = await ask(p, text, { writer, only: [1] });
    expect(again.r.changes.map((c) => c.step)).toEqual([1]);
    expect(asked).toBe(1);
  });
});
