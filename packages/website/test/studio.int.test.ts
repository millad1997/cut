/** Films test sites, directs them and looks at the results. Pictures land in .cut-test/website-studio/int. */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createProject, DEFAULT_RENDER, Project, type CutPlan } from '@cut/core';
import { checkPixels } from '@cut/director';
import { renderSequence, renderStill } from '@cut/export';
import { probe } from '@cut/media';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyzeSite, studio } from '../src/index.ts';
import { serveSites } from './server.ts';
import { context } from './studio-project.ts';

const out = join(import.meta.dirname, '../../../.cut-test/website-studio/int');
let srv: Awaited<ReturnType<typeof serveSites>>;
beforeAll(async () => { await rm(out, { recursive: true, force: true }); srv = await serveSites(); });
afterAll(() => srv.close());

async function read(path: string): Promise<{ project: Project; dir: string }> {
  const dir = join(out, path.replace(/\W+/g, '-')); await mkdir(dir, { recursive: true });
  const r = await analyzeSite({ url: `${srv.url}/${path}`, projectDir: dir }), p = createProject(r.site.productName);
  return { dir, project: { ...p, sites: [r.site], captures: Object.fromEntries(r.captures.map((c) => [c.id, c])), evidence: Object.fromEntries(r.evidence.map((e) => [e.id, e])) } };
}
const withPlan = (p: Project, plan: CutPlan): Project => Project.parse({ ...p, evidence: { ...p.evidence, ...Object.fromEntries((plan.evidence ?? []).map((e) => [e.id, e])) }, sequences: Object.fromEntries(plan.sequences.map((s) => [s.id, s])), cuts: [plan.cut] });
async function sheet(q: Project, dir: string, name: string): Promise<void> {
  const seq = q.sequences[q.cuts[0].sequenceId], n = 10, cv = createCanvas(n * 206, 356);
  for (let i = 0; i < n; i++) cv.getContext('2d').drawImage(await loadImage(await renderStill({ project: q, projectDir: dir, sequenceId: seq.id, frame: Math.round((i / (n - 1)) * (seq.duration - 1)), width: 200, format: 'png' })), i * 206, 0);
  await writeFile(join(out, `${name}.png`), cv.toBuffer('image/png'));
}

describe('from an address to cuts', () => {
  it.each([['solver/?answer=none', /none of the seven dishes/i], ['filter/', /walks/i], ['static/', /“/]])('%s', async (path, payoff) => {
    const { project, dir } = await read(path), ctx = context(project, dir);
    project.ideas = await studio.propose(ctx);
    const picks = studio.pick(ctx, project.ideas);
    expect(picks).toHaveLength(3); expect(new Set(picks.map((x) => x.ideaId)).size).toBe(3);
    expect(project.ideas.find((i) => i.id === picks[0].ideaId)!.payoff).toMatch(payoff);
    for (const x of picks) {
      const plan = await studio.direct(ctx, project.ideas.find((i) => i.id === x.ideaId)!, { destination: x.destination }), q = withPlan(project, plan);
      expect(plan.cut.warnings, x.destination).toEqual([]);
      expect(await checkPixels(q, plan.cut, (p, sequenceId, frame, width) => renderStill({ project: p, projectDir: dir, sequenceId, frame, width, format: 'png' }))).toEqual([]);
      await sheet(q, dir, `${path.replace(/\W+/g, '-')}-${x.destination}`);
      if (path.startsWith('solver') && x.destination === 'reels') {
        const file = join(out, 'solver-none-reel.mp4'), r = await renderSequence({ project: q, projectDir: dir, sequenceId: plan.cut.sequenceId, settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.5 }, outFile: file }), info = await probe(file);
        expect(r.warnings).toEqual([]); expect(info.video!.durationSec).toBeCloseTo(plan.sequences[0].duration / 30, 1); expect(info.audio).toBeTruthy();
        expect(r.loudness!.lufs).toBeGreaterThan(-16); expect(r.loudness!.truePeak).toBeLessThanOrEqual(-0.9);
      }
    }
  });
});
