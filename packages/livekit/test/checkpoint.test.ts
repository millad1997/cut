import type { SequenceClip } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { choicesOf, describeCheckpoint, stepsUntil, suggestCheckpoints } from '../src/checkpoint.ts';
import { planGuided } from '../src/guided.ts';
import { CheckpointData } from '../src/manifest.ts';
import { pagesAt } from '../src/pages.ts';
import { capture, clip, film, project } from './helpers.ts';

const nest = (extra: Partial<SequenceClip> = {}): SequenceClip => ({ id: 'clip_n', kind: 'sequence', name: '', start: 30, duration: 60, locked: false, enabled: true, blend: 'normal', effects: [], sequenceId: 'seq_in', sourceIn: 10, box: [540, 960], transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, ...extra });

describe('where the page is', () => {
  it('gives the visible part of the page and the box it fills', () => {
    const [s] = pagesAt(project([film([clip()])]), 'seq_a', 30);
    expect(s.time).toBeCloseTo(1);
    expect(s.placement).toEqual({ view: [0, 100, 400, 600], box: { cx: 540, cy: 960, w: 800, h: 1200, rotation: 0, radius: 40 } });
  });
  it('follows an animated camera, scale and rotation', () => {
    const c = clip({ view: { keys: [{ f: 0, v: [200, 400, 400], ease: 'linear' }, { f: 100, v: [100, 200, 200] }] }, transform: { ...clip().transform, scale: 0.5, rotation: 30 } });
    const [s] = pagesAt(project([film([c])]), 'seq_a', 50);
    expect(s.placement!.view).toEqual([0, 75, 300, 450]);
    expect(s.placement!.box).toMatchObject({ w: 400, h: 600, rotation: 30, radius: 20 });
  });
  it('looks inside nested sequences, at the right time and size', () => {
    const inner = film([clip()], { id: 'seq_in' }), [s] = pagesAt(project([film([nest()]), inner]), 'seq_a', 50);
    expect(s.time).toBeCloseTo(1); // root 50 → nested 30
    expect(s.placement!.box).toMatchObject({ cx: 540, cy: 960, w: 400, h: 600, radius: 20 });
  });
  it('makes no claim about a tilted, fading or half transparent page', () => {
    const t = clip().transform;
    for (const c of [clip({ transform: { ...t, rotY: 20 } }), clip({ transform: { ...t, opacity: 0.5 } }), clip({ in: { type: 'dissolve', frames: 40 } })]) {
      const [s] = pagesAt(project([film([c])]), 'seq_a', 30);
      expect(s.placement).toBeNull();
      expect(s.notes).toHaveLength(1);
    }
  });
});

describe('getting to a moment', () => {
  it('repeats only what had been done by then', () => {
    const c = capture();
    expect(stepsUntil(c, 0.9)).toEqual({ steps: [], busy: null });
    expect(stepsUntil(c, 2.4).steps.map((s) => s.id)).toEqual(['one']);
    expect(stepsUntil(c, 4).steps.map((s) => s.id)).toEqual(['one', 'two']);
    expect(stepsUntil(c, 1.1).busy).toBe('Tap One'); // a picture is still to come
    expect(stepsUntil(c, 1.3).busy).toBeNull();
  });
  it('types only what was on screen so far', () => {
    const c = capture({
      script: [{ id: 'name', type: 'type', label: 'Type a name', value: 'Ada', target: { selector: '#n' }, waitFor: { selector: '#out', text: 'Hello Ada' } }],
      events: [{ t: 1, type: 'tap', stepId: 'name' }, { t: 1.1, type: 'type', stepId: 'name', text: 'A' }, { t: 1.2, type: 'type', stepId: 'name', text: 'Ad' }, { t: 1.3, type: 'type', stepId: 'name', text: 'Ada' }, { t: 1.5, type: 'settle', stepId: 'name' }],
    });
    expect(stepsUntil(c, 1.25).steps[0]).toMatchObject({ value: 'Ad' });
    expect(stepsUntil(c, 1.25).steps[0].waitFor).toBeUndefined();
    expect(stepsUntil(c, 1.6).steps[0]).toMatchObject({ value: 'Ada', waitFor: { text: 'Hello Ada' } });
  });
  it('describes a checkpoint completely, and keeps what a person chose', () => {
    const p = project([film([clip()])]), d = describeCheckpoint(p, 'seq_a', 60);
    expect(CheckpointData.parse(d)).toMatchObject({ captureId: 'cap_a', captureTime: 2, window: { width: 400, height: 800 }, marks: [{ selector: '#out', text: '1 chosen', rect: [20, 600, 360, 60] }], resume: { when: 'state', selector: '#out', text: 'Done' }, mine: false, notes: [] });
    expect(d.instructions).toBe('Your turn. Tap “Two”, or try something else.');
    expect(describeCheckpoint(p, 'seq_a', 60, { instructions: 'Pick two.', resume: { when: 'button' }, fallback: 'skip', mine: true })).toMatchObject({ instructions: 'Pick two.', resume: { when: 'button' }, fallback: 'skip', mine: true });
  });
  it('remembers what a person decided and works out the rest again', () => {
    const p = project([film([clip()])]), d = describeCheckpoint(p, 'seq_a', 60, { instructions: 'Pick two.' });
    expect(choicesOf(d)).toEqual({ instructions: 'Pick two.', clipId: 'clip_a' });
    const later = describeCheckpoint(p, 'seq_a', 10, choicesOf(d)); // the checkpoint was moved to before the first tap
    expect(later).toMatchObject({ instructions: 'Pick two.', resume: { when: 'state', text: '1 chosen' }, steps: [] });
    expect(choicesOf(undefined)).toEqual({});
  });
  it('says why there is nothing to hand over', () => {
    const p = project([film([clip({ duration: 40 })])]);
    expect(() => describeCheckpoint(p, 'seq_a', 80)).toThrow(/No filmed page is on screen/);
    expect(() => describeCheckpoint(p, 'seq_a', 500)).toThrow(/outside this timeline/);
  });
  it('shows a page filmed whole in a window of normal height, scrolled to the camera', () => {
    const c = capture({ viewport: { width: 400, height: 4000, dpr: 2, mobile: true }, script: [{ id: 'page', type: 'hold', value: '6000', label: '' }], events: [], anchors: [{ id: 'x', label: '', target: { selector: '#x' }, track: [{ t: 0, rect: [0, 2000, 400, 50] }], text: [{ t: 0, text: 'Here' }] }] });
    const d = describeCheckpoint(project([film([clip({ view: [200, 2000, 400] })])], [c]), 'seq_a', 60);
    expect(d.window).toEqual({ width: 400, height: 870 });
    expect(d.steps).toMatchObject([{ type: 'scrollTo', value: 'y=1565' }]);
    expect(d.placement!.view).toEqual([0, 135, 400, 600]);
    expect(d.marks[0].rect).toEqual([0, 435, 400, 50]);
    expect(d.resume).toEqual({ when: 'button' });
  });
});

describe('suggesting a moment', () => {
  it('picks the calm before the action that decides the story', () => {
    const [s, ...more] = suggestCheckpoints(project([film([clip()])]), 'seq_a');
    expect(more).toEqual([]);
    expect(s.frame).toBe(75 - 12 - 1); // the tap is at 2.5 s; the finger needs 12 frames to get there
    expect(s).toMatchObject({ label: 'Your turn: Two', data: { captureTime: 2.067, notes: [] } });
  });
  it('waits for the camera to rest', () => {
    const view = { keys: [{ f: 40, v: [200, 400, 400] as [number, number, number], ease: 'linear' as const }, { f: 70, v: [200, 320, 300] as [number, number, number] }] };
    expect(suggestCheckpoints(project([film([clip({ view })])]), 'seq_a')[0].frame).toBeGreaterThanOrEqual(70);
  });
  it('has nothing to suggest when nobody uses the page', () => {
    expect(suggestCheckpoints(project([film([clip()])], [capture({ script: [], events: [] })]), 'seq_a')).toEqual([]);
    expect(suggestCheckpoints(project([film([clip({ timeMap: [{ f: 0, s: 3.2 }, { f: 120, s: 4 }] })])]), 'seq_a')).toEqual([]); // the action was cut out
  });
});

describe('the guided recording', () => {
  it('starts on the filmed moment and offers what follows', () => {
    const g = planGuided(capture(), 2)!;
    expect(g).toMatchObject({ start: 2, exact: true, steps: [{ kind: 'tap', label: 'Tap Two', rect: [100, 300, 200, 40], from: 2.5, to: 3.1 }] });
    expect(g.frames.map((f) => [f.t, f.hash])).toEqual([[2, 'h2'], [2.55, 'h3'], [2.7, 'h4']]);
  });
  it('starts over when nothing was done afterwards, and admits it', () => { expect(planGuided(capture(), 3.5)).toMatchObject({ start: 0, exact: false, steps: [{ label: 'Tap One' }, { label: 'Tap Two' }] }); });
  it('is missing when nothing was ever done', () => { expect(planGuided(capture({ script: [], events: [] }), 1)).toBeNull(); });
});
