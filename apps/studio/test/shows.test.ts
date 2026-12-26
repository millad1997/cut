import { createProject, type Asset, type Project } from '@cut/core';
import { expect, test } from 'vitest';
import { showsQuestion } from '../src/project/shows.ts';

const clip = (id: string, o: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: id, origin: 'import', file: { path: `/${id}.mp4`, scope: 'original' }, derived: { analysis: `derived/${id}/analysis.json` }, offline: false, rights: { provenance: '', allowed: {} }, tags: [], testAsset: false, meta: {}, ...o });
const project = (assets: Asset[], shows?: string): Project => { const p = createProject('t'); p.assets = Object.fromEntries(assets.map((a) => [a.id, a])); if (shows !== undefined) p.brief.shows = shows; return p; };

test('asks about clips nobody speaks in, once, and takes no for an answer', () => {
  expect(showsQuestion(project([clip('a'), clip('b')]))).toBe('open');
  expect(showsQuestion(project([clip('a')], ''))).toBe('later');
  expect(showsQuestion(project([clip('a')], 'A marble run.'))).toBe('answered');
});
test('does not ask while CUT is still looking, when it could not listen, or when somebody speaks', () => {
  expect(showsQuestion(project([]))).toBeNull();
  expect(showsQuestion(project([clip('a'), clip('b', { derived: {} })]))).toBeNull();
  expect(showsQuestion(project([clip('a', { meta: { unheard: true } })]))).toBeNull();
  const p = project([clip('a'), clip('b', { transcriptId: 'tr' })]); p.transcripts.tr = { id: 'tr', assetId: 'b', lang: 'en', engine: '', words: [{ t0: 0, t1: 1, text: 'Hello.' }], sentences: [], speakers: {}, imported: false };
  expect(showsQuestion(p)).toBeNull();
  expect(showsQuestion(project([clip('a', { kind: 'image' })]))).toBeNull();
});
