import { describe, expect, it } from 'vitest';
import { Project, type Asset, type Capture, type Cut, type VideoClip } from '@cut/core';
import { cueSheet, postCopyText, sourceLog, testPlanText } from '../src/papers.ts';
import { projectForCut } from '../src/package.ts';
import { slug } from '../src/kit.ts';
import { nested, project, sound, synth, video } from './builders.ts';

const asset = (id: string, o: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `Clip ${id}`, origin: 'import', file: { path: `/films/${id}.mov`, scope: 'original', hash: id }, derived: { proxy: `derived/${id}/proxy.mp4` }, offline: false, rights: { provenance: 'Filmed by me', allowed: { tiktok: 'yes' } }, tags: [], testAsset: false, meta: {}, ...o });
const cut: Cut = { id: 'cut1', ideaId: 'i1', destination: 'tiktok', sequenceId: 'main', name: 'The fix', look: 'x', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'source' }, post: { caption: 'It hummed for a week.', title: '', searchPhrases: [{ phrase: 'mic hum fix', why: 'Said twice in the recording' }], hashtags: ['audio'] }, covers: [], testPlan: ['Post at the same hour.'], warnings: [], approved: false, createdAt: '2026-01-01' };
const make = () => {
  const p = project({ width: 100, height: 100, duration: 300, assets: [asset('a'), asset('b'), asset('song', { kind: 'audio', name: '=SUM(A1)', rights: { provenance: 'Bought', allowed: { tiktok: 'no' } } })], visual: [[video('a', 0, 90, 100, 100, { sourceIn: 12 }), nested('inner', 90, 60, 100, 100)]], audio: [[sound('song', 0, 300, { bus: 'music' }), synth('tap', 20, 5)]] });
  p.sequences.inner = { ...structuredClone(p.sequences.main), id: 'inner', duration: 60, tracks: [] };
  p.sequences.other = { ...structuredClone(p.sequences.main), id: 'other', tracks: [{ ...structuredClone(p.sequences.main.tracks[0]), clips: [video('b', 0, 30, 100, 100)] }] };
  p.cuts = [cut, { ...cut, id: 'cut2', sequenceId: 'other' }];
  return p;
};

describe('written files', () => {
  it('logs source times, places and permissions', () => {
    const log = sourceLog(make(), 'main', { cut });
    expect(log).toContain('/films/a.mov');
    expect(log).toContain('Source 0:12.00–0:15.00 used at 0:00.00–0:03.00');
    expect(log).toContain('Marked as allowed on TikTok');
    expect(log).toContain('NOT allowed on TikTok');
    expect(log).not.toContain('/films/b.mov');
  });
  it('lists every sound and never lets a spreadsheet run a name as a formula', () => {
    const csv = cueSheet(make(), 'main', 'tiktok').split('\r\n');
    expect(csv[0]).toBe('Start,End,Kind,Name,Source,Rights');
    expect(csv[1]).toMatch(/^0:00\.00,0:10\.00,Music,'=SUM\(A1\)/);
    expect(csv[2]).toContain('Made by CUT');
  });
  it('writes post copy and a plan from the cut alone', () => {
    expect(postCopyText(cut)).toContain('mic hum fix\n    Why: Said twice');
    expect(postCopyText(cut)).toContain('#audio');
    expect(testPlanText(cut, make())).toContain('- Post at the same hour.');
  });
});

describe('.cut package', () => {
  it('contains the cut, what it needs, and nothing else from the project', () => {
    const p = projectForCut(make(), 'main');
    expect(Object.keys(p.sequences).sort()).toEqual(['inner', 'main']);
    expect(Object.keys(p.assets).sort()).toEqual(['a', 'song']);
    expect(p.cuts.map((c) => c.id)).toEqual(['cut1']);
    expect(p.assets.a.derived).toEqual({});
    expect(Project.safeParse(p).success).toBe(true);
  });
  it('carries only the words the cut uses, never something said elsewhere on the recording', () => {
    const p = make(), a = p.sequences.main.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'video' && c.assetId === 'a') as VideoClip;
    const said = (t0: number, text: string) => text.split(' ').map((w, i) => ({ text: w, t0: t0 + i * 0.2, t1: t0 + i * 0.2 + 0.18 }));
    const words = [...said(1, 'He still owes me money.'), ...said(a.sourceIn + 0.1, 'One loose screw.')];
    p.transcripts.t = { id: 't', assetId: 'a', lang: 'en', engine: 'x', imported: false, speakers: {}, words, sentences: [{ id: 's1', w0: 0, w1: 5, t0: 1, t1: 1.98, text: 'He still owes me money.' }, { id: 's2', w0: 5, w1: 8, t0: words[5].t0, t1: words[7].t1, text: 'One loose screw.' }] };
    const t = projectForCut(p, 'main').transcripts.t;
    expect(JSON.stringify(t)).not.toMatch(/owes|money/);
    expect(t.sentences).toEqual([expect.objectContaining({ id: 's2', w0: 0, w1: 3, text: 'One loose screw.' })]);
    expect(p.transcripts.t.words).toHaveLength(8);
  });
  it('keeps captures only when used', () => {
    const p = make();
    p.captures.shot = { id: 'shot' } as Capture;
    expect(projectForCut(p, 'main').captures).toEqual({});
  });
});

it('makes safe folder names', () => {
  expect(slug('Six friends / “one” weekend?')).toBe('six-friends-one-weekend');
  expect(slug('Café — déjà vu')).toBe('cafe-deja-vu');
  expect(slug('../..')).toBe('cut');
});
