/** One real website and one real recording, from files to a finished film. Needs a browser, ffmpeg and the speech model. Results land in .cut-test/combined/int-*. */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_RENDER, openProject, type CutPlan, type StoryIdea, type StudioContext } from '@cut/core';
import { renderSequence } from '@cut/export';
import { ffmpeg, probe } from '@cut/media';
import { transcribe } from '@cut/speech';
import { studio } from '../src/index.ts';
import { pressesIn } from '../src/measure.ts';
import { shapeOf } from '../src/stories.ts';
import { context, FOOTAGE, openBench, OUT, withPlans } from './bench.ts';

/** Filming a site and listening to a minute of talk takes a while on a busy machine. */
const LONG = 900_000;
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
async function project(name: string, site: string, common: 'one' | 'none', clip: 'founder' | 'interview'): Promise<{ ctx: StudioContext; ideas: StoryIdea[]; good: StoryIdea[] }> {
  const dir = join(FOOTAGE, clip);
  if (!existsSync(dir)) await (await import(`../../../fixtures/footage/${clip}.mjs`))[clip](dir);
  rmSync(join(OUT, name), { recursive: true, force: true });
  const b = await openBench(name, { site, common, clips: [join(dir, clip === 'founder' ? 'IMG_3310.mp4' : 'interview_wide.mp4')] }), ctx = context(b.project, b.dir), ideas = await studio.propose(ctx);
  b.project.ideas = ideas;
  return { ctx, ideas, good: ideas.filter((i) => i.status !== 'rejected') };
}
const made = (ctx: StudioContext, plan: CutPlan) => { const p = withPlans(ctx.project, [plan]); openProject(JSON.parse(JSON.stringify(p))); return p; };
async function heard(ctx: StudioContext, plan: CutPlan, name: string): Promise<{ text: string; film: string }> {
  const film = join(OUT, `${name}.mp4`), r = await renderSequence({ project: made(ctx, plan), projectDir: ctx.projectDir, sequenceId: plan.cut.sequenceId, settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.4 }, outFile: film });
  expect(r.warnings).toEqual([]); expect(r.loudness!.lufs).toBeGreaterThan(-16); expect(r.loudness!.truePeak).toBeLessThanOrEqual(-0.9);
  const wav = join(OUT, `${name}.wav`);
  await ffmpeg(['-y', '-i', film, '-ar', '48000', '-ac', '2', wav]);
  return { film, text: words((await transcribe(wav, { assetId: 'export' })).words.map((w) => w.text).join(' ')).join(' ') };
}

describe('somebody explaining a product, with the product', () => {
  let s: Awaited<ReturnType<typeof project>>;
  beforeAll(async () => { s = await project('int-one', 'commonday', 'one', 'founder'); }, LONG);
  it('finds several stories and directs three of them differently', async () => {
    expect(s.good.length).toBeGreaterThanOrEqual(5);
    const plans = await Promise.all(studio.pick(s.ctx, s.ideas).map((p) => studio.direct(s.ctx, s.good.find((i) => i.id === p.ideaId)!, { destination: p.destination })));
    expect(new Set(plans.map((p) => p.cut.look)).size).toBe(3);
    for (const p of plans) for (const q of p.sequences) for (const x of pressesIn(q, s.ctx.project.captures)) { expect(Math.abs(x.heard! - x.seen), `${p.cut.name} ${x.name}`).toBeLessThanOrEqual(2); expect(x.answered! - x.seen, `${p.cut.name} ${x.name}`).toBeLessThanOrEqual(5); }
    for (const p of plans) { made(s.ctx, p); expect(p.sequences[0].openings!.variants).toHaveLength(3); expect(p.cut.warnings.filter((w) => /sits under|sits straight|overlap|contrast|not in the source|empty|covers|readable|never seen or heard|heard\. Make/.test(w)), p.cut.name).toEqual([]); }
  });
  it('is heard once, whole and in order in the finished film', async () => {
    const plan = await studio.direct(s.ctx, s.good.find((i) => shapeOf(i) === 'punch')!, { destination: 'tiktok' }), { text, film } = await heard(s.ctx, plan, 'int-one-punch'), info = await probe(film);
    expect(info.video!.durationSec).toBeCloseTo(plan.sequences[0].duration / 30, 1); expect(info.audio).toBeTruthy();
    expect(text).toMatch(/^last year six of us tried to pick one weekend watch what happens when i add sam.*one weekend left for all six of us.*sam still has not replied$/);
    for (const once of ['watch what', 'weekend left', 'not replied']) expect(text.split(once)).toHaveLength(2);
    expect(text).not.toMatch(/\bten\b|\b10\b/);
  }, LONG);
});
describe('the same recording after the product changed', () => {
  it('leaves out the success the page no longer shows', async () => {
    const s = await project('int-none', 'commonday', 'none', 'founder');
    for (const i of s.good) expect(i.payoff).toMatch(/^None/);
    const [pick] = studio.pick(s.ctx, s.ideas), plan = await studio.direct(s.ctx, s.good.find((i) => i.id === pick.ideaId)!, { destination: pick.destination }), { text } = await heard(s.ctx, plan, 'int-none-first');
    // Everything said after the old result was about the old result, and ends up on neither sound nor screen.
    expect(text).not.toMatch(/left|booked|replied/); expect(text).toMatch(/when i add sam$/); expect(plan.cut.warnings.join(' ')).toMatch(/now shows none left.*“Sam still has not replied.” .* was left out/);
    expect(plan.sequences[0].tracks.flatMap((t) => t.clips).some((c) => c.kind === 'text' && c.text === 'No weekend works.')).toBe(true);
  }, LONG);
});
describe('a recording about something else', () => {
  it('is not joined to the website', async () => {
    const s = await project('int-odd', 'shelfmath', 'one', 'interview');
    expect(s.good).toEqual([]); expect(s.ideas[0].rejectedReason).toMatch(/different things/);
  }, LONG);
});
