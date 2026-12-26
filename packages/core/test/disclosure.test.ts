import { expect, it } from 'vitest';
import { activateOpening, createProject, Cut, disclosureOf, makeSequence, makeTrack, ownDisclosure, SequenceClip, type Asset, type AudioClip, type Project } from '../src/index.ts';

const sound = (id: string, origin: Asset['origin']): Asset => ({ id, kind: 'audio', name: id, origin, file: { path: `media/${id}.wav`, scope: 'project' }, derived: {}, offline: false, rights: { provenance: 't', allowed: {} }, tags: [], testAsset: false, meta: {} });
const says = (assetId: string, start: number): AudioClip => ({ id: `${assetId}${start}`, kind: 'audio', name: '', start, duration: 20, locked: false, enabled: true, assetId, sourceIn: 0, speed: 1, clean: false, channel: 'both', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [] });
/** Two openings, A with a person's voice and B with the narrator, over a body with the person's voice. */
function cutWithTwoOpenings(): { p: Project; cut: Cut } {
  const p = createProject('t');
  p.assets = { me: sound('me', 'voiceover'), robot: sound('robot', 'narration') };
  for (const [id, who] of [['a', 'me'], ['b', 'robot']]) p.sequences[id] = makeSequence({ id, name: id, width: 1080, height: 1920, duration: 30, role: 'opening', tracks: [makeTrack('audio', 'Voice', [says(who, 0)])] });
  const slot = SequenceClip.parse({ kind: 'sequence', id: 'slot', sequenceId: 'a', start: 0, duration: 30, box: [1080, 1920], transform: { x: 540, y: 960 } });
  p.sequences.main = { ...makeSequence({ id: 'main', name: 'Main', width: 1080, height: 1920, duration: 90, tracks: [makeTrack('visual', 'Picture', [slot]), makeTrack('audio', 'Voice', [says('me', 40)])] }), openings: { handoff: 30, clipId: 'slot', active: 'a', variants: ['a', 'b'].map((id) => ({ id, label: id, hypothesis: '', sequenceId: id })) } };
  p.cuts = [Cut.parse({ id: 'c', ideaId: 'i', destination: 'tiktok', sequenceId: 'main', name: 'c', look: 'x', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'narration' }, post: { caption: 'Hello' }, createdAt: '' })];
  return { p, cut: p.cuts[0] };
}

it('discloses a computer voice exactly while one is heard, whatever the cut says about itself', () => {
  const { p, cut } = cutWithTwoOpenings();
  expect(disclosureOf(p, cut)).toEqual({ text: '', reminder: '' }); // `direction.voice` says narration, but nobody hears one
  activateOpening(p, 'main', 'b');
  expect(disclosureOf(p, cut).text).toBe('Voice: computer-generated.');
  expect(disclosureOf(p, cut).reminder).toMatch(/AI label/);
  p.sequences.b.tracks[0].muted = true;
  expect(disclosureOf(p, cut).text).toBe('');
});

it('keeps what the person wrote, and never mixes the reminder into what viewers read', () => {
  const { p, cut } = cutWithTwoOpenings();
  activateOpening(p, 'main', 'b');
  cut.post.disclosure = 'The narration is a computer-generated voice. Turn on the platform’s AI label if its rules ask for it. Gifted'; // as stored by earlier versions
  expect(ownDisclosure(cut.post)).toBe('Gifted');
  expect(disclosureOf(p, cut).text).toBe('Gifted. Voice: computer-generated.');
  cut.post.disclosure = 'Made with an AI voice.';
  expect(disclosureOf(p, cut).text).toBe('Made with an AI voice.');
});
