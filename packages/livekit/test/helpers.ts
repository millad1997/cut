import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createProject, makeSequence, makeTrack, type Capture, type CaptureClip, type Project, type Scene3DClip, type Sequence, type SequenceClip } from '@cut/core';

export interface TestSite { url: string; port: number; seen: { method: string; url: string; headers: IncomingMessage['headers'] }[]; close(): Promise<void> }
export async function site(answer: (req: IncomingMessage, res: ServerResponse) => void, port = 0): Promise<TestSite> {
  const seen: TestSite['seen'] = [], s = createServer((req, res) => { seen.push({ method: req.method!, url: req.url!, headers: req.headers }); answer(req, res); });
  await new Promise<void>((r) => s.listen(port, '127.0.0.1', r));
  const p = (s.address() as AddressInfo).port;
  return { url: `http://localhost:${p}/`, port: p, seen, close: () => new Promise((r) => { s.closeAllConnections(); s.close(() => r()); }) };
}
export const html = (res: ServerResponse, body: string, headers: Record<string, string | string[]> = {}): void => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }).end(body); };

/** Three taps on a phone page; the second one is what the film is about. */
export const capture = (extra: Partial<Capture> = {}): Capture => ({
  id: 'cap_a', name: 'Demo', url: 'http://localhost:9/', finalUrl: 'http://localhost:9/', pageTitle: 'Demo', capturedAt: '2026-01-01T00:00:00Z', viewport: { width: 400, height: 800, dpr: 2, mobile: true },
  script: [
    { id: 'wait', type: 'hold', value: '500', label: 'Before' },
    { id: 'one', type: 'tap', label: 'Tap One', target: { selector: '#one', role: 'button', name: 'One' }, waitFor: { selector: '#out', text: '1 chosen' } },
    { id: 'two', type: 'tap', label: 'Tap Two', target: { selector: '#two', role: 'button', name: 'Two' }, waitFor: { selector: '#out', text: 'Done' }, expect: { selector: '#out', text: 'Done' } },
    { id: 'end', type: 'hold', value: '1000', label: 'The result' },
  ],
  frames: [0, 1.05, 1.2, 2.55, 2.7].map((t, i) => ({ t, file: `captures/cap_a/${i}.png`, hash: `h${i}` })), durationSec: 4,
  events: [
    { t: 1, type: 'tap', stepId: 'one', point: [200, 120], rect: [100, 100, 200, 40] }, { t: 1.1, type: 'change', stepId: 'one', text: '1 chosen' }, { t: 1.6, type: 'settle', stepId: 'one' },
    { t: 2.5, type: 'tap', stepId: 'two', point: [200, 320], rect: [100, 300, 200, 40] }, { t: 2.6, type: 'change', stepId: 'two', text: 'Done' }, { t: 3.1, type: 'settle', stepId: 'two' },
  ],
  anchors: [{ id: 'result', label: 'Result', target: { selector: '#out' }, track: [{ t: 0, rect: [20, 600, 360, 60] }], text: [{ t: 0, text: 'Nothing yet' }, { t: 1.1, text: '1 chosen' }, { t: 2.6, text: 'Done' }] }],
  layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [], ...extra,
});
export const clip = (extra: Partial<CaptureClip> = {}): CaptureClip => ({
  id: 'clip_a', kind: 'capture', name: 'Shot', start: 0, duration: 120, locked: false, enabled: true, blend: 'normal', effects: [], captureId: 'cap_a', timeMap: [{ f: 0, s: 0 }, { f: 120, s: 4 }], box: [800, 1200], view: [200, 400, 400],
  transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, pointer: { style: 'touch', color: '#fff', size: 1, travel: 12 }, device: 'none', radius: 40, highlights: [], ...extra,
});
export const film = (clips: (CaptureClip | SequenceClip | Scene3DClip)[], extra: Partial<Sequence> = {}): Sequence => ({ ...makeSequence({ id: 'seq_a', name: 'Film', width: 1080, height: 1920, duration: 120, tracks: [makeTrack('visual', 'Picture', clips)] }), ...extra });
export function project(sequences: Sequence[], captures: Capture[] = [capture()]): Project {
  const p = createProject('Test', {}, 'prj_test');
  for (const s of sequences) p.sequences[s.id] = s;
  for (const c of captures) p.captures[c.id] = c;
  return p;
}
