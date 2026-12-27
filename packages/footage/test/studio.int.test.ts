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
type Main = CutPlan['sequences'][number];
const clipsOf = (q: Main) => q.tracks.flatMap((t) => t.clips);
/** Seconds of the recording heard in a sequence. */
const heardIn = (q: Main) => clipsOf(q).flatMap((c) => (c.kind === 'audio' && c.bus === 'voice' ? [{ id: c.assetId, a: c.sourceIn + 0.07, z: c.sourceIn + c.duration / 30 - 0.07, evidence: c.evidenceId }] : []));
/** The first thing each opening puts in writing. */
const firstWords = (p: CutPlan) => p.sequences.slice(1).map((q) => clipsOf(q).filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start).map((c) => (c.kind === 'text' ? c.text.replace(/\s+/g, ' ') : ''))[0]);
/** Pictures of people never stand still: every held stretch is at most two frames of rounding. */
const frozen = (q: Main) => Math.max(0, ...clipsOf(q).map((c) => (c.kind === 'video' && c.timeMap ? Math.max(...c.timeMap.slice(1).map((k, i) => (Math.abs(k.s - c.timeMap![i].s) < 1e-3 ? k.f - c.timeMap![i].f : 0))) : 0)));
/** Moments of the recording in the order they are shown, once per shot. */
const moments = (q: Main) => [...new Map(clipsOf(q).filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => [c.start, c.kind === 'video' ? [c.assetId, c.sourceIn, c.sourceIn + c.duration / 30] as const : null!])).values()];
function sharedInOrder(x: Main, y: Main): number {
  const a = moments(x), b = moments(y), same = (i: number, j: number) => a[i][0] === b[j][0] && Math.min(a[i][2], b[j][2]) - Math.max(a[i][1], b[j][1]) > 0.5 * Math.min(a[i][2] - a[i][1], b[j][2] - b[j][1]), d = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = same(i - 1, j - 1) ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]);
  return d[a.length][b.length] / Math.max(a.length, b.length);
}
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
  it('gives every platform its own telling, and every opening its own words', () => {
    for (const [i, x] of plans.entries()) for (const y of plans.slice(i + 1)) expect(sharedInOrder(x.sequences[0], y.sequences[0]), `${x.cut.destination} and ${y.cut.destination}`).toBeLessThanOrEqual(0.6);
    for (const p of plans) { const f = firstWords(p); expect(new Set(f).size, f.join(' / ')).toBe(f.length); for (const q of p.sequences) expect(frozen(q)).toBeLessThanOrEqual(2); expect(p.cut.warnings.filter((w) => /covers the thing|still being asked|plays again/.test(w))).toEqual([]); }
  });
  it('follows somebody who walks without cutting into their face', () => {
    const main = Object.values(s.analyses).find((a) => a.people.length)!, person = main.people[0], pace = person.path.slice(1).map((k, i) => (k.box[0] - person.path[i].box[0]) / (k.t - person.path[i].t));
    // The track is smooth: a picture timed late would show as a jump forward and back again.
    expect(pace.filter((v, i) => i && Math.sign(v) !== Math.sign(pace[i - 1]) && Math.abs(v) > 0.25 && Math.abs(pace[i - 1]) > 0.25)).toEqual([]);
  });
  it('plays before and after untouched and equally loud', () => {
    for (const p of plans) for (const c of p.sequences.flatMap((q) => q.tracks.flatMap((t) => t.clips))) if (c.kind === 'audio') { expect(c.clean).toBe(false); expect(c.fx).toEqual([]); expect(Math.abs(c.gain as number)).toBeLessThanOrEqual(s.ctx.project.evidence[c.evidenceId!]?.kind === 'action' ? 10 : 6); }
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
    for (const i of good) { const looks: string[] = []; for (const destination of ['tiktok', 'reels', 'shorts'] as const) {
      const p = await studio.direct(ctx, i, { destination });
      looks.push(p.cut.look);
      for (const c of p.sequences.flatMap((q) => q.tracks.flatMap((x) => x.clips))) if (c.kind === 'audio' || c.kind === 'video') { const last = c.kind === 'video' && c.timeMap ? Math.max(...c.timeMap.map((k) => k.s)) : c.sourceIn + (c.duration / 30) * c.speed; expect(last <= from + 0.05 || c.sourceIn >= to - 0.05).toBe(true); }
      // Two pictures that share the frame arrive and leave together, held frames included.
      for (const q of p.sequences) { const v = q.tracks.flatMap((x) => x.clips).filter((c) => c.kind === 'video'); for (const x of v) for (const y of v) if (x.start === y.start) expect(clipEnd(x)).toBe(clipEnd(y)); }
      // Listeners are shown at the very moment they listened: every picture keeps the time of the sound under it.
      // What a saved project keeps is what gets drawn: the second voice has its own colour, spelled out in full.
      const voices = p.sequences.flatMap((q) => q.tracks.filter((x) => x.kind === 'caption').flatMap((x) => x.clips)).filter((c) => c.kind === 'caption' && c.style?.color).map((c) => (c.kind === 'caption' ? c.style! : null)!);
      for (const v of voices) expect(Object.values(v).includes(undefined as never)).toBe(false);
      // Openings read differently, freeze nobody, and the one that is posted does not repeat the body.
      const f = firstWords(p); expect(new Set(f).size, `${i.archetype} ${destination}: ${f.join(' / ')}`).toBe(f.length);
      for (const q of p.sequences) expect(frozen(q), `${i.archetype} ${destination}`).toBeLessThanOrEqual(2);
      const body = heardIn(p.sequences[0]), again = heardIn(p.sequences[1]).reduce((n, x) => n + body.reduce((m, y) => m + Math.max(0, Math.min(x.z, y.z) - Math.max(x.a, y.a)), 0), 0);
      expect(again, `${i.archetype} ${destination}`).toBeLessThan(1.5);
      const main = p.sequences[0], sounds = main.tracks.flatMap((x) => x.clips).filter((c) => c.kind === 'audio');
      for (const v of main.tracks.flatMap((x) => x.clips)) if (v.kind === 'video') expect(sounds.some((a) => a.kind === 'audio' && a.start < clipEnd(v) && clipEnd(a) > v.start && Math.abs((v.sourceIn - v.start / 30) - (a.sourceIn - a.start / 30)) < 0.05)).toBe(true);
    }
    // One idea made for three places never comes out in the same clothes twice.
    expect(new Set(looks).size, `${i.archetype}: ${looks.join(', ')}`).toBe(3); }
  });
  it('writes the words that were said, not the ones that were misheard', async () => {
    const { ctx, good, analyses } = await study('interview'), t = Object.values(ctx.project.transcripts)[0].words.map((w) => w.text).join(' ');
    expect(t).toMatch(/forty croissants/); expect(t).toMatch(/An hour\? Nobody waits an hour\./); expect(t).toMatch(/No, sorry/);
    expect(Object.values(analyses)[0].doubts).toEqual(expect.arrayContaining([expect.objectContaining({ heard: 'quasas', wrote: 'croissants' })]));
    const p = await studio.direct(ctx, good.find((i) => i.archetype === 'anecdote')!, { destination: 'reels' });
    expect(p.cut.warnings.join(' ')).toMatch(/heard “quasas”.*wrote “croissants”/);
    // The host said how small the bakery is and was corrected. That never goes on screen.
    expect(JSON.stringify(p.sequences)).not.toMatch(/parking space/i);
  });
  it('keeps the music down through every pause of a talk', async () => {
    const { ctx, good } = await study('interview'), p = await studio.direct(ctx, good.find((i) => i.archetype === 'anecdote')!, { destination: 'reels' }), main = p.sequences[0], bed = clipsOf(main).find((c) => c.kind === 'synth' && c.generator === 'bed')!;
    expect(main.buses.find((b) => b.id === 'music')!.duck).toBeUndefined(); expect(typeof (bed.kind === 'synth' && bed.gain)).toBe('number');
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
      expect(/(?:10|ten) weekends/i.test(body)).toBe(/sorry,? eight/.test(body));
      // Every opening says when it happened, because the body goes on from there; the surprised “One.” before the ending stays.
      for (let i = 1; i < p.sequences.length; i++) expect(text(p, i)).toMatch(/Last year six of us tried to pick one weekend/);
      expect(body).toMatch(/One, one weekend left/);
      for (let i = 1; i < p.sequences.length; i++) expect(text(p, i)).not.toMatch(/10 weekends/);
    }
  });
});

describe('a silent folder', () => {
  it('orders the tries, shows what changed and claims nothing it did not measure', async () => {
    const { ctx, good } = await study('marbles');
    const idea: StoryIdea = good[0], p = await studio.direct(ctx, idea, { destination: 'tiktok' }), q = withPlan(ctx.project, p);
    const used = p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'video').map((c) => ('assetId' in c ? q.assets[c.assetId].name : ''));
    expect([...new Set(used)]).toEqual(['DSC_0102', 'DSC_0103', 'DSC_0104']);
    const said = Object.values(q.evidence).map((e) => e.claim).join(' ') + p.sequences.flatMap((s) => s.tracks.flatMap((t) => t.clips)).map((c) => ('text' in c ? c.text : '')).join(' ');
    expect(said).not.toMatch(/marble(?!s: )|\bbell\b|success|failed|\bring/i);
    expect(p.sequences[0].tracks.flatMap((t) => t.clips).some((c) => c.kind === 'audio')).toBe(false);
    expect(p.cut.direction.ending).toMatch(/Every cut falls on the beat, and the hit on the first beat of a bar/);
    // The last try is one run: what moves is never seen further back than it was a moment before.
    const run = clipsOf(p.sequences[0]).filter((c) => c.kind === 'video' && q.assets[c.assetId].name === 'DSC_0104').sort((x, y) => x.start - y.start);
    for (let i = 1; i < run.length; i++) { const x = run[i - 1], y = run[i]; if (x.kind === 'video' && y.kind === 'video') { expect(y.start).toBe(clipEnd(x)); expect(Math.abs(y.sourceIn - x.sourceIn - x.duration / 30)).toBeLessThan(0.05); } }
  });
  it('puts the owner’s own words on screen and into the post, and still claims nothing more', async () => {
    const { ctx } = await study('marbles'); ctx.project.brief.shows = 'A marble run on the kitchen wall. The marble should hit the bell.';
    const good = (await studio.propose(ctx)).filter((i) => i.status !== 'rejected'), p = await studio.direct(ctx, good[0], { destination: 'tiktok' }), text = p.sequences.flatMap(clipsOf).map((c) => ('text' in c ? c.text.replace(/\s+/g, ' ') : ''));
    expect(firstWords(p)[0]).toBe('Will the marble hit the bell?'); expect(text).toContain('Try 1. A marble run on the kitchen wall.'); expect(p.cut.post.caption).toMatch(/A marble run on the kitchen wall/); expect(new Set(firstWords(p)).size).toBe(3);
    // Nobody measured that the bell was hit, so nobody says so.
    expect([...text, p.cut.post.caption, p.cut.post.title].filter((x) => /bell/.test(x) && !/\?$/.test(x))).toEqual([]);
    expect(p.cut.warnings.join(' ')).toMatch(/told in your words/); expect(p.cut.warnings.filter((w) => /left out|not in the source/.test(w))).toEqual([]);
    ctx.project.brief.shows = '';
    expect((await studio.propose(ctx)).filter((i) => i.status !== 'rejected')[0].hook).toBe('Two tries. One thing changed.');
  });
  it('runs both tries side by side until the later one is done, without going back', async () => {
    const { ctx, good } = await study('marbles'), p = await studio.direct(ctx, good.find((i) => i.archetype === 'comparison')!, { destination: 'reels' }), name = (id: string) => ctx.project.assets[id].name;
    const shots = [p.sequences[1], p.sequences[0]].flatMap((q) => clipsOf(q).filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)), second = shots.filter((c) => name(c.assetId) === 'DSC_0104');
    // One run: each shot of the second try starts where the one before it ended.
    for (let i = 1; i < second.length; i++) expect(Math.abs(second[i].sourceIn - second[i - 1].sourceIn - second[i - 1].duration / 30)).toBeLessThan(0.05);
    expect(second[0].sourceIn).toBeLessThan(1.5); expect(second.at(-1)!.sourceIn + second.at(-1)!.duration / 30).toBeGreaterThan(10);
    expect(clipsOf(p.sequences[0]).some((c) => c.kind === 'text' && /Try 1, stopped/.test(c.text))).toBe(true);
  });
});
