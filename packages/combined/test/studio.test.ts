import { describe, expect, it } from 'vitest';
import { openProject, sourceTimeAt, type AudioClip, type CaptionClip, type CaptureClip, type CutPlan, type DirectOptions, type Sequence, type StoryIdea, type StudioContext, type TextClip, type VideoClip } from '@cut/core';
import { captureRect } from '@cut/director';
import { outOfStep, pressesIn } from '../src/measure.ts';
import { onWords, slice } from '../src/page.ts';
import { studio } from '../src/index.ts';
import { shapeOf } from '../src/stories.ts';
import { withPlans } from './bench.ts';
import type { Choosing } from '../../website/test/studio-project.ts';
import { invented, NONE, ONE, TALK } from './invented.ts';

const FPS = 30;
const good = (l: StoryIdea[]) => l.filter((i) => i.status !== 'rejected');
const idea = (l: StoryIdea[], shape: string) => l.find((i) => shapeOf(i) === shape)!;
async function cut(ctx: StudioContext, shape: string, o: Partial<DirectOptions> = {}): Promise<CutPlan> {
  ctx.project.ideas = await studio.propose(ctx);
  const plan = await studio.direct(ctx, idea(ctx.project.ideas, shape), { destination: 'tiktok', ...o });
  openProject(JSON.parse(JSON.stringify(withPlans(ctx.project, [plan]))));
  return plan;
}
/** The invented recording and site, directed once per kind of cut and looked at by several tests. */
const kept = new Map<string, Promise<{ ctx: StudioContext; p: CutPlan }>>();
const made = (shape: string, o: DirectOptions): Promise<{ ctx: StudioContext; p: CutPlan }> => { const k = JSON.stringify([shape, o]); let v = kept.get(k); if (!v) kept.set(k, (v = labelled().then(async (ctx) => ({ ctx, p: await cut(ctx, shape, o) })))); return v; };
/** Real films label a press with the whole step. */
const labelled = async (o?: Parameters<typeof invented>[0]): Promise<StudioContext> => { const ctx = await invented(o); for (const e of ctx.project.captures.cap.events) if (e.type === 'tap') e.label = `Tap ${e.label}`; return ctx; };
const track = (p: CutPlan, name: string, seq = 0) => p.sequences[seq].tracks.find((t) => t.name === name)?.clips ?? [];
const voices = (p: CutPlan, seq = 0) => p.sequences[seq].tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).filter((c): c is AudioClip => c.kind === 'audio' && c.bus === 'voice').sort((a, b) => a.start - b.start);
const film = (p: CutPlan) => p.sequences[0].tracks.flatMap((t) => t.clips).filter((c): c is CaptureClip => c.kind === 'capture');
/** Cut second at which a source second of the recording is heard in the body. */
const heardAt = (p: CutPlan, sec: number) => { const c = voices(p).find((v) => sec >= v.sourceIn && sec < v.sourceIn + v.duration / FPS); return c ? c.start / FPS + sec - c.sourceIn : null; };
const wordAt = (ctx: StudioContext, text: string, nth = 0) => ctx.project.transcripts.tr_rec.words.filter((w) => w.text === text)[nth];

const ALL = [['punch', { destination: 'tiktok' }], ['answer', { destination: 'reels' }], ['show', { destination: 'shorts' }], ['product', { destination: 'reels' }], ['react', { destination: 'tiktok' }], ['answer', { destination: 'web', size: { width: 1920, height: 1080 } }], ['punch', { destination: 'other', size: { width: 1080, height: 1080 } }]] as [string, DirectOptions][];
const texts = (s: Sequence) => s.tracks.flatMap((t) => t.clips).filter((c): c is TextClip => c.kind === 'text');
/** Subtitles that are drawn on the picture. */
const burned = (s: Sequence) => s.tracks.filter((t) => t.burnIn).flatMap((t) => t.clips).filter((c): c is CaptionClip => c.kind === 'caption');
const together = (a: { start: number; duration: number }, b: { start: number; duration: number }) => a.start < b.start + b.duration && b.start < a.start + a.duration;

describe('ideas', () => {
  it('rest on both sources, and three different ones are picked', async () => {
    const ctx = await invented(), ideas = await studio.propose(ctx), usable = good(ideas);
    expect(usable.length).toBeGreaterThanOrEqual(5); expect(usable.length).toBeLessThanOrEqual(6);
    for (const i of usable) { const from = new Set(i.evidence.map((id) => ctx.project.evidence[id].studio)); expect([...from].sort(), i.title).toEqual(['footage', 'website']); expect(i.studio).toBe('combined'); }
    const picks = studio.pick(ctx, ideas);
    expect(picks.map((x) => x.destination)).toEqual(['tiktok', 'reels', 'shorts']); expect(new Set(picks.map((x) => x.ideaId)).size).toBe(3);
  });
  it('open on something that makes sense by itself', async () => {
    const ctx = await invented(), ideas = await studio.propose(ctx);
    expect(idea(ideas, 'show').hook).toBe('Four volunteers, one shift. “It went on for nine days.”'); expect(idea(ideas, 'punch').hook).toBe('Every group has an Ollie.');
    for (const i of good(ideas)) expect(i.hook, i.title).not.toMatch(/^“?(?:It|They|That)\b/);
  });
  it('do not claim a success the page does not show', async () => {
    const ctx = await invented({ site: NONE }), ideas = await studio.propose(ctx);
    expect(good(ideas).length).toBeGreaterThan(2);
    for (const i of good(ideas)) { expect(i.payoff).toMatch(/^None of the five shifts/); expect([i.title, i.hook, i.shareLine, ...i.beats.map((b) => b.line)].join(' ')).not.toMatch(/one shift (?:left|works)/i); }
    expect(idea(ideas, 'react')).toMatchObject({ status: 'rejected' }); expect(idea(ideas, 'react').rejectedReason).toMatch(/now shows none left/);
    expect(idea(ideas, 'punch')).toMatchObject({ status: 'rejected' }); expect(idea(ideas, 'punch').rejectedReason).toMatch(/no longer shows/);
  });
  it('are refused, with the reason, when the two sources have nothing to do with each other', async () => {
    const ctx = await invented({ talk: [['a', 'I threw away half my bread that year.'], ['a', 'Then one nurse knocked on the window.'], ['a', 'I never opened late again.']] }), ideas = await studio.propose(ctx);
    expect(ideas).toHaveLength(1); expect(ideas[0].status).toBe('rejected'); expect(ideas[0].rejectedReason).toMatch(/different things/); expect(studio.pick(ctx, ideas)).toEqual([]);
  });
});

describe('the cut', () => {
  it('lands the deciding tap on the word that names it, and has the result up when it is said', async () => {
    const { ctx, p } = await made('punch', { destination: 'tiktok' }), shots = film(p), tap = ctx.project.captures.cap.events.find((e) => e.stepId === 'tap-3' && e.type === 'tap')!, change = ctx.project.captures.cap.events.find((e) => e.stepId === 'tap-3' && e.type === 'change')!;
    const played = (sec: number) => { for (const c of shots) for (let f = 0; f < c.duration; f++) if (sourceTimeAt({ sourceIn: 0, speed: 1, timeMap: c.timeMap }, f, { num: FPS, den: 1 }) >= sec - 1e-3) return (c.start + f) / FPS; return null; };
    const name = heardAt(p, wordAt(ctx, 'Ollie.').t0)!, one = heardAt(p, wordAt(ctx, 'One.').t0)!;
    expect(played(tap.t)! - name).toBeGreaterThanOrEqual(0); expect(played(tap.t)! - name).toBeLessThan(0.3);
    expect(played(change.t)!).toBeLessThan(one);
  });
  it('presses once, when it is heard, and the page answers at once', async () => {
    for (const [shape, o] of ALL) {
      const { ctx, p } = await made(shape, o), found = p.sequences.flatMap((s) => pressesIn(s, ctx.project.captures)), name = `${shape} ${o.destination}`;
      expect(found.length, name).toBeGreaterThan(0); expect(outOfStep(found), name).toEqual([]);
      for (const x of found) { expect(x.heard, `${name} ${x.name}`).not.toBeNull(); expect(Math.abs(x.heard! - x.seen), `${name} ${x.name}`).toBeLessThanOrEqual(2); expect(x.answered! - x.seen, `${name} ${x.name}`).toBeLessThanOrEqual(5); }
      expect(new Set(found.map((x) => x.stepId)).size, name).toBe(pressesIn(p.sequences[0], ctx.project.captures).length);
    }
  });
  it('would notice a press that is seen before its time', async () => {
    // The film held on the very second of the press: the finger goes down when the wait begins, the page answers when it ends.
    const { ctx, p } = await made('punch', { destination: 'tiktok' }), s = structuredClone(p.sequences[0]), tap = ctx.project.captures.cap.events.find((e) => e.stepId === 'tap-3')!, clip = s.tracks.flatMap((t) => t.clips).find((c): c is CaptureClip => c.kind === 'capture')!;
    const at = clip.timeMap.find((k) => Math.abs(k.s - tap.t) < 1e-3)!.f;
    clip.timeMap = [{ f: 0, s: tap.t - 0.5 }, { f: at - 40, s: tap.t }, { f: at, s: tap.t }, { f: clip.duration, s: tap.t + 1.4 }];
    expect(outOfStep(pressesIn(s, ctx.project.captures)).join()).toMatch(/seen 1\.\d s before it is heard/);
  });
  it('shows the outcome whole, with page on both sides of it, and next to somebody or something', async () => {
    for (const [shape, o] of ALL) {
      const { p } = await made(shape, o), s = p.sequences[0], f = p.cut.promise!.paidAtFrame + 14, clip = s.tracks.flatMap((t) => t.clips).find((c): c is CaptureClip => c.kind === 'capture' && c.start <= f && c.start + c.duration > f)!, name = `${shape} ${o.destination}`;
      const [x, y, w, h] = captureRect(clip, { rect: [14, 600, 374, 110] }, undefined, f - clip.start, FPS)!, left = (clip.transform.x as number) - clip.box[0] / 2, top = (clip.transform.y as number) - clip.box[1] / 2;
      expect(x - left, name).toBeGreaterThan(8); expect(left + clip.box[0] - x - w, name).toBeGreaterThan(8); expect(Math.abs((x - left) - (left + clip.box[0] - x - w)), name).toBeLessThan(6);
      expect(y, name).toBeGreaterThanOrEqual(top); expect(y + h, name).toBeLessThanOrEqual(top + clip.box[1]);
      expect(s.tracks.find((t) => t.name === 'Person')!.clips.some((c) => c.name === 'Beside the page' && c.start <= f && c.start + c.duration > f), name).toBe(true);
    }
  });
  it('never steps back from the outcome, on a longer page too', async () => {
    const six: Choosing = { ...ONE, inputs: ['volunteer', 'volunteers', ['Nadia', 'Piotr', 'Wen', 'Ada', 'Boris', 'Ollie']], allows: [[0, 1, 2, 4], [1, 2, 4], [1, 2, 3, 4], [1, 2], [0, 1, 2], [2]] };
    const talk = TALK.map(([s, t, g]) => [s, t.replace(/four/g, 'six'), g]) as typeof TALK, ctx = await invented({ site: six, talk });
    for (const [shape, destination] of [['answer', 'reels'], ['show', 'shorts'], ['person', 'tiktok'], ['product', 'reels']] as const) {
      const p = await cut(ctx, shape, { destination }), s = p.sequences[0], paid = p.cut.promise!.paidAtFrame + 14, press = pressesIn(s, ctx.project.captures).find((x) => x.name.endsWith('Ollie'))!.seen;
      const at = (f: number) => { const clip = s.tracks.flatMap((t) => t.clips).find((c): c is CaptureClip => c.kind === 'capture' && c.start <= f && c.start + c.duration > f)!, r = captureRect(clip, { rect: [14, 600, 374, 110] }, undefined, f - clip.start, FPS)!, top = (clip.transform.y as number) - clip.box[1] / 2; return { wide: r[2], whole: r[1] >= top && r[1] + r[3] <= top + clip.box[1] }; };
      expect(at(paid).whole, shape).toBe(true); expect(at(press).whole, `${shape} at the press`).toBe(true); expect(at(paid).wide, shape).toBeGreaterThan(at(press).wide * 0.98);
    }
  });
  it('puts one line at a time on the first seconds, and says what it quotes', async () => {
    for (const [shape, o] of ALL) {
      const { p } = await made(shape, o);
      for (const s of p.sequences.slice(1)) {
        const quoted = texts(s).filter((t) => /“/.test(t.text));
        for (const t of texts(s).filter((c) => c.role === 'hook')) expect(burned(s).some((c) => together(c, t)), `${shape} ${s.name}`).toBe(false);
        if (quoted.length) expect(s.tracks.flatMap((t) => t.clips).some((c) => c.kind === 'audio' && c.bus === 'voice'), `${shape} ${s.name}`).toBe(true);
        for (const t of quoted.filter((c) => /“It went on/.test(c.text))) expect(texts(s).map((c) => c.text.replace(/\n/g, ' ')), `${shape} ${s.name} ${t.text}`).toContain('Four volunteers, one shift.');
        // Somebody is there from the very first frame, not only from the first word.
        expect(s.tracks.flatMap((t) => (t.kind === 'visual' ? t.clips : [])).some((c) => c.start === 0 && (c.kind === 'video' || c.kind === 'capture')), `${shape} ${s.name}`).toBe(true);
      }
    }
  });
  it('shows words of the user\'s own in the first opening, and nothing against them', async () => {
    const ctx = await invented(), ideas = await studio.propose(ctx), mine = { ...idea(ideas, 'punch'), hook: 'Who is always last?' }, p = await studio.direct(ctx, mine, { destination: 'tiktok' }), o = p.sequences[0].openings!, first = p.sequences.find((s) => s.id === o.variants[0].sequenceId)!;
    expect(texts(first).map((t) => t.text.replace(/\n/g, ' '))).toEqual(['Who is always last?']); expect(burned(first)).toEqual([]);
  });
  it('keeps the silence before the last line, whatever was left out before it', async () => {
    for (const [shape, destination, talk] of [['punch', 'tiktok', TALK], ['answer', 'reels', TALK], ['answer', 'reels', TALK.map(([s, t, g]) => [s, /everybody/.test(t) ? 'We sent it to everybody and then to a few more people because nobody could remember who had already seen the first one.' : t, g])]] as [string, 'tiktok', typeof TALK][]) {
      const ctx = await invented({ talk }), p = await cut(ctx, shape, { destination }), line = heardAt(p, wordAt(ctx, 'Ollie', 0).t0 + 0.05)! - 0.05, v = voices(p), own = ctx.project.transcripts.tr_rec.words, said = Math.max(...v.flatMap((c) => own.filter((w) => w.t0 >= c.sourceIn && w.t1 <= c.sourceIn + c.duration / FPS + 0.02).map((w) => c.start / FPS + w.t1 - c.sourceIn)).filter((t) => t < line));
      expect(line - said, `${shape} ${talk[7][1]}`).toBeGreaterThan(0.7);
      expect(p.cut.direction.ending).toContain(`after ${(line - said).toFixed(1)} seconds of silence`);
    }
  });
  it('names the product for at least a second, in every kind of cut', async () => {
    for (const [shape, o] of ALL) { const { p } = await made(shape, o); expect(texts(p.sequences[0]).some((t) => /Rota/.test(t.text) && t.duration >= FPS), `${shape} ${o.destination}`).toBe(true); expect(p.cut.warnings.join(' ')).not.toMatch(/never seen or heard/); }
  });
  it('keeps the person on one unbroken track under the page, linked to the voice', async () => {
    for (const [shape, destination] of [['punch', 'tiktok'], ['answer', 'reels'], ['show', 'shorts'], ['product', 'reels']] as const) {
      const { p } = await made(shape, { destination }), person = track(p, 'Person').filter((c): c is VideoClip => c.kind === 'video'), page = track(p, 'Page'), sound = voices(p), main = p.sequences[0];
      let end = main.openings!.handoff;
      for (const c of person) { expect(c.start, `${shape} ${c.name}`).toBe(end); end = c.start + c.duration; expect(sound.some((s) => s.linkId === c.linkId)).toBe(true); }
      expect(end).toBe(main.duration); expect(page.length).toBeGreaterThan(0);
      expect(main.tracks.findIndex((t) => t.name === 'Page')).toBeGreaterThan(main.tracks.findIndex((t) => t.name === 'Person'));
      // Lips stay with the voice: the same source second is seen and heard together.
      for (const c of person) { const s = sound.find((x) => x.linkId === c.linkId)!, off = c.sourceIn - c.start / FPS - (s.sourceIn - s.start / FPS); expect(Math.abs(off)).toBeLessThan(0.05); }
    }
  });
  it('never plays two voices at once or the same words twice', async () => {
    const { p } = await made('answer', { destination: 'reels' }), v = voices(p);
    v.forEach((c, i) => { if (i) expect(v[i - 1].start + v[i - 1].duration - c.start).toBeLessThanOrEqual(3); for (const x of v.slice(i + 1)) expect(Math.min(c.sourceIn + c.duration / FPS, x.sourceIn + x.duration / FPS) - Math.max(c.sourceIn, x.sourceIn)).toBeLessThan(0.2); });
  });
  it('gives every opening the same length, and three ways in', async () => {
    const { p } = await made('punch', { destination: 'tiktok' }), o = p.sequences[0].openings!;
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
    const ctx = await invented({ site: NONE }), p = await cut(ctx, 'show'), said = p.sequences.flatMap((s) => s.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.clips.map((c) => (c.kind === 'caption' ? c.text : '')))).join(' ');
    expect(said).not.toMatch(/left for/i); expect(p.cut.warnings.join(' ')).toMatch(/now shows none left/); expect(heardAt(p, wordAt(ctx, 'One.').t0 + 0.1)).toBeNull(); expect(heardAt(p, wordAt(ctx, 'Ollie', 0).t0 + 0.1)).toBeNull(); expect(p.cut.warnings.join(' ')).toMatch(/“Ollie still has not said yes.” .* was left out/);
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
