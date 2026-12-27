import { activateOpening, createProject, Cut, DEFAULT_RENDER, makeSequence, makeTrack, SequenceClip, type ExportRecord, type Job, type Project, type StoryIdea } from '@cut/core';
import { contentHash as exporterHash } from '@cut/export/plan.ts';
import { describe, expect, it } from 'vitest';
import { contentHash, openingHash } from '../src/lib/content-hash.ts';
import { bestIdeas, chipValue, batchResults, progressOf, results } from '../src/project/model.ts';

function sample(): Project {
  const p = createProject('test');
  const variants = ['a', 'b'].map((id) => ({ id, label: `Opening ${id}`, hypothesis: '', sequenceId: `open-${id}` }));
  for (const v of variants) p.sequences[v.sequenceId] = makeSequence({ id: v.sequenceId, name: v.label, width: 1080, height: 1920, duration: 30, role: 'opening', background: v.id === 'a' ? '#111111' : '#222222' });
  const clip = SequenceClip.parse({ kind: 'sequence', id: 'opening', sequenceId: 'open-a', start: 0, duration: 30, box: [1080, 1920], transform: { x: 540, y: 960 } });
  p.sequences.main = { ...makeSequence({ id: 'main', name: 'Main', width: 1080, height: 1920, duration: 300, tracks: [makeTrack('visual', 'Picture', [clip])] }), openings: { handoff: 30, clipId: 'opening', active: 'a', variants } };
  p.cuts = [Cut.parse({ id: 'cut', ideaId: 'i', destination: 'tiktok', sequenceId: 'main', name: 'Main', look: 'creator', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'captions' }, post: { caption: '' }, createdAt: '2026-12-26T10:00:00Z' })];
  return p;
}
const file = (id: string, contentHashOf: string, settings: Partial<ExportRecord['settings']> = {}): ExportRecord => ({ id, projectId: 'p', sequenceId: 'main', cutId: 'cut', name: 'Main', createdAt: '2026-12-26T10:00:00Z', file: `${id}.mp4`, bytes: 1, width: 1080, height: 1920, durationSec: 10, fps: 30, settings: { ...DEFAULT_RENDER, ...settings }, contentHash: contentHashOf, encoder: '', sidecars: [], qa: [] });

describe('content hash', () => {
  it('equals the one the exporter writes', () => {
    const p = sample();
    expect(contentHash(p, 'main')).toBe(exporterHash(p, 'main'));
    const b = structuredClone(p);
    activateOpening(b, 'main', 'b');
    expect(openingHash(p, 'main', 'b')).toBe(exporterHash(b, 'main'));
    expect(openingHash(p, 'main', 'a')).toBe(contentHash(p, 'main'));
  });
});

const ids = (batches: { cut: { id: string } }[][]) => batches.map((b) => b.map((r) => r.cut.id));
describe('results', () => {
  const p = sample(), a = openingHash(p, 'main', 'a')!, b = openingHash(p, 'main', 'b')!;
  it('plays the file that matches the cut, not simply the newest', () => {
    const [r] = results(p, [file('newest-b', b), file('older-a', a)]);
    expect(r.file?.id).toBe('older-a');
    expect(r.stale).toBeUndefined();
    expect(r.openings).toMatchObject({ a: { id: 'older-a' }, b: { id: 'newest-b' } });
  });
  it('says when only another opening or an older edit exists', () => {
    expect(results(p, [file('x', b)])[0]).toMatchObject({ file: { id: 'x' }, stale: 'opening' });
    expect(results(p, [file('x', 'something else')])[0]).toMatchObject({ file: { id: 'x' }, stale: 'edited' });
    expect(results(p, [])[0].file).toBeUndefined();
  });
  it('never offers a GIF, a part or a captions-only file as the cut', () => {
    const [r] = results(p, [file('gif', a, { container: 'gif' }), file('part', a, { range: [0, 10] }), file('subs', a, { captions: 'only' })]);
    expect(r.file).toBeUndefined();
    expect(r.files).toHaveLength(3);
  });
  it('puts the newest batch first, and one idea per row in a full set', () => {
    const at = (id: string, ideaId: string, destination: 'tiktok' | 'reels' | 'shorts', createdAt: string) => ({ cut: { ...p.cuts[0], id, ideaId, destination, createdAt }, sequence: p.sequences.main, files: [], openings: {} });
    const old = at('old', 'x', 'tiktok', '2026-12-26T10:00:05Z');
    const three = [at('s', 'x', 'shorts', '2026-12-26T11:00:01Z'), at('t', 'y', 'tiktok', '2026-12-26T11:01:30Z'), at('r', 'z', 'reels', '2026-12-26T11:03:00Z')];
    expect(ids(batchResults([old, ...three]))).toEqual([['t', 'r', 's'], ['old']]);
    const job = (id: string, cutIds: string[]) => ({ id, result: { cutIds } }) as unknown as Job;
    const soon = at('soon', 'w', 'shorts', '2026-12-26T11:04:00Z');
    expect(ids(batchResults([...three, soon], [job('j1', ['s', 't', 'r']), job('j2', ['soon'])]))).toEqual([['soon'], ['t', 'r', 's']]);
    const matrix = ['x', 'y'].flatMap((i) => (['reels', 'tiktok'] as const).map((d) => at(`${i}-${d}`, i, d, '2026-12-26T12:00:00Z')));
    expect(ids(batchResults([old, ...matrix]))).toEqual([['x-tiktok', 'x-reels', 'y-tiktok', 'y-reels'], ['old']]);
  });
});

describe('progressOf', () => {
  const [cut] = sample().cuts;
  const job = (o: Partial<Job>): Job => ({ id: 'j', kind: 'make', title: '', state: 'running', progress: 0, stages: [], createdAt: '', input: {}, resumable: true, ...o });
  it('finds the render stage of one cut, skipping ideas that could not be directed', () => {
    const j = job({ result: { cutIds: ['cut'] }, stages: [{ id: 'render0', label: '', state: 'skipped', detail: 'It could not be directed' }, { id: 'render1', label: '', state: 'running', progress: 0.4 }] });
    expect(progressOf(cut, [j])).toEqual({ label: 'Making the video', value: 0.4 });
  });
  it('follows a resumed job, and is silent about cuts that are not being made', () => {
    expect(progressOf(cut, [job({ result: { cutIds: ['cut'] }, stages: [{ id: 'render:cut', label: '', state: 'waiting' }] })])).toEqual({ label: 'Next in line', value: 0 });
    expect(progressOf(cut, [job({ result: { cutIds: ['cut'] }, stages: [{ id: 'direct:tiktok:x', label: '', state: 'done' }, { id: `render:${cut.destination}:${cut.ideaId}`, label: '', state: 'running', progress: 0.2 }] })])).toEqual({ label: 'Making the video', value: 0.2 });
    expect(progressOf(cut, [job({ result: { cutIds: ['other'] } })])).toBeNull();
    expect(progressOf(cut, [job({ kind: 'render', progress: null, input: { cutId: 'cut' } })])).toEqual({ label: 'Making the video', value: null });
  });
});

it('lets studios take turns, strongest first, and leaves weak ideas out', () => {
  const idea = (id: string, studio: StoryIdea['studio'], total: number, status: StoryIdea['status'] = 'proposed') => ({ id, studio, status, score: { total, parts: {} } }) as StoryIdea;
  expect(bestIdeas([idea('w1', 'website', 0.9), idea('w2', 'website', 0.8), idea('f1', 'footage', 0.4), idea('c0', 'combined', 1, 'rejected'), idea('c1', 'combined', 0.2)]).map((i) => i.id)).toEqual(['c1', 'w1', 'f1', 'w2']);
});

it('shows an unspecified market as broad', () => {
  const { brief } = createProject('x');
  expect(chipValue(brief, 'market', String)).toBe('Broad');
  expect(chipValue({ ...brief, targetSec: [20, 20] }, 'targetSec', String)).toBe('20 s');
});
