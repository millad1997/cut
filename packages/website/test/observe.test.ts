import { describe, expect, it } from 'vitest';
import { ambientKeys, answering, judgeOutcome, normaliseGroups, outputChanges, remainingIn, type Remaining } from '../src/observe.ts';
import type { GroupItem, ItemGroup, PageText, Snapshot } from '../src/types.ts';

const text = (k: string, t: string, o: Partial<PageText> = {}): PageText => ({ k, t, r: [0, 0, 100, 20], fs: 16, fw: 400, color: '#000000', bg: '#ffffff', tag: 'p', role: '', live: '', level: 0, ...o });
const item = (name: string, look: 'plain' | 'dim' | 'lit' | 'struck' = 'plain', o: Partial<GroupItem> = {}): GroupItem => ({
  k: `#list > li:nth-of-type(${name})`, t: name, name, cls: look === 'lit' ? 'card best' : look === 'dim' ? 'card out' : 'card', r: [0, 0, 50, 20],
  sig: { plain: 'rgb(255,255,255)||a', dim: 'rgb(255,255,255)||b', lit: 'rgb(20,140,70)||c', struck: 'rgb(255,255,255)||d' }[look], emph: { plain: 1, dim: 0.3, lit: 1.6, struck: 0.6 }[look],
  flags: { disabled: false, checked: false, dim: look === 'dim', struck: look === 'struck', interactive: false }, ...o,
});
const group = (items: GroupItem[], o: Partial<ItemGroup> = {}): ItemGroup => ({ key: 'g', container: '#list', sel: '#list', kind: 'list', label: '', labelFrom: '', hints: [], rows: 1, cols: items.length, rowLabels: [], colLabels: [], items, ...o });
const page = (texts: PageText[], groups: ItemGroup[] = []): Snapshot => ({ url: 'http://x/', title: '', vw: 400, vh: 800, sx: 0, sy: 0, docW: 400, docH: 800, texts, controls: [], groups, canvases: [], dialogs: [], truncated: false });
const names = ['Mon', 'Tue', 'Wed', 'Thu'];

describe('what is left', () => {
  const start = group(names.map((n) => item(n)));
  it('counts items that were not ruled out', () => {
    expect(remainingIn(start, group([item('Mon', 'dim'), item('Tue'), item('Wed', 'struck'), item('Thu', 'dim')]))).toMatchObject({ how: 'ruled-out', total: 4, left: 1, names: ['Tue'] });
  });
  it('counts the marked ones when nothing is ruled out', () => {
    expect(remainingIn(start, group([item('Mon'), item('Tue', 'lit'), item('Wed'), item('Thu', 'lit')]))).toMatchObject({ how: 'marked', left: 2, names: ['Tue', 'Thu'] });
  });
  it('counts a highlighted survivor once, next to ruled-out ones', () => {
    expect(remainingIn(start, group([item('Mon', 'dim'), item('Tue', 'dim'), item('Wed', 'lit'), item('Thu', 'dim')]))).toMatchObject({ left: 1, names: ['Wed'] });
  });
  it('reports zero, not nothing, when everything is ruled out or filtered away', () => {
    expect(remainingIn(start, group(names.map((n) => item(n, 'dim'))))).toMatchObject({ left: 0, names: [] });
    expect(remainingIn(start, group([]))).toMatchObject({ how: 'filtered', left: 0, total: 4 });
  });
  it('sees a filter, but not a list that was replaced by another', () => {
    expect(remainingIn(start, group([item('Tue'), item('Thu')]))).toMatchObject({ how: 'filtered', left: 2 });
    expect(remainingIn(start, group([item('Jan'), item('Feb')]))).toBeNull();
    expect(remainingIn(start, start)).toBeNull();
  });
  it('reads whole columns marked in a grid', () => {
    const cells = (mark: number | null) => [0, 1].flatMap((row) => [0, 1, 2].map((col) => item(`${row}${col}`, mark === col ? 'lit' : 'plain', { row, col })));
    const grid = (mark: number | null) => group(cells(mark), { kind: 'matrix', rows: 2, cols: 3, colLabels: ['Mon', 'Tue', 'Wed'] });
    expect(remainingIn(grid(null), grid(1))).toMatchObject({ how: 'columns', total: 3, left: 1, names: ['Tue'] });
  });
});

describe('which group answers', () => {
  const r = (key: string, left: number): Remaining => ({ key, sel: key, label: '', how: 'marked', total: 6, left, names: ['a'], keys: [], states: [] });
  const series: Record<string, number[]> = { rows: [1, 2, 3, 4], sam: [4, 4, 4, 4], everyone: [4, 3, 2, 2] };
  it('ignores rows that only mirror the switches', () => {
    expect(answering([r('rows', 4), r('sam', 4), r('everyone', 2)], (k) => series[k], true).map((x) => x.key)).toEqual(['everyone']);
  });
  it('claims nothing when no group narrows', () => {
    expect(answering([r('rows', 4), r('sam', 4)], (k) => series[k], true)).toEqual([]);
  });
});

describe('outcome', () => {
  const left = (n: number, total = 7): Remaining => ({ key: 'g', sel: '#list', label: 'Dishes', how: 'ruled-out', total, left: n, names: Array(n).fill('x'), keys: [], states: [] });
  const said = (after: string) => [{ region: '#out', before: 'Pick someone', after, live: true, fontSize: 20, rect: [0, 0, 1, 1] as [number, number, number, number], score: 5 }];
  const noun = () => ({ many: 'dishes', one: 'dish', from: 'label' as const, sure: true });
  it.each([[1, 'Only 1 dish works', 'one'], [0, 'No dish works', 'none'], [3, '3 dishes still work', 'several']] as const)('%i left is "%s"', (n, words, type) => {
    expect(judgeOutcome(said(words), [left(n)], noun)).toMatchObject({ type, consistent: true, counted: { left: n } });
  });
  it('makes no count claim when the page and the count disagree', () => {
    expect(judgeOutcome(said('2 dishes still work'), [left(1)], noun)).toMatchObject({ type: 'changed', consistent: false, stated: 2 });
  });
  it('trusts the counted group that agrees with the page', () => {
    expect(judgeOutcome(said('Only 1 dish works'), [{ ...left(4), key: 'other' }, left(1)], noun).counted?.key).toBe('g');
  });
  it('does not read "No errors" as an empty result', () => {
    expect(judgeOutcome(said('No errors'), [], noun).type).toBe('changed');
    expect(judgeOutcome(said('No results'), [], noun).type).toBe('none');
    expect(judgeOutcome(said('220 °C'), [], noun).type).toBe('value');
    expect(judgeOutcome([], [], noun).type).toBe('nothing');
  });
});

describe('changed text', () => {
  it('joins the parts of one readout and prefers the live region', () => {
    const a = page([text('#out > b', '-', { live: '#out' }), text('#out > i', 'unit', { live: '#out' }), text('#side', 'one')]);
    const b = page([text('#out > b', '72', { live: '#out' }), text('#out > i', 'kg', { live: '#out' }), text('#side', 'two')]);
    const c = outputChanges(a, b);
    expect(c.map((x) => x.region)).toEqual(['#out', '#side']);
    expect(c[0]).toMatchObject({ before: '- · unit', after: '72 · kg', live: true });
  });
  it('leaves out the control itself and things that move on their own', () => {
    const a = page([text('#field', '1', { field: true }), text('#clock', '10:00'), text('#sum', '2')]);
    const b = page([text('#field', '5', { field: true }), text('#clock', '10:01'), text('#sum', '10')]);
    const tick = ambientKeys(a, page([text('#field', '1', { field: true }), text('#clock', '10:01'), text('#sum', '2')]));
    expect(outputChanges(a, b, { operated: ['#field'], ambient: tick }).map((x) => x.region)).toEqual(['#sum']);
  });
});

it('drops the corner cell of a header row', () => {
  const head = group([item('Guests'), item('Mon'), item('Tue'), item('Wed')], { key: 'h' });
  const grid = group([], { key: 'm', kind: 'matrix', rows: 2, cols: 3, colLabels: ['Mon', 'Tue', 'Wed'] });
  expect(normaliseGroups(page([], [head, grid]))[0].items.map((i) => i.name)).toEqual(['Mon', 'Tue', 'Wed']);
});
