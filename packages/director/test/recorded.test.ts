/** What the kit guarantees for recorded pictures: joins that stay in their frame, music that stays under talk, and checks for the mistakes an editor would see at once. */
import { describe, expect, it } from 'vitest';
import type { Cut, Evidence, Project } from '@cut/core';
import { CutBuilder } from '../src/builder.ts';
import { checkCut } from '../src/check.ts';
import { layoutFor } from '../src/layout.ts';
import { getLook, LOOKS } from '../src/looks.ts';
import { evidence, project } from './helpers.ts';

const p = project(), builder = (look: string, scope = 'r1', o: Partial<ConstructorParameters<typeof CutBuilder>[0]> = {}) => new CutBuilder({ project: p, look, destination: 'shorts', name: 'Test', scope, ...o });

describe('joins', () => {
  const join = (look: string, box?: [number, number, number, number]) => { const b = builder(look); b.videoClip('vid', { from: 0, to: 2, sound: 'none' }); return b.videoClip('vid', { from: 5, to: 7, sound: 'none', transition: 'accent', ...(box && { box }) }).picture; };
  it('never lets a zoom or a whip spill over the words around a framed picture', () => {
    for (const id of Object.keys(LOOKS)) { const c = join(id), full = getLook(id).framing.layout === 'bleed'; if (!full) expect(['zoom', 'whip'], id).not.toContain(c.in?.type); }
    expect(join('creator').in?.type).toBe('zoom');
  });
  it('cuts straight between frames of different size', () => { for (const id of ['fast-tutorial', 'handmade', 'editorial']) expect(join(id, [36, 576, 1008, 700]).in, id).toBeUndefined(); });
});

describe('music under talk', () => {
  const bus = (level: boolean) => { const b = builder('editorial'); b.videoClip('vid', { from: 0, to: 4, sound: 'voice' }); b.bed({ gain: { keys: [{ f: 0, v: -20 }, { f: 60, v: -14 }] }, level }); return b.build().sequence.buses.find((x) => x.id === 'music')!; };
  it('follows the gain it was given instead of rising in every pause', () => { expect(bus(true).duck).toBeUndefined(); expect(bus(false).duck).toBeDefined(); });
});

it('gives the picture of a page as much height as a recording asks for', () => {
  const look = getLook('editorial'), tall = layoutFor({ ...look, framing: { ...look.framing, split: 0.61 } }, 'reels'), usual = layoutFor(look, 'reels');
  expect(tall.picture[3]).toBeGreaterThan(1920 * 0.6); expect(usual.picture[3]).toBeLessThan(1920 * 0.52);
  expect(tall.hook.y).toBeGreaterThan(tall.picture[3]); expect(tall.hook.y + tall.hook.maxHeight).toBeLessThanOrEqual(1500);
});

describe('checks on recordings', () => {
  const said = (id: string, claim: string, o: Partial<Evidence>): Evidence => evidence(id, claim, { studio: 'footage', kind: 'speech', source: { assetId: 'vid', t0: 0, t1: 3 }, ...o });
  /** An opening and a body over the same recording. */
  const film = (o: { open: [number, number]; body: [number, number]; hook?: string; captionY?: number; box?: [number, number, number, number]; evidence?: Evidence[] }): string => {
    const b = builder('creator', 'm1'), sec = o.open[1] - o.open[0], ev = o.evidence ?? [], q: Project = { ...p, evidence: { ...p.evidence, ...Object.fromEntries(ev.map((e) => [e.id, e])) } };
    b.openingUntil(sec);
    b.videoClip('vid', { from: o.body[0], to: o.body[1], sound: 'voice', ...(o.box && { box: o.box }) });
    if (o.captionY !== undefined) b.captionLines([{ text: 'Only one weekend works', at: sec, to: sec + 2 }], { y: o.captionY });
    b.payoff({ at: sec + 0.5, text: 'x' });
    const v = b.fork('Opening: a', 'o1', 'opening');
    v.videoClip('vid', { from: o.open[0], to: o.open[1], sound: 'voice', evidenceId: ev[0]?.id });
    if (o.hook) v.hook(o.hook, { at: 0, to: sec });
    v.endAt(sec);
    const open = v.build().sequence, slot = b.opening!; slot.sequenceId = open.id;
    const main = b.build().sequence; main.openings = { handoff: slot.duration, clipId: slot.id, active: 'v1', variants: [{ id: 'v1', label: 'a', hypothesis: 'h', sequenceId: open.id }] };
    const cut = { id: 'c', destination: 'shorts', sequenceId: main.id, name: 'x', promise: { text: 'x', paidAtFrame: Math.round((sec + 0.5) * 30) } } as Cut;
    return checkCut({ ...q, sequences: { [main.id]: main, [open.id]: open } }, cut).join('\n');
  };
  it('hears a sentence that is said twice, and lets a sound be compared twice', () => {
    expect(film({ open: [0, 3], body: [1, 6] })).toMatch(/plays 2\.0 s that the rest plays again/);
    expect(film({ open: [0, 3], body: [2, 6] })).not.toMatch(/plays again/);
    expect(film({ open: [0, 3], body: [0, 6], evidence: [said('ev_h', 'A hum is heard.', { kind: 'sound' })] })).not.toMatch(/plays again/);
  });
  it('sees a question that is answered while it is still asked', () => {
    const e = said('ev_a', 'It is one loose wire.', { data: { answers: true } });
    expect(film({ open: [0, 3], body: [6, 9], hook: 'Why was it humming?', evidence: [e] })).toMatch(/answered at 0\.0 s/);
    expect(film({ open: [0, 3], body: [6, 9], hook: 'It is one loose wire.', evidence: [e] })).not.toMatch(/answered/);
  });
  it('sees words over the thing the story is about, wherever the crop puts it', () => {
    const e = said('ev_t', 'Something is worked on.', { kind: 'action', data: { subject: true, box: [0.4, 0.55, 0.2, 0.2] } });
    expect(film({ open: [0, 3], body: [6, 9], captionY: 1220, evidence: [e] })).toMatch(/covers the thing the story is about/);
    expect(film({ open: [0, 3], body: [6, 9], captionY: 400, evidence: [e] })).not.toMatch(/covers the thing/);
  });
  it('sees a screen that is mostly empty', () => { expect(film({ open: [0, 3], body: [6, 9], box: [36, 200, 1008, 500] })).toMatch(/third of the screen is empty/); expect(film({ open: [0, 3], body: [6, 9] })).not.toMatch(/is empty/); });
});
