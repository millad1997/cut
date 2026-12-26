import { describe, expect, it } from 'vitest';
import { openProject, sourceTimeAt, type AudioClip, type CaptureClip, type CutPlan, type DirectOptions, type StoryIdea, type StudioContext, type VideoClip } from '@cut/core';
import { onWords, slice } from '../src/page.ts';
import { studio } from '../src/index.ts';
import { shapeOf } from '../src/stories.ts';
import { withPlans } from './bench.ts';
import { invented, NONE, TALK } from './invented.ts';

const FPS = 30;
const good = (l: StoryIdea[]) => l.filter((i) => i.status !== 'rejected');
const idea = (l: StoryIdea[], shape: string) => l.find((i) => shapeOf(i) === shape)!;
async function cut(ctx: StudioContext, shape: string, o: Partial<DirectOptions> = {}): Promise<CutPlan> {
  ctx.project.ideas = await studio.propose(ctx);
  const plan = await studio.direct(ctx, idea(ctx.project.ideas, shape), { destination: 'tiktok', ...o });
  openProject(JSON.parse(JSON.stringify(withPlans(ctx.project, [plan]))));
  return plan;
}
const track = (p: CutPlan, name: string, seq = 0) => p.sequences[seq].tracks.find((t) => t.name === name)?.clips ?? [];
const voices = (p: CutPlan, seq = 0) => p.sequences[seq].tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).filter((c): c is AudioClip => c.kind === 'audio' && c.bus === 'voice').sort((a, b) => a.start - b.start);
const film = (p: CutPlan) => p.sequences[0].tracks.flatMap((t) => t.clips).filter((c): c is CaptureClip => c.kind === 'capture');
/** Cut second at which a source second of the recording is heard in the body. */
const heardAt = (p: CutPlan, sec: number) => { const c = voices(p).find((v) => sec >= v.sourceIn && sec < v.sourceIn + v.duration / FPS); return c ? c.start / FPS + sec - c.sourceIn : null; };
const wordAt = (ctx: StudioContext, text: string, nth = 0) => ctx.project.transcripts.tr_rec.words.filter((w) => w.text === text)[nth];

describe('ideas', () => {
  it('rest on both sources, and three different ones are picked', async () => {
    const ctx = await invented(), ideas = await studio.propose(ctx), usable = good(ideas);
    expect(usable.length).toBeGreaterThanOrEqual(5); expect(usable.length).toBeLessThanOrEqual(6);
    for (const i of usable) { const from = new Set(i.evidence.map((id) => ctx.project.evidence[id].studio)); expect([...from].sort(), i.title).toEqual(['footage', 'website']); expect(i.studio).toBe('combined'); }
    const picks = studio.pick(ctx, ideas);
    expect(picks.map((x) => x.destination)).toEqual(['tiktok', 'reels', 'shorts']); expect(new Set(picks.map((x) => x.ideaId)).size).toBe(3);
  });
  it('do not claim a success the page does not show', async () => {
    const ctx = await invented({ site: NONE }), ideas = await studio.propose(ctx);
    expect(good(ideas).length).toBeGreaterThan(2);
    for (const i of good(ideas)) { expect(i.payoff).toMatch(/^None of the five shifts/); expect([i.title, i.hook, i.shareLine, ...i.beats.map((b) => b.line)].join(' ')).not.toMatch(/one shift (?:left|works)/i); }
    expect(idea(ideas, 'react')).toMatchObject({ status: 'rejected' }); expect(idea(ideas, 'react').rejectedReason).toMatch(/now shows none left/);
  });
  it('are refused, with the reason, when the two sources have nothing to do with each other', async () => {
    const ctx = await invented({ talk: [['a', 'I threw away half my bread that year.'], ['a', 'Then one nurse knocked on the window.'], ['a', 'I never opened late again.']] }), ideas = await studio.propose(ctx);
    expect(ideas).toHaveLength(1); expect(ideas[0].status).toBe('rejected'); expect(ideas[0].rejectedReason).toMatch(/different things/); expect(studio.pick(ctx, ideas)).toEqual([]);
  });
});

describe('the cut', () => {
  it('lands the deciding tap on the word that names it, and has the result up when it is said', async () => {
    const ctx = await invented(), p = await cut(ctx, 'punch'), shots = film(p), tap = ctx.project.captures.cap.events.find((e) => e.stepId === 'tap-3' && e.type === 'tap')!, change = ctx.project.captures.cap.events.find((e) => e.stepId === 'tap-3' && e.type === 'change')!;
    const played = (sec: number) => { for (const c of shots) for (let f = 0; f < c.duration; f++) if (sourceTimeAt({ sourceIn: 0, speed: 1, timeMap: c.timeMap }, f, { num: FPS, den: 1 }) >= sec - 1e-3) return (c.start + f) / FPS; return null; };
    const name = heardAt(p, wordAt(ctx, 'Ollie.').t0)!, one = heardAt(p, wordAt(ctx, 'One.').t0)!;
    expect(played(tap.t)! - name).toBeGreaterThanOrEqual(0); expect(played(tap.t)! - name).toBeLessThan(0.3);
    expect(played(change.t)!).toBeLessThan(one);
  });
  it('keeps the person on one unbroken track under the page, linked to the voice', async () => {
    for (const [shape, destination] of [['punch', 'tiktok'], ['answer', 'reels'], ['show', 'shorts'], ['product', 'reels']] as const) {
      const p = await cut(await invented(), shape, { destination }), person = track(p, 'Person').filter((c): c is VideoClip => c.kind === 'video'), page = track(p, 'Page'), sound = voices(p), main = p.sequences[0];
      let end = main.openings!.handoff;
      for (const c of person) { expect(c.start, `${shape} ${c.name}`).toBe(end); end = c.start + c.duration; expect(sound.some((s) => s.linkId === c.linkId)).toBe(true); }
      expect(end).toBe(main.duration); expect(page.length).toBeGreaterThan(0);
      expect(main.tracks.findIndex((t) => t.name === 'Page')).toBeGreaterThan(main.tracks.findIndex((t) => t.name === 'Person'));
      // Lips stay with the voice: the same source second is seen and heard together.
      for (const c of person) { const s = sound.find((x) => x.linkId === c.linkId)!, off = c.sourceIn - c.start / FPS - (s.sourceIn - s.start / FPS); expect(Math.abs(off)).toBeLessThan(0.05); }
    }
  });
  it('never plays two voices at once or the same words twice', async () => {
    const p = await cut(await invented(), 'answer', { destination: 'reels' }), v = voices(p);
    v.forEach((c, i) => { if (i) expect(v[i - 1].start + v[i - 1].duration - c.start).toBeLessThanOrEqual(3); for (const x of v.slice(i + 1)) expect(Math.min(c.sourceIn + c.duration / FPS, x.sourceIn + x.duration / FPS) - Math.max(c.sourceIn, x.sourceIn)).toBeLessThan(0.2); });
  });
  it('gives every opening the same length, and three ways in', async () => {
    const p = await cut(await invented(), 'punch'), o = p.sequences[0].openings!;
    expect(o.variants.map((v) => v.label).sort()).toEqual(['The line first', 'The person first', 'The result first']);
    for (const s of p.sequences.slice(1)) expect(s.duration).toBe(o.handoff);
  });
  it('never puts the number that was taken back over the page', async () => {
    const ctx = await invented();
    for (const shape of ['show', 'test']) for (const destination of ['tiktok', 'shorts'] as const) {
      const p = await cut(ctx, shape, { destination }), wrong = wordAt(ctx, 'seven');
      for (const s of p.sequences) for (const v of s.tracks.flatMap((t) => t.clips).filter((c): c is AudioClip => c.kind === 'audio')) {
        if (v.sourceIn > wrong.t0 || v.sourceIn + v.duration / FPS < wrong.t1) continue;
        const f = v.start + Math.round((wrong.t0 - v.sourceIn) * FPS);
        expect(s.tracks.flatMap((t) => t.clips).some((c) => c.kind === 'capture' && c.start <= f && c.start + c.duration > f), `${shape} ${destination} ${s.name}`).toBe(false);
      }
      expect(JSON.stringify(p.sequences.flatMap((s) => s.tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips.filter((c) => c.kind === 'text'))))).not.toMatch(/seven/);
      expect(p.cut.warnings.join(' ')).toMatch(/corrects it to 5 shifts/);
    }
  });
  it('leaves out what the page contradicts and says so', async () => {
    const ctx = await invented({ site: NONE }), p = await cut(ctx, 'punch'), said = p.sequences.flatMap((s) => s.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.clips.map((c) => (c.kind === 'caption' ? c.text : '')))).join(' ');
    expect(said).not.toMatch(/left for/i); expect(p.cut.warnings.join(' ')).toMatch(/now shows none left/); expect(heardAt(p, wordAt(ctx, 'One.').t0 + 0.1)).toBeNull();
  });
  it('differs between platforms, sizes and lengths, and keeps its words clear of the app', async () => {
    const ctx = await invented(), made = await Promise.all((['tiktok', 'reels', 'shorts'] as const).map((destination) => cut(ctx, 'answer', { destination })));
    expect(new Set(made.map((p) => p.cut.look)).size).toBe(3); expect(new Set(made.map((p) => p.sequences[0].openings!.variants[0].label)).size).toBe(3);
    for (const o of [{ destination: 'web', size: { width: 1920, height: 1080 } }, { destination: 'other', size: { width: 1080, height: 1080 } }, { destination: 'tiktok', targetSec: [6, 8] }, { destination: 'shorts', targetSec: [45, 90] }] as DirectOptions[]) made.push(await cut(ctx, 'answer', o));
    for (const p of made) expect(p.cut.warnings.filter((w) => /sits under|overlap|empty|missing|past the end|covers/.test(w)), p.cut.name).toEqual([]);
    expect(made[5].sequences[0].duration / FPS).toBeLessThan(9); expect(made[6].cut.warnings.join(' ')).toMatch(/did not stretch/);
  });
  it('works from sound alone', async () => {
    const p = await cut(await invented({ picture: false }), 'show', { destination: 'shorts' });
    expect(p.cut.warnings.join(' ')).toMatch(/no picture/); expect(film(p).length).toBeGreaterThan(0);
  });
  it('still tells the story when the greeting and the problem are missing', async () => {
    const ctx = await invented({ talk: TALK.slice(3) }), ideas = await studio.propose(ctx);
    expect(idea(ideas, 'answer').status).toBe('rejected'); expect(good(ideas).length).toBeGreaterThan(1);
    const p = await studio.direct(ctx, idea(ideas, 'show'), { destination: 'shorts' });
    expect(p.sequences[0].openings!.variants.length).toBeGreaterThan(0);
  });
});

describe('time', () => {
  it('spreads taps over the words of a sentence, first and last fixed', () => {
    const w = [0, 0.4, 0.5, 1.2, 1.7, 2.4, 3, 3.6].map((t0) => ({ t0, weight: 1 })), at = onWords(w, 4)!;
    expect(at[0]).toBe(0); expect(at[3]).toBe(3.6); at.slice(1).forEach((t, i) => expect(t - at[i]).toBeGreaterThanOrEqual(0.3));
    expect(onWords(w.slice(0, 2), 3)).toBeNull();
  });
  it('cuts a part out of a run without moving anything in it', () => {
    expect(slice([{ from: 0, to: 0, dur: 1 }, { from: 0, to: 2, dur: 2 }], 0.5, 2)).toEqual([{ from: 0, to: 0, dur: 0.5 }, { from: 0, to: 1, dur: 1 }]);
  });
});
