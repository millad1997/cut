/** A small filmed page, drawn from code: four guests, five dishes, one answer. Layers and frames come from the same drawing, as they would from a browser. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { createProject, type Capture, type DomLayer, type Evidence, type Project, type Rect, type StudioContext } from '@cut/core';

export const GUESTS = ['Ada', 'Ben', 'Cleo', 'Dina'], DISHES = ['Soup', 'Pasta', 'Curry', 'Tacos', 'Salad'];
const VIEW = { width: 640, height: 480, dpr: 2, mobile: false }, BOARD: Rect = [120, 70, 400, 220], RESULT: Rect = [120, 306, 400, 80];
const row = (i: number): Rect => [136, 110 + i * 42, 368, 34], head = (i: number): Rect => [250 + i * 50, 82, 44, 20], cell = (g: number, d: number): Rect => [250 + d * 50, 113 + g * 42, 44, 28];
type Pen = ReturnType<ReturnType<typeof createCanvas>['getContext']>;
const box = (x: Pen, r: Rect, c: string, radius = 6) => { x.fillStyle = c; x.beginPath(); x.roundRect(r[0], r[1], r[2], r[3], radius); x.fill(); };

export interface Made { project: Project; dir: string; ctx: StudioContext }
/** `left[n]` dishes remain after n guests; the last number decides the outcome. */
export async function makeProject(o: { left?: number[]; dark?: boolean } = {}): Promise<Made> {
  const left = o.left ?? [5, 4, 3, 2, 1], dir = await mkdtemp(join(tmpdir(), 'cut-film-')), n = GUESTS.length, end = left.at(-1)!, answer = 2, said = (k: number) => (k < n ? `${left[k]} dishes left` : end === 1 ? `1 dish suits all ${n} · ${DISHES[answer]}` : `${end} dishes suit all ${n}`);
  const stays = (d: number, k: number) => (d === answer ? left[k] > 0 : [0, 1, 3, 4].indexOf(d) < left[k] - 1);
  const parts: { id: string; label: string; r: Rect; depth: number; paint: (x: Pen, k: number) => void }[] = [
    { id: 'board', label: 'Guests', r: BOARD, depth: 1, paint: (x, k) => { box(x, BOARD, '#ffffff', 14); GUESTS.forEach((g, i) => { box(x, [140, 118 + i * 42, 18, 18], i < k ? '#1f3b57' : '#d5dbe1', 5); x.fillStyle = '#14212e'; x.font = '600 15px Inter'; x.fillText(g, 168, 132 + i * 42); }); DISHES.forEach((d, i) => { if (i === answer) return; x.fillStyle = stays(i, k) ? '#14212e' : '#b9c2ca'; x.font = '500 12px Inter'; x.fillText(d, head(i)[0] + 4, 96); }); for (let g = 0; g < n; g++) DISHES.forEach((_, d) => { if (d !== answer) box(x, cell(g, d), stays(d, k) ? '#a9d3c2' : '#eceff1'); }); } },
    { id: 'head', label: DISHES[answer], r: head(answer), depth: 2, paint: (x) => { x.fillStyle = '#c2410c'; x.font = '600 12px Inter'; x.fillText(DISHES[answer], head(answer)[0] + 4, 96); } },
    ...GUESTS.map((_, g) => ({ id: `cell${g}`, label: 'cell', r: cell(g, answer), depth: 2, paint: (x: Pen, k: number) => box(x, cell(g, answer), k === n && end === 1 ? '#f59e0b' : stays(answer, k) ? '#a9d3c2' : '#eceff1') })),
    { id: 'result', label: 'Result', r: RESULT, depth: 1, paint: (x, k) => { box(x, RESULT, k === n ? (end ? '#f59e0b' : '#7f1d1d') : '#1f3b57', 14); x.fillStyle = k === n && end ? '#14212e' : '#ffffff'; x.font = '700 24px Inter'; x.fillText(said(k).split(' · ')[0], 140, 354); } },
  ];
  const paper = o.dark ? '#0d1420' : '#eef1f4', canvas = (w: number, h: number) => { const c = createCanvas(w * VIEW.dpr, h * VIEW.dpr), x = c.getContext('2d'); x.scale(VIEW.dpr, VIEW.dpr); return { c, x }; };
  const base = (x: Pen) => { x.fillStyle = paper; x.fillRect(0, 0, VIEW.width, VIEW.height); x.fillStyle = o.dark ? '#e8edf2' : '#14212e'; x.font = '700 30px Inter'; x.fillText('What can we all eat?', 120, 44); };
  mkdirSync(join(dir, 'captures/cap'), { recursive: true });
  const save = (c: ReturnType<typeof createCanvas>, name: string) => { writeFileSync(join(dir, 'captures/cap', name), c.encodeSync('png')); return `captures/cap/${name}`; };
  const states = Array.from({ length: n + 1 }, (_, k) => { const { c, x } = canvas(VIEW.width, VIEW.height); base(x); for (const p of parts) p.paint(x, k); return save(c, `s${k}.png`); });
  const DUR = 1 + n * 0.7 + 2, ground = canvas(VIEW.width, VIEW.height);
  base(ground.x);
  const layers: DomLayer[] = [{ id: `page@${DUR}`, label: 'Page', target: { selector: 'html' }, file: save(ground.c, 'ground.png'), rect: [0, 0, VIEW.width, VIEW.height], depth: 0, verified: { ok: true, diff: 0 } }];
  for (const p of parts) { const r: Rect = [p.r[0] - 36, p.r[1] - 36, p.r[2] + 72, p.r[3] + 72], { c, x } = canvas(r[2], r[3]); x.translate(-r[0], -r[1]); p.paint(x, n); layers.push({ id: `${p.id}@${DUR}`, label: p.label, target: { selector: `#${p.id}` }, file: save(c, `${p.id}.png`), rect: r, depth: p.depth, verified: { ok: true, diff: 0 } }); }
  const steps = GUESTS.map((g, i) => ({ id: `tap-${i}`, g, t: 1 + i * 0.7 }));
  const capture: Capture = {
    id: 'cap', name: 'Dinner (desktop)', url: 'http://localhost:9/', finalUrl: 'http://localhost:9/', pageTitle: 'Tablewise', capturedAt: '2026-01-01T00:00:00Z', viewport: VIEW, script: steps.map((s) => ({ id: s.id, type: 'tap', target: { selector: `#${s.id}`, text: s.g }, label: `Tap ${s.g}` })),
    frames: states.map((file, k) => ({ t: k ? steps[k - 1].t + 0.1 : 0, file, hash: `h${k}` })), durationSec: DUR,
    events: steps.flatMap((s, i) => { const r = row(i); return [{ t: s.t, type: 'tap' as const, stepId: s.id, point: [r[0] + 40, r[1] + 17] as [number, number], rect: r }, { t: s.t + 0.6, type: 'settle' as const, stepId: s.id }]; }),
    anchors: [{ id: 'result', target: { selector: '#result' }, label: 'Result', track: [{ t: 0, rect: RESULT }], text: states.map((_, k) => ({ t: k ? steps[k - 1].t + 0.1 : 0, text: said(k) })) }, { id: 'options', target: { selector: '#options' }, label: 'Dishes', track: [{ t: 0, rect: [250, 82, 244, 20] }], text: [] }, ...(end === 1 ? [{ id: 'answer', target: { selector: '#head' }, label: DISHES[answer], track: [{ t: 0, rect: head(answer) }], text: [] }] : [])],
    layers, fingerprint: { text: '', dom: 'd', style: '', resources: [] }, status: 'ok', issues: [],
  };
  const facts = {
    demoId: 'd', kind: 'toggles', title: 'Guests', angle: 'desktop', repeatable: true, varies: false, inputs: { label: 'Guests', count: n, names: GUESTS, one: 'guest', many: 'guests', sure: true, from: 'label', used: n }, options: { label: 'Dishes', count: 5, names: DISHES, one: 'dish', many: 'dishes', sure: true, from: 'label' },
    steps: steps.map((s, i) => ({ id: s.id, label: `Tap ${s.g}`, action: 'tap', name: s.g, t0: s.t, t1: s.t + 0.6, left: left[i + 1], leftNames: [], said: said(i + 1) })),
    outcome: { type: end === 1 ? 'one' : end === 0 ? 'none' : 'several', left: end, of: 5, names: end === 1 ? [DISHES[answer]] : [], said: said(n), before: said(0), t0: steps.at(-1)!.t + 0.6, t1: DUR, anchor: 'result', consistent: true }, contrast: null, without: [],
  };
  const ev = (id: string, e: Partial<Evidence>): Evidence => ({ id, studio: 'website', kind: 'interaction', roles: [], claim: '', basis: 'observed', source: { captureId: 'cap' }, strength: 0.8, context: [], data: {}, ...e });
  const p = createProject('Tablewise', {}, 'prj_filmtest');
  p.sites = [{ url: capture.url, title: 'Tablewise', productName: 'Tablewise', description: '', promise: '', audience: '', problem: '', colors: [paper, '#1f3b57', '#f59e0b', '#14212e'], fonts: ['Inter'], interactive: true, pages: [], claims: [], capturedAt: capture.capturedAt }];
  p.captures.cap = capture;
  for (const e of [ev('setup', { kind: 'state', roles: ['setup'], claim: 'Tablewise shows 4 guests and 5 dishes.', data: facts }), ev('proof', { roles: ['proof', 'payoff'], strength: 1, claim: end === 1 ? `Choosing all 4 guests leaves 1 of 5 dishes: ${DISHES[answer]}.` : end === 0 ? 'Choosing all 4 guests leaves none of the 5 dishes.' : `Choosing all 4 guests leaves ${end} of 5 dishes.`, source: { captureId: 'cap', t0: 1, t1: DUR, quote: said(n) }, data: facts }), ev('title', { kind: 'copy', basis: 'quoted', claim: 'The headline of Tablewise reads "What can we all eat?"', source: { captureId: 'cap', quote: 'What can we all eat?', rect: [120, 20, 330, 32] }, data: { role: 'headline' } })]) p.evidence[e.id] = e;
  return { project: p, dir, ctx: { project: p, projectDir: dir, writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: () => {} } };
}
