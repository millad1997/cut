/** Builds projects around invented demonstrations, so story and direction are tested on data no production code could know. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { Capture, Evidence, createProject, type NarrationResult, type Narrator, type Project, type Rect, type StudioContext } from '@cut/core';
import type { DemoFacts, FactStep } from '../src/evidence.ts';
import { countOf } from '../src/words.ts';

export interface Choosing { inputs: [one: string, many: string, names: string[]]; options: [one: string, many: string, names: string[]]; /** Which options each input still allows. */ allows: number[][]; site?: string }
const W = 402, H = 874, DPR = 2, row = (i: number): Rect => [20, 200 + i * 48, 360, 42], STATED: Rect = [14, 600, 374, 110];

function picture(file: string, on: number, d: Choosing, left: number[]): void {
  const cv = createCanvas(W * DPR, H * DPR), x = cv.getContext('2d');
  x.scale(DPR, DPR); x.fillStyle = '#f4f1ea'; x.fillRect(0, 0, W, H);
  d.inputs[2].forEach((n, i) => { const [rx, ry, rw, rh] = row(i); x.fillStyle = i < on ? '#1f5c46' : '#ffffff'; x.fillRect(rx, ry, rw, rh); x.fillStyle = i < on ? '#ffffff' : '#222222'; x.font = '16px sans-serif'; x.fillText(n, rx + 10, ry + 27); });
  x.fillStyle = '#20322b'; x.fillRect(...STATED); x.fillStyle = '#ffffff'; x.font = '38px sans-serif'; x.fillText(`${left.length} ${left.length === 1 ? d.options[0] : d.options[1]}`, 34, 670);
  writeFileSync(file, cv.toBuffer('image/png'));
}

/** Choosing inputs one after another, the last one taken back and chosen again. */
export function choosing(d: Choosing, dir?: string): Project {
  const n = d.inputs[2].length, all = d.options[2].map((_, i) => i), left = (k: number) => all.filter((o) => d.allows.slice(0, k).every((a) => a.includes(o))), names = (k: number) => left(k).map((o) => d.options[2][o]);
  const said = (k: number) => `${left(k).length} ${left(k).length === 1 ? d.options[0] : d.options[1]}`, p = createProject('Invented', {}, 'prj_invented');
  const frames: Capture['frames'] = [], events: Capture['events'] = [], track = (rect: Rect) => [{ t: 0, rect }], text: { t: number; text: string }[] = [{ t: 0, text: said(0) }];
  const shoot = (t: number, on: number) => { const file = `s${on}.png`; if (dir && !frames.some((f) => f.file === file)) picture(join(dir, file), on, d, left(on)); frames.push({ t, file, hash: `h${on}` }); };
  if (dir) mkdirSync(dir, { recursive: true });
  shoot(0, 0);
  const steps: FactStep[] = [], tap = (id: string, name: string, i: number, at: number, on: number) => {
    events.push({ t: at, type: 'tap', stepId: id, point: [200, row(i)[1] + 21], rect: row(i), label: name }, { t: at + 0.13, type: 'change', stepId: id, rect: STATED, text: said(on), label: 'Result' }, { t: at + 0.6, type: 'settle', stepId: id, label: name });
    shoot(at + 0.1, on); text.push({ t: at + 0.13, text: said(on) });
    steps.push({ id, label: `Tap ${name}`, action: 'tap', name, t0: at, t1: at + 0.6, left: left(on).length, leftNames: names(on), said: said(on) });
  };
  d.inputs[2].forEach((name, i) => tap(`tap-${i}`, name, i, 0.9 + i * 0.7, i + 1));
  const last = d.inputs[2][n - 1], end = 0.9 + n * 0.7, done = end + 2.4;
  tap(`tap-${n - 1}-off`, last, n - 1, done, n - 1); tap(`tap-${n - 1}-on`, last, n - 1, done + 2, n);
  const type = (k: number) => (left(k).length === 0 ? 'none' : left(k).length === 1 ? 'one' : 'several') as 'none' | 'one' | 'several', set = ([one, many, list]: [string, string, string[]]) => ({ label: many, count: list.length, names: list, one, many, sure: true, from: 'label' as const });
  const facts: DemoFacts = {
    demoId: 'toggles-x', kind: 'toggles', title: d.inputs[1], angle: 'phone', repeatable: true, varies: false, inputs: { ...set(d.inputs), used: n }, options: set(d.options), steps,
    outcome: { type: type(n), left: left(n).length, of: all.length, names: names(n), said: said(n), before: said(0), t0: end, t1: done, anchor: 'result', consistent: true },
    contrast: { what: `without ${last}`, name: last, type: type(n - 1), left: left(n - 1).length, names: names(n - 1), said: said(n - 1), t0: done + 0.6, t1: done + 2 }, without: [],
  };
  p.captures.cap = Capture.parse({
    id: 'cap', name: `${d.inputs[1]} (phone)`, url: 'http://invented.test/', finalUrl: 'http://invented.test/', capturedAt: '2026-01-01', viewport: { width: W, height: H, dpr: DPR, mobile: true }, script: [], frames, durationSec: done + 4.4, events, fingerprint: { text: '', dom: '', style: '' },
    anchors: [{ id: 'result', label: 'Result', target: { selector: '#r' }, track: track(STATED), text }, { id: 'options', label: d.options[1], target: { selector: '#o' }, track: track([20, 160, 360, 30]) }, ...d.inputs[2].map((name, i) => ({ id: `control-${i}`, label: name, target: { selector: `#c${i}` }, track: track(row(i)) }))],
  });
  const ev = (id: string, o: Partial<Evidence>) => { p.evidence[id] = Evidence.parse({ id, studio: 'website', kind: 'interaction', roles: [], claim: '', basis: 'observed', source: { captureId: 'cap', t0: 0.9, t1: done }, strength: 0.9, context: [], data: facts, ...o }); };
  const count = (k: number) => countOf(k, { one: d.options[0], many: d.options[1] });
  ev('setup', { kind: 'state', roles: ['hook', 'setup'], claim: `It shows ${n} ${d.inputs[1]} and ${all.length} ${d.options[1]}.` });
  ev('main', { roles: ['proof', 'payoff'], claim: left(n).length ? `Choosing all ${n} ${d.inputs[1]} leaves ${left(n).length} of ${all.length} ${d.options[1]}: ${names(n).join(' and ')}.` : `Choosing all ${n} ${d.inputs[1]} leaves none of the ${all.length} ${d.options[1]}.` });
  if (left(n).length !== left(n - 1).length) ev('turn', { roles: ['turn'], claim: `Adding ${last} takes it from ${count(left(n - 1).length)} to ${left(n).length || 'none'}.` });
  ev('without', { kind: 'comparison', roles: ['problem'], claim: `Without ${last}, ${count(left(n - 1).length)} ${left(n - 1).length === 1 ? 'is' : 'are'} left: ${names(n - 1).join(' and ')}.` });
  p.sites = [{ url: 'http://invented.test/', title: d.site ?? 'Roster', productName: d.site ?? 'Roster', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01' }];
  return p;
}

export const VOLUNTEERS: Choosing = { inputs: ['volunteer', 'volunteers', ['Nadia', 'Piotr', 'Wen', 'Ollie']], options: ['shift', 'shifts', ['Dawn', 'Noon', 'Dusk', 'Midnight', 'Late']], allows: [[0, 1, 2, 4], [1, 2, 4], [1, 2], [2]] };
/** The same roster with a last person who leaves nothing, or changes nothing. */
export const withLast = (allows: number[]): Choosing => ({ ...VOLUNTEERS, allows: [...VOLUNTEERS.allows.slice(0, -1), allows] });

export const context = (project: Project, projectDir = '/nowhere', narrator: Narrator | null = null): StudioContext => ({ project, projectDir, writer: null, narrator, research: null, signal: new AbortController().signal, onProgress: () => {} });

/** A narrator that keeps time without making a sound. */
export const quietNarrator: Narrator = {
  id: 'quiet', label: 'Quiet', local: true, voices: [],
  speak: async ({ lines }): Promise<NarrationResult> => {
    let t = 0.1;
    const out = lines.map((l) => { const words = l.text.split(' ').map((text) => { const t0 = t, t1 = t + 0.08 + text.length * 0.055; t = t1 + 0.03; return { t0, t1, text }; }), line = { id: l.id, text: l.text, t0: words[0].t0, t1: words.at(-1)!.t1, words }; t += 0.4; return line; });
    return { lines: out, asset: { id: 'voice', kind: 'audio', name: 'Voice', origin: 'narration', file: { path: 'voice.wav', scope: 'project' }, audio: { streams: 1, channels: 1, sampleRate: 48000, durationSec: t + 1, startSec: 0 }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {} } };
  },
};
