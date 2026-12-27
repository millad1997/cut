/** Directs one real page into three platform cuts, exports one and looks at the results. Pictures land in .cut-test/director/cuts. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Capture, DEFAULT_RENDER, Project, type CutPlan, type Platform, type Rect, type StudioContext } from '@cut/core';
import { renderSequence, renderStill, StillRenderer } from '@cut/export';
import { ffmpeg, probe } from '@cut/media';
import { checkPixels, CutBuilder, cutScope, finishCut, recipeFor, writeLines, factsFrom, viewFor, type OpeningSpec } from '../src/index.ts';
import { evidence, idea, project } from './helpers.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), out = join(root, '.cut-test/director/cuts');
const viewport = { width: 390, height: 844, dpr: 3, mobile: true };
const DATES = { weekends: ['May 2–4', 'May 9–11', 'May 16–18', 'May 23–25', 'Jun 6–8', 'Jun 13–15', 'Jun 20–22', 'Jun 27–29'], people: ([['Ana', [1, 3, 4, 6, 8]], ['Ben', [2, 3, 6, 7]], ['Priya', [1, 3, 5, 6]], ['Tom', [3, 4, 6, 7, 8]], ['Yuki', [2, 3, 6, 8]], ['Omar', [1, 2, 6, 7]]] as const).map(([name, free]) => ({ name, free })) };
const TAPS = [1, 1.6, 2.2, 2.8, 3.4, 5.2];
let p: Project, rows: Rect, board: Rect, result: Rect;

beforeAll(async () => {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true })).newPage();
    const html = readFileSync(join(root, 'fixtures/sites/commonday/index.html'), 'utf8');
    await page.route('**/*', (r) => (r.request().url().includes('availability') ? r.fulfill({ json: DATES }) : r.fulfill({ contentType: 'text/html', body: html })));
    await page.goto('http://demo.local/');
    await page.waitForSelector('.row');
    const box = async (s: string): Promise<Rect> => { const b = (await page.locator(s).first().boundingBox())!; return [b.x, b.y, b.width, b.height]; };
    const frames: Capture['frames'] = [], events: Capture['events'] = [];
    const shoot = async (t: number) => { const file = `state${frames.length}.png`; await page.waitForTimeout(450); await page.screenshot({ path: join(out, file) }); frames.push({ t, file, hash: file }); };
    await shoot(0);
    for (let i = 0; i < 6; i++) { const row = page.locator('.row').nth(i), b = (await row.boundingBox())!; await row.tap(); events.push({ t: TAPS[i], type: 'tap', point: [b.x + 40, b.y + b.height / 2], label: DATES.people[i].name }); await shoot(TAPS[i] + 0.04); }
    board = await box('.board'); result = await box('.result'); rows = [board[0], board[1], board[2], board[3]];
    const base = project();
    p = { ...base, captures: { cap: Capture.parse({ id: 'cap', name: 'Picking everyone', url: 'http://demo.local', finalUrl: 'http://demo.local', capturedAt: '2026-01-01', viewport, script: [], frames, durationSec: 9, events, anchors: [], fingerprint: { text: '', dom: '', style: '' } }) },
      evidence: Object.fromEntries([evidence('e1', 'Six friends and 8 weekends are listed.', { roles: ['setup'] }), evidence('e2', '1 weekend works for all 6 friends: Jun 13–15.', { roles: ['payoff'], source: { captureId: 'cap', t0: 5.2 } }), evidence('e3', 'After 5 people, 2 weekends are left. Tapping the last person removes one.', { roles: ['turn'] })].map((e) => [e.id, e])) };
  } finally { await browser.close(); }
});

/** The smallest version of what a studio does: one story, laid out from the recipe. */
async function direct(dest: Platform): Promise<CutPlan> {
  const ctx: StudioContext = { project: p, projectDir: out, writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: () => {} };
  const story = idea({ evidence: ['e1', 'e2', 'e3'] }), recipe = recipeFor(dest, story, ctx);
  const b = new CutBuilder({ project: p, recipe, name: `${dest} cut`, scope: cutScope(ctx, story, dest) });
  const lines = await writeLines(ctx, { facts: factsFrom(Object.values(p.evidence)), lines: [
    { id: 'a', purpose: 'middle', fallback: 'Tap whoever is coming.' }, { id: 'b', purpose: 'turn', fallback: 'Now the last person.' }, { id: 'c', purpose: 'payoff', fallback: 'One weekend works for all six.' }, { id: 'd', purpose: 'ending', fallback: "Okay, who's booking it?" },
  ] });
  b.useBeat();
  const handoff = b.snap(3.1); b.openingUntil(handoff);
  const wide = b.viewFor('cap', rows, { withHook: true }), tight = b.viewFor('cap', result);
  b.captureClip('cap', { from: 0.7, to: 4, dur: b.snap(handoff + 3.4) - handoff, view: wide, beat: 'Everyone taps in', evidenceId: 'e1' });
  const mid = b.now;
  const last = b.captureClip('cap', { from: 4.4, to: 8.4, dur: 5.4, view: [{ view: wide, at: 0, hold: 1.2 }, { view: tight, at: 2.6 }], highlights: [{ rect: [result[0], result[1], result[2], result[3]], from: 3 }], beat: 'The last person', evidenceId: 'e2', transition: 'accent' });
  const paid = b.timeOf(last, 5.24)!;
  b.payoff({ at: paid, text: 'One weekend works for all six', evidenceId: 'e2' }); b.accent('reveal', paid);
  const end = b.endOnBar(2.8);
  if (recipe.captionPreset === 'subtitle') b.captionLines([{ text: lines[0], at: handoff + 0.2, to: mid - 0.1 }, { text: lines[1], at: mid + 0.1, to: paid }, { text: lines[2], at: paid + 0.7, to: paid + 3.2 }]);
  else { b.step(1, lines[0].replace(/\.$/, ''), { at: handoff + 0.1, to: mid - 0.1 }); b.captionLines([{ text: lines[2], at: paid + 0.8, to: paid + 2.4 }, ...(recipe.ending === 'button' || recipe.ending === 'question' ? [{ text: lines[3], at: paid + 2.6, to: end }] : [])]); }
  b.bed(); b.room();
  const openings: OpeningSpec[] = [
    { label: 'The mismatched rows', hypothesis: 'A visible constraint should keep more people past two seconds than the finished answer does.', build: (o, s) => { o.captureClip('cap', { from: 0, to: 0.9, hold: s - 0.9, view: wide, sounds: false }); o.hook('Six friends. Eight weekends. Can we even go?', { to: s, emphasis: 'Eight weekends' }); } },
    { label: 'The answer first', hypothesis: 'Seeing one highlighted date should raise early watch time if the how is the interesting part.', build: (o, s) => { o.captureClip('cap', { from: 5.3, to: 8, dur: s, view: wide, sounds: false }); o.hook('One weekend works for all six. Here is how.', { to: s, emphasis: 'One weekend' }); } },
    { label: 'The one who plans', hypothesis: 'Naming the planner should earn more sends than either picture-led opening.', build: (o, s) => { o.captureClip('cap', { from: 0, to: 0.9, hold: s - 0.9, view: viewFor([20, 230, 160, 290], [recipe.layout.picture[2], recipe.layout.picture[3]], { page: viewport, stage: b.stage(true) }), sounds: false }); o.hook('When you’re the only one planning the trip.', { to: s, emphasis: 'only one planning' }); } },
  ];
  return finishCut(ctx, { idea: story, recipe, builder: b, openings });
}
const withPlan = (plan: CutPlan): Project => Project.parse({ ...p, sequences: Object.fromEntries(plan.sequences.map((s) => [s.id, s])), cuts: [plan.cut] });

const draw = (project: Project, sequenceId: string, frame: number, width: number) => renderStill({ project, projectDir: out, sequenceId, frame, width, format: 'png' });

async function sheet(q: Project, seqId: string, name: string, n: number) {
  const seq = q.sequences[seqId], r = new StillRenderer({ project: q, projectDir: out, sequenceId: seqId, width: 300 }), W = 300, H = 533, c = createCanvas(n * (W + 8), H), x = c.getContext('2d');
  for (let i = 0; i < n; i++) x.drawImage(await loadImage(await r.draw(Math.round((i / (n - 1)) * (seq.duration - 1)), 'png')), i * (W + 8), 0);
  await r.close();
  writeFileSync(join(out, `${name}.png`), c.toBuffer('image/png'));
  return [...r.warnings];
}

describe('a page becomes three different cuts', () => {
  it('directs all three with nothing left to fix, and draws every opening', async () => {
    const plans = await Promise.all((['tiktok', 'reels', 'shorts'] as const).map(direct));
    expect(plans.map((x) => x.cut.warnings)).toEqual([[], [], []]);
    expect(new Set(plans.map((x) => x.cut.look)).size).toBe(3);
    for (const plan of plans) {
      const q = withPlan(plan);
      expect(await checkPixels(q, plan.cut, draw)).toEqual([]);
      expect(await sheet(q, plan.cut.sequenceId, plan.cut.destination, 9)).toEqual([]);
      for (const [i, v] of q.sequences[plan.cut.sequenceId].openings!.variants.entries()) await sheet(q, v.sequenceId, `${plan.cut.destination}-opening${i + 1}`, 3);
    }
  });
  it('measures words against the real picture', async () => {
    const b = new CutBuilder({ project: p, look: 'creator', destination: 'tiktok', name: 'Bare', scope: 'bare' });
    b.captureClip('cap', { from: 0, to: 3 });
    b.label('Weekends open', { at: 0, to: 3, style: { box: undefined, color: '#FFFFFF' } });
    const { sequence } = b.build(), plan = await direct('tiktok'), cut = { ...plan.cut, sequenceId: sequence.id };
    expect((await checkPixels({ ...p, sequences: { [sequence.id]: sequence } }, cut, draw)).join()).toMatch(/hard to read against the picture/);
  });
  it('exports a real file with continuous sound at a normal level', async () => {
    const plan = await direct('tiktok'), q = withPlan(plan), file = join(out, 'tiktok.mp4');
    const r = await renderSequence({ project: q, projectDir: out, sequenceId: plan.cut.sequenceId, settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.5 }, outFile: file });
    const info = await probe(file);
    expect(info.video!.durationSec).toBeCloseTo(q.sequences[plan.cut.sequenceId].duration / 30, 1); expect(info.audio).toBeTruthy(); expect(r.warnings).toEqual([]);
    expect(r.loudness!.lufs).toBeGreaterThan(-16); expect(r.loudness!.lufs).toBeLessThan(-12.5); expect(r.loudness!.truePeak).toBeLessThanOrEqual(-0.9);
    await ffmpeg(['-y', '-i', file, '-filter_complex', 'showwavespic=s=1600x300', '-frames:v', '1', join(out, 'tiktok-wave.png')]);
  });
});
