import { describe, expect, it } from 'vitest';
import { Project, type Asset, type Capture, type Cut, type VideoClip } from '@cut/core';
import { withoutKeys } from '../src/addresses.ts';
import { cueSheet, postCopyText, sourceLog, testPlanText } from '../src/papers.ts';
import { projectForCut } from '../src/package.ts';
import { slug } from '../src/kit.ts';
import { captured, nested, project, sound, synth, video } from './builders.ts';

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
  it('says when a recording was generated for testing', () => {
    const p = make(); expect(sourceLog(p, 'main', { cut })).not.toContain('Generated test material');
    p.assets.a.testAsset = true;
    expect(sourceLog(p, 'main', { cut })).toContain('### Clip a\n\n**Generated test material, not a real recording.**');
  });
  it('lists pages and recordings that play on surfaces of a 3D scene', () => {
    const page: Capture = { id: 'shot', name: 'The planner', url: 'http://localhost:9/', finalUrl: 'http://localhost:9/', pageTitle: 'Planner', capturedAt: '2026-01-02T10:00:00Z', viewport: { width: 390, height: 844, dpr: 1, mobile: true }, script: [], frames: [{ t: 0, file: 'captures/shot/0.png', hash: 'x' }], durationSec: 3, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [] };
    const p = make(), surface = p.sequences.inner, plane = (source: object) => ({ id: 'p', source, size: [100, 100], pos: [0, 0, 0], rot: [0, 0, 0], opacity: 1, radius: 0, device: 'none', castShadow: true, lit: true });
    p.captures.shot = page;
    surface.tracks = [{ ...structuredClone(p.sequences.main.tracks[0]), clips: [captured('shot', 0, 30, 100, 100), video('b', 30, 30, 100, 100, { sourceIn: 4 })] as never }];
    p.sequences.main.tracks[0].clips = [{ ...video('a', 60, 60, 100, 100), kind: 'scene3d', planes: [plane({ type: 'sequence', sequenceId: 'inner' })], camera: { pos: [0, 0, 100], target: [0, 0, 0], fov: 30, roll: 0, aperture: 0 }, lights: [] } as never];
    const log = sourceLog(p, 'main', { cut });
    expect(log).toContain('## Website shots\n\n### The planner');
    expect(log).toContain('- Shown at 0:02.00–0:03.00');
    expect(log).toContain('/films/b.mov');
    expect(log).toContain('Source 0:04.00–0:05.00 used at 0:03.00–0:04.00');
  });
  it('lists every sound and never lets a spreadsheet run a name as a formula', () => {
    const csv = cueSheet(make(), 'main', 'tiktok').split('\r\n');
    expect(csv[0]).toBe('Start,End,Kind,Name,Source,Rights');
    expect(csv[1]).toMatch(/^0:00\.00,0:10\.00,Music,'=SUM\(A1\)/);
    expect(csv[2]).toContain('Made by CUT');
  });
  it('writes post copy and a plan from the cut alone', () => {
    expect(postCopyText(cut, make())).toContain('mic hum fix\n    Why: Said twice');
    expect(postCopyText(cut, make())).toContain('#audio');
    expect(testPlanText(cut, make())).toContain('- Post at the same hour.');
  });
  it('discloses the voice that is in the exported timeline, and keeps the reminder apart', () => {
    const p = make(); expect(postCopyText(cut, p)).not.toMatch(/DISCLOSURE|BEFORE YOU POST/);
    p.assets.song.origin = 'narration';
    expect(postCopyText(cut, p)).toContain('DISCLOSURE\nVoice: computer-generated.\n\nBEFORE YOU POST (for you, not part of the text)\nThis cut uses a computer voice.');
    expect(postCopyText(cut, p, 'other')).not.toContain('DISCLOSURE');
  });
});

describe('addresses that can open a private page', () => {
  const full = 'https://preview.example.com/app?_share=SECRET-1#access_token=SECRET-2', page = 'https://preview.example.com/app';
  const shot = (url: string): Capture => ({ id: 'shot', name: 'Bill', url, finalUrl: url, pageTitle: 'Tip Splitter', capturedAt: '2026-01-02T10:00:00Z', viewport: { width: 390, height: 844, dpr: 1, mobile: true }, script: [{ id: 's1', type: 'goto', value: url, label: 'Open' }], frames: [{ t: 0, file: 'captures/shot/0.png', hash: 'x' }], durationSec: 3, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [{ url: 'https://cdn.example.net/a.js?sig=SECRET-3', hash: 'h' }] }, status: 'ok', issues: [] });
  const shared = (url: string) => {
    const p = project({ width: 100, height: 100, duration: 90, assets: [asset('part', { kind: 'image', rights: { provenance: `Part of the website shot “Bill”, filmed from ${url}`, allowed: {} } })], visual: [[captured('shot', 0, 90, 100, 100)], [{ ...video('part', 0, 30, 100, 100), kind: 'image' } as never]] });
    p.captures.shot = shot(url);
    p.sites = [{ url, title: '', productName: '', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [{ url, title: '', fingerprint: '' }], claims: [{ text: 'Fair', url, verified: false }], capturedAt: '' }];
    p.evidence.e = { id: 'e', studio: 'website', kind: 'copy', roles: [], claim: 'Splits a bill', basis: 'observed', source: { captureId: 'shot', url }, strength: 1, context: [{ label: '', url } as never], data: { page: url } };
    p.sequences.main.markers = [{ id: 'm', frame: 1, label: 'Try it', kind: 'checkpoint', data: { url } } as never];
    p.sequences.main.tracks[0].clips[0].evidenceId = 'e';
    p.brief.notes = 'Like https://videos.example.org/watch?v=abc';
    return p;
  };
  it('are cut to the page in everything that is passed on, and the project keeps them', () => {
    const p = shared(full), log = sourceLog(p, 'main', { cut }), out = withoutKeys(projectForCut(p, 'main'));
    expect(log).not.toContain('SECRET');
    expect(log).toContain(`- Page: ${page} (“Tip Splitter”). The rest of the address is left out here, because it can be a private key`);
    expect(log).toContain(`filmed from ${page}`);
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect([out.sites[0].url, out.captures.shot.finalUrl, out.evidence.e.source.url, out.evidence.e.data.page]).toEqual([page, page, page, page]);
    expect(withoutKeys(p).brief.notes).toContain('watch?v=abc'); // an address that is not a filmed site is not CUT's to shorten
    expect(JSON.stringify(p).match(/SECRET-1/g)!.length).toBeGreaterThan(8);
  });
  it('are left alone when there is nothing to hide', () => {
    const p = shared('http://localhost:5173/app');
    p.captures.shot.fingerprint.resources = [];
    expect(withoutKeys(p)).toEqual(p);
    expect(sourceLog(p, 'main', { cut })).toContain('- Page: http://localhost:5173/app (“Tip Splitter”)\n');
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
  it('leaves out what was only meant for CUT, and the folders the recordings are in', () => {
    const p = make();
    p.brief = { ...p.brief, topic: 'mic hum', exclude: ['Dana’s salary'], notes: 'Do not tell the agency we may cancel' }; p.brand = { ...p.brand, avoid: ['redundancies'] }; p.settings = { research: 'on' };
    p.assets.a = { ...p.assets.a, file: { ...p.assets.a.file, path: '/Users/dana/Clients/Northwind takeover/a take.mov' }, rights: { provenance: 'Added by you from /Users/dana/Clients/Northwind takeover/a take.mov', allowed: {} } };
    p.looks = { x: { label: 'Used' }, y: { label: 'Learned from Rival leaked.mp4' } };
    p.sequences.main.markers = [{ id: 'm', frame: 0, kind: 'note', label: 'Taken out: “He still owes me money.”', data: { removed: { text: 'He still owes me money.' } } }, { id: 'n', frame: 3, kind: 'beat', label: 'Bar' }];
    const out = projectForCut(p, 'main'), text = JSON.stringify(out);
    expect(text).not.toMatch(/salary|agency|redundancies|dana|Northwind|Rival|owes/i);
    expect(out.assets.a.file).toMatchObject({ path: 'a take.mov', hash: 'a' }); expect(out.assets.a.rights.provenance).toBe('Added by you from a take.mov');
    expect(out.brief.topic).toBe('mic hum'); expect(out.sequences.main.markers.map((m) => m.id)).toEqual(['n']); expect(Object.keys(out.looks)).toEqual(['x']);
    expect(Project.safeParse(out).success).toBe(true); expect(p.brief.exclude).toHaveLength(1);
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
