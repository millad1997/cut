import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { Project, Sequence, StoryIdea, flattenCaptions, type Capture, type CutPlan, type Destination } from '@cut/core';
import { factsFrom, guardLine, styleProblems } from '@cut/director';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { studio } from '../src/studio.ts';
import { pacing, slicedAt } from '../src/direct/review.ts';
import { see, slicedBy, looksWrong } from '../src/direct/see.ts';
import { playPins, tapBeats } from '../src/direct/time.ts';
import { blocksOf } from '../src/story/pages.ts';
import { shapeOf } from '../src/story/propose.ts';
import { answerStories, askLine, tellingOf, type Asked, type Shape } from '../src/story/shapes.ts';
import type { Shown } from '../src/story/demo.ts';
import type { FactStep } from '../src/evidence.ts';
import { choosing, context, quietNarrator, VOLUNTEERS, withLast } from './studio-project.ts';

const lines = (i: StoryIdea) => [i.title, i.hook, i.payoff, ...i.beats.map((b) => b.line)].filter(Boolean);
const usable = (ideas: StoryIdea[]) => ideas.filter((i) => i.status !== 'rejected');

describe('stories from choosing until something is left', () => {
  it('finds up to six different ones, each tied to evidence and passing the fact check', async () => {
    const p = choosing(VOLUNTEERS), ideas = await studio.propose(context(p)), good = usable(ideas);
    ideas.forEach((i) => StoryIdea.parse(i));
    expect(good.length).toBeGreaterThanOrEqual(5); expect(good.length).toBeLessThanOrEqual(6);
    expect(new Set(good.map(shapeOf)).size).toBe(good.length);
    expect(new Set(good.map((i) => i.hook)).size).toBe(good.length);
    for (const i of good) {
      expect(i.evidence.length, i.title).toBeGreaterThan(0);
      for (const id of [...i.evidence, ...i.beats.flatMap((b) => b.evidenceId ?? [])]) expect(p.evidence[id], id).toBeTruthy();
      const facts = factsFrom(Object.values(p.evidence));
      expect(guardLine(i.hook, facts).problems, i.hook).toEqual([]);
      for (const l of lines(i)) expect(styleProblems(l), l).toEqual([]);
    }
    expect(good.map((i) => i.hook)).toContain('4 volunteers. 5 shifts. Does one work?');
  });
  it('lets the outcome decide the words', async () => {
    const said = async (allows: number[]) => usable(await studio.propose(context(choosing(withLast(allows))))).flatMap(lines).join('\n');
    const one = await said([2]), none = await said([0]), two = await said([1, 2]);
    expect(one).toMatch(/One\. Dusk\./); expect(one).not.toMatch(/\bnone\b|not one/i);
    expect(none).toMatch(/None\./); expect(none).toMatch(/Sorry, Ollie\./); expect(none).toMatch(/Without Ollie there are two\./);
    expect(none).not.toMatch(/\b(only|one) shift (left|works)|booking/i);
    expect(two).toMatch(/Two\. Noon and Dusk\./); expect(two).toMatch(/only have to agree/);
  });
  it('turns down a twist that did not happen, and says why', async () => {
    const ideas = await studio.propose(context(choosing(withLast([1, 2])))), last = ideas.find((i) => shapeOf(i) === 'lastone')!;
    expect(last).toMatchObject({ status: 'rejected', rejectedReason: 'Choosing Ollie changes nothing, so there is no turn to build on.' });
  });
  it('does not call things people, and does not name what it could not count', async () => {
    const p = choosing({ inputs: ['filter', 'filters', ['Vegan', 'Under 20 minutes', 'No oven']], options: ['recipe', 'recipes', ['Dal', 'Pho', 'Stew', 'Salad']], allows: [[0, 1, 3], [1, 3], [3]] });
    const text = usable(await studio.propose(context(p))).flatMap(lines).join('\n');
    expect(text).toContain('Then “No oven”.'); expect(text).not.toMatch(/group|Sorry|Every group/);
  });
  it('gives the same ideas the same ids', async () => {
    const [a, b] = [await studio.propose(context(choosing(VOLUNTEERS))), await studio.propose(context(choosing(VOLUNTEERS)))];
    expect(a.map((i) => i.id)).toEqual(b.map((i) => i.id));
  });
  it('picks three different stories for three apps', async () => {
    const ctx = context(choosing(VOLUNTEERS)), ideas = await studio.propose(ctx), picks = studio.pick(ctx, ideas);
    expect(picks.map((x) => x.destination)).toEqual(['tiktok', 'reels', 'shorts']);
    expect(new Set(picks.map((x) => x.ideaId)).size).toBe(3);
    picks.forEach((x) => expect(x.why.length).toBeGreaterThan(20));
    ctx.project.brief.platforms = ['shorts'];
    expect(studio.pick(ctx, ideas).map((x) => x.destination)).toEqual(['shorts']);
    expect(studio.pick(ctx, [])).toEqual([]);
  });
});

describe('directing', () => {
  let dir: string, project: Project;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'cut-studio-')); project = choosing(VOLUNTEERS, dir); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const make = async (shape: string, destination: Destination, o: Partial<Parameters<typeof studio.direct>[2]> = {}, spoken = false): Promise<CutPlan> => {
    const ctx = context(project, dir, spoken ? quietNarrator : null), idea = (await studio.propose(ctx)).find((i) => shapeOf(i) === shape)!;
    return studio.direct(ctx, idea, { destination, ...o });
  };
  const seconds = (p: CutPlan) => p.sequences[0].duration / 30;

  it('lays out every story for every app with nothing left to fix', async () => {
    for (const shape of ['predicament', 'countdown', 'lastone', 'outcome', 'sides', 'howto']) for (const d of ['tiktok', 'reels', 'shorts'] as const) {
      const p = await make(shape, d), [main, ...openings] = p.sequences;
      p.sequences.forEach((s) => Sequence.parse(s));
      expect(p.cut.warnings, `${shape} ${d}`).toEqual([]);
      expect(seconds(p), `${shape} ${d}`).toBeGreaterThan(8); expect(seconds(p)).toBeLessThan(21);
      expect(openings).toHaveLength(3);
      openings.forEach((o) => expect(o.duration).toBe(main.openings!.handoff));
      expect(p.cut.promise!.paidAtFrame).toBeLessThan(main.duration);
      expect(Object.values(p.cut.direction).every((x) => x.length > 5)).toBe(true);
    }
  });
  it('ends every opening on the picture the body starts with', async () => {
    for (const shape of ['predicament', 'lastone', 'sides', 'howto'] as const) for (const d of ['tiktok', 'reels'] as const) {
      const p = await make(shape, d), ends = p.sequences.slice(1).map((s) => { const c = s.tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips).filter((x) => x.kind === 'capture' && x.start + x.duration === s.duration); return JSON.stringify(c.map((x) => x.kind === 'capture' && [x.box, x.timeMap.at(-1)!.s, Array.isArray(x.view) ? x.view : (x.view as { keys: { v: number[] }[] }).keys.at(-1)!.v])); });
      expect(new Set(ends).size, `${shape} ${d}`).toBe(1);
    }
  });
  it('covers one story differently for each app', async () => {
    const plans = await Promise.all((['tiktok', 'reels', 'shorts'] as const).map((d) => make('predicament', d)));
    expect(new Set(plans.map((p) => p.cut.look)).size).toBe(3);
    expect(new Set(plans.map((p) => p.cut.direction.shots)).size).toBeGreaterThan(1);
    const shots = plans.map((p) => p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'capture').length);
    expect(shots[1]).toBeLessThan(shots[0]);
  });
  it('lands every tap sound on its tap', async () => {
    const p = await make('predicament', 'tiktok'), main = p.sequences[0], clips = main.tracks.flatMap((t) => t.clips), taps = clips.filter((c) => c.kind === 'synth' && /: tap \d/.test(c.name)).map((c) => c.start).sort((a, b) => a - b);
    const cap = project.captures.cap as Capture, shown: number[] = [];
    for (const c of clips) if (c.kind === 'capture') for (const e of cap.events.filter((x) => x.type === 'tap')) for (let i = 0; i < c.timeMap.length - 1; i++) { const [a, b] = [c.timeMap[i], c.timeMap[i + 1]]; if (b.s > a.s && e.t >= a.s - 1e-6 && e.t < b.s) shown.push(Math.ceil(c.start + a.f + ((e.t - a.s) / (b.s - a.s)) * (b.f - a.f) - 0.05)); }
    expect(taps).toHaveLength(4);
    for (const t of taps) expect(Math.min(...shown.map((s) => Math.abs(s - t)))).toBeLessThanOrEqual(1);
  });
  it('names what is left when the page only counts it', async () => {
    const texts = (await make('predicament', 'tiktok')).sequences[0].tracks.flatMap((t) => t.clips).flatMap((c) => (c.kind === 'text' ? [c.text] : []));
    expect(texts).toContain('Dusk.');
  });
  it('keeps the names of two compared results off the results', async () => {
    for (const d of ['tiktok', 'reels', 'shorts'] as const) {
      const main = (await make('sides', d)).sequences[0], clips = main.tracks.flatMap((t) => t.clips), at = main.openings!.handoff + 40;
      const boxes = clips.flatMap((c) => (c.kind === 'capture' && c.box && c.start <= at && c.start + c.duration > at ? [[(c.transform.y as number) - c.box[1] / 2, (c.transform.y as number) + c.box[1] / 2]] : [])), labels = clips.flatMap((c) => (c.kind === 'text' && /^With(out)? Ollie$/.test(c.text) ? [c] : []));
      expect(boxes).toHaveLength(2); boxes.forEach(([top, bottom]) => expect(bottom - top).toBeGreaterThan(200)); expect(labels).toHaveLength(2);
      for (const l of labels) { const y = l.transform.y as number; expect(boxes.some(([top, bottom]) => y > top && y < bottom), `${d} ${l.text}`).toBe(false); }
    }
  });
  it('keeps spoken lines out of each other’s way and in the subtitle file', async () => {
    const p = await make('predicament', 'tiktok', {}, true), q = Project.parse({ ...project, assets: Object.fromEntries(p.assets.map((a) => [a.id, a])), sequences: Object.fromEntries(p.sequences.map((s) => [s.id, s])) });
    expect(p.cut.direction.voice).toBe('narration'); expect(p.cut.warnings).toEqual([]);
    const cues = flattenCaptions(q, p.cut.sequenceId).map((c) => c.clip.text);
    expect(cues[0]).toBe('4 volunteers. 5 shifts. Does one work?'); expect(cues).toContain('Nadia.'); expect(cues.join(' ')).toContain('Then Ollie.');
    const voice = p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start);
    voice.slice(1).forEach((c, i) => expect(c.start - (voice[i].start + voice[i].duration)).toBeGreaterThanOrEqual(-6));
  });
  it('records every name on its own, so that none is cut out of a sentence', async () => {
    const lines: string[] = [], ctx = context(project, dir, { ...quietNarrator, speak: (o) => { lines.push(...o.lines.map((l) => l.text)); return quietNarrator.speak(o); } }), idea = (await studio.propose(ctx)).find((i) => shapeOf(i) === 'predicament')!, p = await studio.direct(ctx, idea, { destination: 'tiktok' });
    expect(lines).toEqual(expect.arrayContaining(['Nadia.', 'Piotr.', 'Wen.']));
    const voice = p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'audio' && /^(Nadia|Piotr|Wen)\.$/.test(c.name));
    expect(voice).toHaveLength(3);
  });
  it('ends on the state the viewer saw last, never on one that was undone', async () => {
    const ctx = context(choosing(withLast([0]), dir), dir), idea = (await studio.propose(ctx)).find((i) => shapeOf(i) === 'lastone')!;
    for (const d of ['tiktok', 'shorts'] as const) {
      const p = await studio.direct(ctx, idea, { destination: d }), shots = p.sequences[0].tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'capture').sort((a, b) => a.start - b.start), [before, last] = shots.slice(-2);
      const shown = (sec: number) => ctx.project.captures.cap.frames.findLast((f) => f.t <= sec + 1e-3)!.file;
      expect(p.cut.direction.ending).toMatch(/Sorry, Ollie/); expect(shown(last.timeMap[0].s)).toBe(shown(before.timeMap.at(-1)!.s));
    }
  });
  it('starts on a finished picture: never closer than the shot it settles into', async () => {
    for (const shape of ['predicament', 'countdown', 'lastone', 'howto']) for (const d of ['tiktok', 'reels', 'shorts'] as const) for (const s of (await make(shape, d)).sequences.slice(1)) {
      const c = s.tracks.flatMap((t) => t.clips).find((x) => x.kind === 'capture' && x.start === 0)!, keys = c.kind === 'capture' && !Array.isArray(c.view) && 'keys' in c.view ? c.view.keys.map((k) => k.v[2]) : [];
      if (s.name !== 'Opening: The one who plans' && keys.length > 1) expect(keys[0], `${shape} ${d} ${s.name}`).toBeGreaterThanOrEqual(keys[1] - 0.5);
      expect((await slicedAt({ project, projectDir: dir }, s, 0)).length, `${shape} ${d} ${s.name}`).toBe(0);
    }
  });
  it('marks only what is in the picture', async () => {
    for (const shape of ['predicament', 'countdown', 'lastone', 'outcome', 'howto']) for (const d of ['tiktok', 'reels', 'shorts'] as const) for (const s of (await make(shape, d)).sequences) for (const c of s.tracks.flatMap((t) => t.clips)) if (c.kind === 'capture') for (const h of c.highlights) {
      const [x, y, w] = Array.isArray(c.view) ? c.view : 'keys' in c.view ? c.view.keys.findLast((k) => k.f <= h.from + 6)!.v : [0, 0, 1], tall = (w * c.box[1]) / c.box[0], [rx, ry, rw, rh] = h.rect!;
      expect(rx + rw / 2 > x - w / 2 && rx + rw / 2 < x + w / 2 && ry + rh / 2 > y - tall / 2 && ry + rh / 2 < y + tall / 2, `${shape} ${d} ${s.name} ${c.beat}`).toBe(true);
    }
  });
  it('keeps the answer in the second half and names the product in every caption', async () => {
    for (const d of ['tiktok', 'reels', 'shorts'] as const) { const p = await make('predicament', d); expect(pacing(p.sequences[0], p.cut.promise!.paidAtFrame).after, d).toBeLessThan(0.5); expect(p.cut.post.caption).toContain('Roster'); expect(p.cut.post.searchPhrases.every((x) => /not measured/.test(x.why))).toBe(true); }
  });
  it('makes loops, long cuts and wide films on request, and does not stretch thin material', async () => {
    const loop = await make('lastone', 'reels', { targetSec: [5, 7] }), long = await make('predicament', 'shorts', { targetSec: [45, 90] }), wide = await make('predicament', 'web', { size: { width: 1920, height: 1080 } });
    expect(seconds(loop)).toBeLessThan(7.5); expect(loop.cut.warnings).toEqual([]);
    expect(seconds(long)).toBeGreaterThan(20); expect(long.cut.warnings.join()).toMatch(/did not stretch it to 45/);
    expect(wide.sequences[0]).toMatchObject({ width: 1920, height: 1080 }); expect(wide.cut.warnings).toEqual([]);
  });
  it('says what is missing when the shot is gone', async () => {
    const ctx = context(project, dir), idea = (await studio.propose(ctx))[0];
    await expect(studio.direct(context({ ...project, captures: {} }, dir), idea, { destination: 'tiktok' })).rejects.toThrow(/Read the site again/);
  });
});

describe('stories from asking a page something', () => {
  const step = (id: string, name: string, value: string, said: string, action: FactStep['action'] = 'type'): FactStep => ({ id, label: `Type ${value}`, action, name, value, t0: 1, t1: 2, said });
  const shown = (steps: FactStep[]) => ({
    facts: { demoId: 'd', kind: 'form', title: 'Ask', angle: 'phone', repeatable: true, varies: false, inputs: null, options: null, steps, outcome: { type: 'changed', names: [], said: steps.at(-1)!.said, before: 'Fill it in.', t0: 2, t1: 3, anchor: 'result', consistent: true }, contrast: null, without: [] },
    main: { id: 'm' }, trials: [{ id: 't' }], narrows: false,
  }) as unknown as Shown;
  const asked = { text: 'Which tin is better value?', asks: true, evidence: { id: 'q' } } as Asked;
  it('never lets one of two different answers stand for the whole', () => {
    const d = answerStories(shown([step('a', 'Price (Tall tin)', '3.10', 'The tall tin is better value.'), step('b', 'Price (Tall tin)', '4.90', 'The short tin is better value.')]), asked).filter((x) => !x.reject);
    expect(d.length).toBeGreaterThanOrEqual(3);
    // A story that shows the change says so; one that stops at the first answer says that it is one case.
    for (const x of d) expect(x.payoff, x.shape).toBe(x.shape === 'flip' || x.shape === 'outcome' ? 'The tall tin is better value, until the price changes' : 'With these numbers, the tall tin is better value');
    for (const x of d.filter((q) => q.payoff.startsWith('With'))) expect(x.beats.find((b) => b.role === 'payoff')!.line).toBe('Here, the tall tin is better value.');
    expect(d.find((x) => x.shape === 'outcome')).toMatchObject({ hook: "The tall tin is better value. Until it isn't.", title: "The tall tin is better value, until it isn't" });
  });
  it('says what was asked next to an answer that is only a number', () => {
    const d = answerStories(shown([step('a', 'Guests', '30', '3 kg rice', 'slide'), step('b', 'Guests', '12', '1.2 kg rice', 'slide')]), asked);
    expect(d.find((x) => x.shape === 'question')!.payoff).toBe('30 guests: 3 kg rice'); expect(d.find((x) => x.shape === 'flip')!.payoff).toBe('12 guests: 1.2 kg rice');
  });
  it('tells one change, one guess and one walk through it, each from its own part of the film', () => {
    const d = answerStories(shown([step('a', 'Price (Tall tin)', '3.10', 'The tall tin is better value. 0.31 / 100 g 0.36 / 100 g'), step('b', 'Price (Tall tin)', '4.90', 'The short tin is better value. 0.49 / 100 g 0.36 / 100 g')]), asked).filter((x) => !x.reject), line = (shape: string, role: string) => d.find((x) => x.shape === shape)!.beats.find((b) => b.role === role)?.line;
    expect(new Set(['outcome', 'guess', 'question'].map((x) => tellingOf(x as Shape, 2))).size).toBe(3);
    expect(line('outcome', 'turn')).toBe('Now the tall tin goes up to 4.90.'); expect(line('question', 'turn')).toBeUndefined();
    expect(line('question', 'button')).toBe('Check the price per 100 g, not the tin.');
  });
  it('says a change the way it happened', () => {
    const steps = [step('a', 'Price (Tall tin)', '3.10', 'x'), step('b', 'Price (Short tin)', '2.10', 'x'), step('c', 'Price (Tall tin)', '4.90', 'y'), step('d', 'Price (Tall tin)', '1.90', 'z')];
    const at = (i: number) => askLine({ steps: [steps[i]], last: steps[i], said: '', head: null }, 1, steps);
    expect(at(2)).toBe('Now the tall one goes up to 4.90.'); expect(at(3)).toBe('Now the tall one drops to 1.90.');
  });
});

describe('seeing what stands on a page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cut-see-')); afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it('finds lines, panels and bars, and tells a sliced one from a close-up', async () => {
    const cv = createCanvas(400, 300), x = cv.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 400, 300); x.fillStyle = '#111111'; x.font = '20px sans-serif'; x.fillText('A line of words', 20, 40); x.fillStyle = '#204030'; x.fillRect(20, 80, 360, 90); x.fillStyle = '#ffffff'; x.fillText('Inside it', 40, 130); x.fillStyle = '#aa3344'; x.fillRect(20, 200, 200, 24);
    writeFileSync(join(dir, 'p.png'), cv.toBuffer('image/png'));
    const seen = await see(dir, { viewport: { width: 400, height: 300, dpr: 1, mobile: true }, frames: [{ t: 0, file: 'p.png', hash: '' }] } as unknown as Capture, 0), shapes = seen.things.filter((t) => t.kind === 'shape');
    expect(seen.things.filter((t) => t.kind === 'type')).toHaveLength(2); expect(shapes).toHaveLength(2); expect(shapes.find((t) => t.panel)!.rect).toEqual([20, 80, 360, 90]);
    const wrong = (r: [number, number, number, number]) => slicedBy(seen, r).filter(looksWrong).map((s) => s.side);
    expect(wrong([0, 0, 400, 300])).toEqual([]); expect(wrong([0, 0, 90, 60])).toEqual(['right']); expect(wrong([0, 190, 190, 60])).toEqual(['right']); expect(wrong([0, 60, 200, 120])).toEqual([]);
  });
});

describe('retiming a film', () => {
  const cap = { frames: [0, 1, 1.03, 1.06, 1.1, 2].map((t) => ({ t })) } as Capture, total = (spans: { dur?: number }[]) => spans.reduce((s, x) => s + x.dur!, 0);
  it('plays every pin on its frame', () => {
    const spans = playPins(cap, [{ src: 0.5, at: 0 }, { src: 1, at: 0.4 }, { src: 1.9, at: 2 }]);
    expect(total(spans)).toBeCloseTo(2, 5); spans.forEach((s) => expect(s.dur! * 30).toBeCloseTo(Math.round(s.dur! * 30), 6));
    expect(spans.slice(1).every((s, i) => s.from >= spans[i].to - 0.05)).toBe(true);
  });
  it('halves gaps in the middle first when time is short', () => {
    expect(tapBeats(5, 4)).toEqual([1, 1, 1, 1]);
    const tight = tapBeats(8, 4.5); expect(tight.reduce((a, b) => a + b)).toBeLessThanOrEqual(4.5); expect(tight[0]).toBe(1);
  });
});

describe('stories from a page with nothing to operate', () => {
  const page = () => {
    const p = choosing(VOLUNTEERS), line = (id: string, role: string, text: string, y: number, section = '', h = 28, term?: string) => ({ id, role, text, y, section, h, term, x: term ? 120 : 24 });
    const blocks = [line('h', 'headline', 'A boatyard that never hurries', 60, '', 90), line('l', 'lead', 'We mend wooden boats, one at a time.', 170), line('t1', 'heading', 'What it costs', 300), line('b1', 'body', 'Ask. We only charge once it floats.', 340, 'What it costs'), line('t2', 'heading', 'The tide rule', 440), line('b2', 'body', 'Nobody works against the tide. The tide always wins.', 480, 'The tide rule', 52), line('q2', 'quote', '“I waited nine weeks and would again.”', 560, 'The tide rule', 52), line('b3', 'detail', 'Sundays, when nothing hurries but the gulls', 700, 'Hours', 28, 'Closed')];
    p.captures = { page: { ...p.captures.cap, id: 'page', name: 'The page', events: [], frames: [{ t: 0, file: 'x.png', hash: 'x' }], anchors: blocks.map((b) => ({ id: b.id, label: b.text, target: { selector: b.id }, track: [{ t: 0, rect: [b.x, b.y, 378 - b.x, b.h] as [number, number, number, number] }], text: [] })) } };
    p.evidence = Object.fromEntries(blocks.map((b) => [b.id, { id: b.id, studio: 'website' as const, kind: 'copy' as const, roles: ['context' as const], claim: `The page says: "${b.text}"`, basis: b.role === 'body' || b.role === 'lead' ? 'attributed' as const : 'quoted' as const, source: { captureId: 'page', t0: 0, t1: 6, rect: [b.x, b.y, 378 - b.x, b.h] as [number, number, number, number], quote: b.text }, strength: 0.45, context: [], data: { role: b.role, section: b.section, ...(b.term && { term: b.term }) } }]));
    p.sites[0] = { ...p.sites[0], productName: 'Tern Yard', interactive: false };
    return p;
  };
  it('uses only what the page says, in quotes, and never claims to have tried anything', async () => {
    const p = page(), good = usable(await studio.propose(context(p))), all = Object.values(p.evidence).map((e) => e.source.quote!).join(' ');
    expect(good.length).toBeGreaterThanOrEqual(3);
    expect(good.map(shapeOf)).toEqual(expect.arrayContaining(['callback', 'question', 'rule']));
    expect(good.find((i) => shapeOf(i) === 'question')!.hook).toBe('Guess what it costs.');
    expect(good.find((i) => shapeOf(i) === 'callback')!.evidence).toEqual(['h', 'l', 'b3']);
    expect(blocksOf(p).find((b) => b.e.id === 'b3')).toMatchObject({ label: 'Closed', labelRect: [24, 700, 90, 28] });
    for (const i of good) { expect(lines(i).join(' ')).not.toMatch(/\b(tap|try it|type|we tested|works for)\b/i); const q = /^“(.+)”$/.exec(i.payoff)![1].replace(/…$/, ''); expect(all.replace(/[“”]/g, '')).toContain(q.replace(/[“”]/g, '')); }
  });
});
