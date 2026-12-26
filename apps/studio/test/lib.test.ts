import { Asset, AudioClip, createProject, Cut, Evidence, makeSequence, makeTrack, StoryIdea } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { sortPicked } from '../src/lib/files.ts';
import { ago, baseName, bytes, clock, clockTenths, hostOf, splitName } from '../src/lib/format.ts';
import { removeAsset, whyKeepAsset } from '../src/project/remove.ts';
import { parseRoute, to } from '../src/router.ts';
import { compareProjects } from '../src/versions/diff.ts';

describe('format', () => {
  it('keeps the end of a long name, which is where numbered takes differ', () => {
    expect(splitName('IMG_2041')).toEqual(['IMG_2041', '']);
    expect(splitName('2026-08-14 kitchen counter take 07')).toEqual(['2026-08-14 kitchen counter', ' take 07']);
    expect(splitName('Donaudampfschifffahrtsgesellschaft')).toEqual(['Donaudampfschifffahrtsgese', 'llschaft']);
  });
  it('writes times and sizes', () => {
    expect([clock(0), clock(7.9), clock(75), clock(3723)]).toEqual(['0:00', '0:07', '1:15', '1:02:03']);
    expect([clockTenths(3.5), clockTenths(59.96)]).toEqual(['0:03.5', '1:00.0']);
    expect([bytes(900), bytes(48_000), bytes(8_412_000), bytes(999_900), bytes(2_400_000_000)]).toEqual(['900 B', '48 kB', '8.4 MB', '1.0 MB', '2.4 GB']);
  });
  it('writes ages, and nothing for a missing date', () => {
    const now = Date.parse('2026-12-26T12:00:00Z');
    expect(ago('2026-12-26T11:56:00Z', now)).toBe('4 min ago');
    expect(ago('2026-12-26T10:59:00Z', now)).toBe('1 hour ago');
    expect(ago('2026-12-25T10:00:00Z', now)).toBe('yesterday');
    expect(ago('', now)).toBe('');
  });
  it('names files and hosts', () => {
    expect(baseName('/Users/me/CUT/trash/prj~17')).toBe('prj~17');
    expect(hostOf('https://www.example.com/a')).toBe('example.com');
  });
});

describe('routes', () => {
  it('round-trips', () => {
    expect(parseRoute('')).toEqual({ page: 'home' });
    expect(parseRoute(to.project('p 1'))).toEqual({ page: 'project', id: 'p 1' });
    expect(parseRoute(to.edit('p', 's/2'))).toEqual({ page: 'edit', id: 'p', sequenceId: 's/2' });
    expect(parseRoute('#/nope')).toEqual({ page: 'missing' });
    expect(parseRoute('#/p/%E0%A4%A')).toEqual({ page: 'project', id: '%E0%A4%A' });
  });
});

describe('sortPicked', () => {
  it('keeps media, names the rest and ignores hidden files', () => {
    const f = (name: string, type = '') => new File(['x'], name, { type });
    const r = sortPicked([f('a.MOV'), f('b.mxf'), f('notes.txt'), f('.DS_Store'), f('clip', 'video/mp4')], 'trip');
    expect(r.media.map((x) => x.name)).toEqual(['a.MOV', 'b.mxf', 'clip']);
    expect(r).toMatchObject({ skipped: ['notes.txt'], folder: 'trip' });
  });
});

describe('compareProjects', () => {
  it('lists what a person would notice', () => {
    const a = createProject('x'), b = structuredClone(a);
    expect(compareProjects(a, b)).toEqual([]);
    b.brief.audience = 'planners';
    b.brief.targetSec = [5, 7];
    expect(compareProjects(a, b)).toEqual(['Brief: audience, length changed.']);
  });
});

describe('removing a source', () => {
  const withFile = () => {
    const p = createProject('x');
    p.assets.a = Asset.parse({ id: 'a', kind: 'video', name: 'a.mov', origin: 'import', file: { path: '/a.mov', scope: 'original' }, rights: { provenance: '' }, transcriptId: 't' });
    p.transcripts.t = { id: 't', assetId: 'a', lang: 'en', engine: '', words: [], sentences: [], speakers: {}, imported: false };
    p.evidence.e = Evidence.parse({ id: 'e', studio: 'footage', kind: 'speech', claim: '', basis: 'quoted', source: { assetId: 'a' } });
    const idea = { studio: 'footage', title: '', archetype: 'moment', hook: '', firstFrame: '', viewer: '', payoff: '', shareLine: '', whyWatch: '', sourceNote: '', beats: [], score: { total: 0 } };
    p.ideas = [StoryIdea.parse({ ...idea, id: 'gone', evidence: ['e'] }), StoryIdea.parse({ ...idea, id: 'stays', evidence: ['other'], status: 'made' })];
    return p;
  };
  it('takes its transcript, evidence and unused ideas along', () => {
    const p = withFile();
    expect(whyKeepAsset(p, 'a')).toBeNull();
    removeAsset(p, 'a');
    expect([p.assets, p.transcripts, p.evidence]).toEqual([{}, {}, {}]);
    expect(p.ideas.map((i) => i.id)).toEqual(['stays']);
  });
  it('is refused while a cut uses it', () => {
    const p = withFile();
    p.sequences.s = makeSequence({ id: 's', name: 's', width: 100, height: 100, duration: 10, tracks: [makeTrack('audio', 'a', [AudioClip.parse({ kind: 'audio', id: 'c', assetId: 'a', start: 0, duration: 10, sourceIn: 0 })])] });
    p.cuts = [Cut.parse({ id: 'k', ideaId: '', destination: 'tiktok', sequenceId: 's', name: 'The fix', look: '', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'source' }, post: { caption: '' }, createdAt: '' })];
    expect(whyKeepAsset(p, 'a')).toBe('It is used in “The fix”, so it stays.');
  });
});
