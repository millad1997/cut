/** Discovers, directs and exports from files alone. Needs ffmpeg, the speech models and a browser. Pictures and films land in .cut-test/footage-studio. */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { clipEnd, DEFAULT_RENDER, Project, type CutPlan, type StoryIdea, type StudioContext } from '@cut/core';
import { renderSequence } from '@cut/export';
import { ffmpeg, probe } from '@cut/media';
import { transcribe } from '@cut/speech';
import { analyzeFootage, studio } from '../src/index.ts';
import { FOOTAGE, OUT, openBench } from './bench.ts';

const contextOf = (project: Project, dir: string): StudioContext => ({ project, projectDir: dir, writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: () => {} });
async function study(name: 'repair' | 'marbles' | 'interview' | 'founder') {
  if (!existsSync(join(FOOTAGE, name))) await (await import(`../../../fixtures/footage/${name}.mjs`))[name](join(FOOTAGE, name));
  const b = await openBench(name), r = await analyzeFootage({ assets: Object.values(b.project.assets), project: b.project, projectDir: b.dir, signal: new AbortController().signal, onProgress: () => {} });
  for (const t of r.transcripts) { b.project.transcripts[t.id] = t; b.project.assets[t.assetId].transcriptId = t.id; }
  b.project.evidence = Object.fromEntries(r.evidence.map((e) => [e.id, e]));
  const ctx = contextOf(b.project, b.dir), ideas = await studio.propose(ctx);
  return { ctx, ideas, analyses: r.analyses, good: ideas.filter((i) => i.status !== 'rejected') };
}
const withPlan = (p: Project, plan: CutPlan): Project => Project.parse({ ...p, assets: { ...p.assets, ...Object.fromEntries(plan.assets.map((a) => [a.id, a])) }, evidence: { ...p.evidence, ...Object.fromEntries((plan.evidence ?? []).map((e) => [e.id, e])) }, sequences: Object.fromEntries(plan.sequences.map((s) => [s.id, s])), cuts: [plan.cut] });
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}$ ]/gu, ' ').split(/\s+/).filter(Boolean);

describe('a recording with a wrong guess, a fix and a reaction', () => {
  let s: Awaited<ReturnType<typeof study>>, plans: CutPlan[];
  beforeAll(async () => { s = await study('repair'); plans = await Promise.all(studio.pick(s.ctx, s.good).map((p) => studio.direct(s.ctx, s.good.find((i) => i.id === p.ideaId)!, { destination: p.destination }))); });
  it('hears that the fault is gone and matches the close-up', () => {
    const main = Object.values(s.analyses).find((a) => a.sound)!, best = main.sound!.pairs.toSorted((a, b) => a.hum - b.hum)[0];
    expect(main.sound!.passages).toHaveLength(3); expect(best.hum).toBeLessThan(-20); expect(Math.abs(best.level)).toBeLessThan(2);
    expect(Object.values(s.analyses).find((a) => !a.sound)!.closeup?.of).toBe(main.assetId);
  });
  it('directs three different edits, each with three openings of one length', () => {
    expect(new Set(plans.map((p) => p.cut.look)).size).toBe(3); expect(new Set(plans.map((p) => p.cut.ideaId)).size).toBe(3);
    const order = plans.map((p) => p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'video').map((c) => Math.round('sourceIn' in c ? c.sourceIn : 0)).join());
    expect(new Set(order).size).toBe(3);
    for (const p of plans) {
      const o = p.sequences[0].openings!;
      expect(o.variants).toHaveLength(3);
      for (const v of o.variants) expect(p.sequences.find((q) => q.id === v.sequenceId)!.duration).toBe(o.handoff);
      expect(p.cut.warnings.filter((w) => /sits under|overlap|too little contrast|not in the source|empty/.test(w))).toEqual([]);
      const sec = p.sequences[0].duration / 30; expect(sec).toBeGreaterThan(12); expect(sec).toBeLessThanOrEqual(31);
    }
  });
  it('plays before and after untouched and equally loud', () => {
    for (const p of plans) for (const c of p.sequences.flatMap((q) => q.tracks.flatMap((t) => t.clips))) if (c.kind === 'audio') { expect(c.clean).toBe(false); expect(c.fx).toEqual([]); expect(Math.abs(c.gain as number)).toBeLessThanOrEqual(6); }
  });
  it('exports a film whose words, captions and timing agree', async () => {
    const plan = plans[0], q = withPlan(s.ctx.project, plan), main = plan.sequences[0], file = join(OUT, 'test-repair.mp4');
    rmSync(file, { force: true });
    const r = await renderSequence({ project: q, projectDir: s.ctx.projectDir, sequenceId: main.id, settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.5 }, outFile: file });
    expect((await probe(file)).video!.durationSec).toBeCloseTo(main.duration / 30, 1); expect(r.loudness!.lufs).toBeCloseTo(-14, 0);
    const wav = join(OUT, 'test-repair.wav');
    await ffmpeg(['-i', file, '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', wav]);
    const heard = (await transcribe(wav, { assetId: 'x', diarize: false, lang: 'en' })).words, shown = main.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.clips).flatMap((c) => (c.kind === 'caption' ? c.words.map((w) => ({ w: words(w.text)[0], t: (c.start + w.f0) / 30 })) : []));
    let from = 0;
    const off = shown.flatMap(({ w, t }) => { const k = heard.findIndex((h, i) => i >= from && i < from + 8 && words(h.text)[0] === w); if (k < 0) return []; from = k + 1; return [Math.abs(t - heard[k].t0)]; }).sort((a, b) => a - b);
    expect(off.length).toBeGreaterThan(shown.length * 0.9); expect(off[Math.floor(off.length / 2)]).toBeLessThan(0.1);
  }, 600_000);
});

describe('a conversation', () => {
  it('finds the separate stories, reports what it leaves out, and never uses it', async () => {
    const { ctx, ideas, good, analyses } = await study('interview');
    expect(new Set(good.map((i) => i.archetype))).toEqual(new Set(['question-answer', 'anecdote', 'disagreement', 'tutorial']));
    expect(ideas.find((i) => /asked to leave/.test(i.rejectedReason ?? ''))).toBeTruthy();
    expect(Object.values(analyses)[0].people.map((p) => p.speaker).sort()).toEqual(['s1', 's2']);
    const t = Object.values(ctx.project.transcripts)[0], private_ = t.sentences.filter((x) => /business partner|owes me/.test(x.text)), from = private_[0].t0, to = private_.at(-1)!.t1;
    for (const i of good) for (const destination of ['tiktok', 'reels', 'shorts'] as const) {
      const p = await studio.direct(ctx, i, { destination });
      for (const c of p.sequences.flatMap((q) => q.tracks.flatMap((x) => x.clips))) if (c.kind === 'audio' || c.kind === 'video') { const last = c.kind === 'video' && c.timeMap ? Math.max(...c.timeMap.map((k) => k.s)) : c.sourceIn + (c.duration / 30) * c.speed; expect(last <= from + 0.05 || c.sourceIn >= to - 0.05).toBe(true); }
      // Two pictures that share the frame arrive and leave together, held frames included.
      for (const q of p.sequences) { const v = q.tracks.flatMap((x) => x.clips).filter((c) => c.kind === 'video'); for (const x of v) for (const y of v) if (x.start === y.start) expect(clipEnd(x)).toBe(clipEnd(y)); }
      // Listeners are shown at the very moment they listened: every picture keeps the time of the sound under it.
      // What a saved project keeps is what gets drawn: the second voice has its own colour, spelled out in full.
      const voices = p.sequences.flatMap((q) => q.tracks.filter((x) => x.kind === 'caption').flatMap((x) => x.clips)).filter((c) => c.kind === 'caption' && c.style?.color).map((c) => (c.kind === 'caption' ? c.style! : null)!);
      for (const v of voices) expect(Object.values(v).includes(undefined as never)).toBe(false);
      const main = p.sequences[0], sounds = main.tracks.flatMap((x) => x.clips).filter((c) => c.kind === 'audio');
      for (const v of main.tracks.flatMap((x) => x.clips)) if (v.kind === 'video') expect(sounds.some((a) => a.kind === 'audio' && a.start < clipEnd(v) && clipEnd(a) > v.start && Math.abs((v.sourceIn - v.start / 30) - (a.sourceIn - a.start / 30)) < 0.05)).toBe(true);
    }
  });
});

describe('one person talking to the camera', () => {
  it('starts on the story, keeps a promise together with its answer, and leaves headlines off the face', async () => {
    const { ctx, good } = await study('founder'), text = (p: CutPlan, i: number) => p.sequences[i].tracks.flatMap((t) => t.clips).flatMap((c) => (c.kind === 'text' || c.kind === 'caption' ? [c.text.replace(/\s+/g, ' ')] : [])).join(' ');
    expect(good[0].hook).not.toMatch(/^.?(?:hi|hello)\b/i);
    for (const destination of ['tiktok', 'reels', 'shorts'] as const) {
      const p = await studio.direct(ctx, good[0], { destination }), body = text(p, 0);
      // Whoever is told to watch what happens has to see what happened.
      if (/watch what happens/i.test(body)) expect(body).toMatch(/watch what happens.*one weekend left/i);
      // A slip of the tongue is either whole, with its correction, or not there; no opening is built on it.
      expect(/10 weekends/.test(body)).toBe(/sorry,? eight/.test(body));
      for (let i = 1; i < p.sequences.length; i++) expect(text(p, i)).not.toMatch(/10 weekends/);
    }
  });
});

describe('a silent folder', () => {
  it('orders the tries, shows what changed and claims nothing it did not measure', async () => {
    const { ctx, good } = await study('marbles');
    const idea: StoryIdea = good[0], p = await studio.direct(ctx, idea, { destination: 'tiktok' }), q = withPlan(ctx.project, p);
    const used = p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'video').map((c) => ('assetId' in c ? q.assets[c.assetId].name : ''));
    expect([...new Set(used)].filter((n) => !/5$/.test(n))).toEqual(['DSC_0102', 'DSC_0103', 'DSC_0104']);
    const said = Object.values(q.evidence).map((e) => e.claim).join(' ') + p.sequences.flatMap((s) => s.tracks.flatMap((t) => t.clips)).map((c) => ('text' in c ? c.text : '')).join(' ');
    expect(said).not.toMatch(/marble(?!s: )|\bbell\b|success|failed|\bring/i);
    expect(p.sequences[0].tracks.flatMap((t) => t.clips).some((c) => c.kind === 'audio')).toBe(false);
  });
});
