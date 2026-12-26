import { Capture, createProject, type Asset, type Evidence, type Project, type StoryIdea } from '@cut/core';

export const viewport = { width: 390, height: 844, dpr: 3, mobile: true };
export const capture = (o: Partial<Capture> = {}): Capture => Capture.parse({
  id: 'cap', name: 'Pick a date', url: 'http://localhost', finalUrl: 'http://localhost', capturedAt: '2026-01-01', viewport, script: [], frames: [{ t: 0, file: 'a.png', hash: 'a' }], durationSec: 8,
  events: [{ t: 1, type: 'tap', point: [60, 260], label: 'Ana' }, { t: 2, type: 'tap', point: [330, 300], label: 'Ben' }, { t: 6, type: 'tap', point: [60, 494], label: 'Omar' }],
  anchors: [{ id: 'result', label: 'Result', target: { selector: '#r' }, track: [{ t: 0, rect: null }, { t: 6.2, rect: [14, 543, 362, 124] }] }], fingerprint: { text: '', dom: '', style: '' }, ...o,
});
export const asset = (id: string, o: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `${id}.mp4`, origin: 'import', file: { path: `/x/${id}.mp4`, scope: 'original' }, video: { width: 1920, height: 1080, rotation: 0, durationSec: 20, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 20, startSec: 0 }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {}, ...o });
export const evidence = (id: string, claim: string, o: Partial<Evidence> = {}): Evidence => ({ id, studio: 'website', kind: 'state', roles: [], claim, basis: 'observed', source: { captureId: 'cap' }, strength: 0.8, context: [], data: {}, ...o });
export const idea = (o: Partial<StoryIdea> = {}): StoryIdea => ({
  id: 'idea1', studio: 'website', title: 'One weekend survives', archetype: 'challenge', hook: 'Six friends. Eight weekends. Can we even go?', firstFrame: 'Mismatched rows', viewer: 'The friend who plans every trip', payoff: 'Only one weekend works for all six',
  shareLine: 'This is our group chat every summer', whyWatch: 'You want to know whether any date survives', sourceNote: '', evidence: ['e1', 'e2'], beats: [{ role: 'hook', evidenceId: 'e1', line: '', note: '' }, { role: 'payoff', evidenceId: 'e2', line: '', note: '' }], score: { total: 0, parts: {} }, evergreen: true, status: 'proposed', writer: 'rules', ...o,
});
export function project(o: Partial<Project> = {}): Project {
  const p = createProject('Test', {}, 'prj_test');
  const list = [evidence('e1', 'Six friends and 8 weekends are listed.', { roles: ['hook', 'setup'] }), evidence('e2', 'Only one weekend works for all six friends.', { roles: ['payoff'], source: { captureId: 'cap', t0: 6.2 } })];
  return { ...p, captures: { cap: capture() }, assets: { vid: asset('vid') }, evidence: Object.fromEntries(list.map((e) => [e.id, e])), ...o };
}
