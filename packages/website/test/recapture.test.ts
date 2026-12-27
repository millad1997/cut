import { describe, expect, it } from 'vitest';
import type { Capture, Evidence } from '@cut/core';
import type { FilmedStep } from '../src/capture.ts';
import { carryEvidence, compareShots } from '../src/recapture.ts';

const capture = (o: { result?: string; head?: string; gone?: boolean; dom?: string; hash?: string } = {}) => ({
  frames: [{ t: 0, file: 'a', hash: o.hash ?? 'h' }], fingerprint: { text: 't', dom: o.dom ?? 'd', style: 's', resources: [] },
  anchors: [
    { id: 'headline', label: 'Headline', target: { selector: 'h1' }, track: [{ t: 0, rect: [0, 0, 1, 1] }], text: [{ t: 0, text: o.head ?? 'Hello' }] },
    { id: 'result', label: 'Result', target: { selector: '#r' }, track: [{ t: 0, rect: o.gone ? null : [0, 0, 1, 1] }], text: [{ t: 0, text: 'Pick' }, { t: 1, text: o.result ?? '1 dish works' }] },
  ],
}) as unknown as Capture;
const steps = (left: number) => [{ stepId: 'tap-a', label: 'Tap A', type: 'tap', t0: 1, t1: 2, outputs: [], remaining: [{ left, total: 7 }] }] as unknown as FilmedStep[];
const was = { capture: capture(), steps: steps(1) };

describe('comparing two films of one script', () => {
  it('is quiet when nothing changed', () => expect(compareShots(was, was, 'demo')).toEqual({ status: 'ok', detail: 'Nothing changed.' }));
  it('names a changed result', () => {
    const c = compareShots(was, { capture: capture({ result: 'No dish works' }), steps: steps(0) }, 'demo');
    expect(c).toEqual({ status: 'claim-changed', detail: 'The result used to say "1 dish works". It now says "No dish works".' });
  });
  it('notices a changed count even when the words stay', () => expect(compareShots(was, { capture: capture(), steps: steps(2) }, 'demo')).toMatchObject({ status: 'claim-changed', detail: 'After "Tap A" there used to be 1 of 7 left. Now there are 2 of 7.' }));
  it('names a missing part', () => expect(compareShots(was, { capture: capture({ gone: true }), steps: steps(1) }, 'demo')).toEqual({ status: 'missing-anchor', detail: '"Result" is no longer on the page.' }));
  it('calls new looks outdated, not wrong', () => {
    expect(compareShots(was, { capture: capture({ head: 'Hi' }), steps: steps(1) }, 'demo').status).toBe('stale');
    expect(compareShots(was, { capture: capture({ dom: 'x', hash: 'i' }), steps: steps(1) }, 'demo')).toMatchObject({ status: 'stale', detail: expect.stringContaining('layout') });
  });
  it('treats any changed quotation on a plain page as a changed claim', () => expect(compareShots({ capture: capture(), steps: [] }, { capture: capture({ head: 'Hi' }), steps: [] }, 'page').status).toBe('claim-changed'));
});

it('keeps evidence ids when the story keeps its shape, and withdraws what is gone', () => {
  const ev = (id: string, kind: Evidence['kind'], roles: Evidence['roles'], claim: string) => ({ id, kind, roles, claim }) as Evidence;
  const old = [ev('a', 'state', ['setup'], '5 guests'), ev('b', 'interaction', ['proof', 'payoff', 'hook'], 'leaves 1'), ev('c', 'comparison', ['problem', 'context'], 'without A, 3')];
  const r = carryEvidence(old, [ev('x', 'state', ['setup'], '6 guests'), ev('y', 'interaction', ['proof', 'payoff'], 'leaves 2')]);
  expect(r.evidence.map((e) => [e.id, e.claim])).toEqual([['a', '6 guests'], ['b', 'leaves 2']]);
  expect(r.withdrawn.map((e) => e.id)).toEqual(['c']);
});
