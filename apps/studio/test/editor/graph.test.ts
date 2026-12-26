import type { Effect, EffectGraph } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { addNode, connect, disconnect, problemsOf, refusal, removeNode, tidyGraph, toGraph, toList, upTo } from '../../src/editor/logic/graph.ts';

const fx = (id: string, type: Effect['type'], enabled = true): Effect => ({ id, type, enabled, params: {} });
const line = (): EffectGraph => toGraph([fx('a', 'color'), fx('b', 'blur'), fx('off', 'grain', false), fx('c', 'vignette')]).graph;
const edges = (g: EffectGraph) => g.edges.map((e) => `${e.from}>${e.to}${e.port === 'in' ? '' : `.${e.port}`}`).sort();

describe('effects as nodes', () => {
  it('turns a list into a line and back without losing or reordering anything', () => {
    const { graph, rest } = toGraph([fx('a', 'color'), fx('b', 'blur'), fx('off', 'grain', false)]);
    expect(edges(graph)).toEqual(['a>b', 'b>result', 'clip>a']);
    expect(rest.map((e) => e.id)).toEqual(['off']);
    expect(toList(graph)).toMatchObject({ effects: [{ id: 'a', type: 'color' }, { id: 'b', type: 'blur' }] });
  });
  it('explains why a branching graph cannot be a list', () => {
    const g = line(), m = addNode(g, 'merge', 'b');
    expect(toList(g)).toMatchObject({ why: expect.stringContaining('“Combine”') });
    removeNode(g, m);
    const lone = addNode(g, 'solid', null);
    expect(toList(g)).toMatchObject({ why: expect.stringContaining('would be lost') });
    removeNode(g, lone);
    expect('effects' in toList(g)).toBe(true);
  });
  it('refuses circles, dead ends and sources that take nothing', () => {
    const g = line(), s = addNode(g, 'noise', null);
    expect(refusal(g, 'c', 'a', 'in')).toMatch(/round in circles/);
    expect(refusal(g, 'a', 'a', 'in')).toMatch(/itself/);
    expect(refusal(g, 'result', 'a', 'in')).toMatch(/end of the line/);
    expect(refusal(g, 'a', s, 'in')).toMatch(/takes no picture/);
    expect(() => connect(g, 'c', 'a', 'in')).toThrow(/round in circles/);
    expect(edges(g)).toEqual(['a>b', 'b>c', 'c>result', 'clip>a']);
  });
  it('puts a node into the line, and closes the line when one leaves', () => {
    const g = line(), id = addNode(g, 'glow', 'a');
    expect(edges(g)).toContain(`a>${id}`); expect(edges(g)).toContain(`${id}>b`);
    expect(new Set(g.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(g.nodes.length);
    removeNode(g, id);
    expect(edges(g)).toEqual(['a>b', 'b>c', 'c>result', 'clip>a']);
    expect(() => removeNode(g, 'clip')).toThrow(/always stay/);
  });
  it('lays a loose source over the picture when it is combined', () => {
    const g = line(), s = addNode(g, 'noise', null), m = addNode(g, 'merge', s);
    expect(edges(g)).toEqual(['a>b', 'b>c', `c>${m}`, 'clip>a', `${m}>result`, `${s}>${m}.over`].sort());
    expect(problemsOf(g)).toEqual([]);
    expect(g.nodes.find((n) => n.id === m)!.params.mix).toBeLessThan(1); // the clip stays visible
    const t = addNode(g, 'solid', null), k = addNode(g, 'mask', t);
    expect(edges(g)).toEqual(expect.arrayContaining([`${m}>${k}`, `${t}>${k}.mask`, `${k}>result`]));
  });
  it('gives every input one picture', () => {
    const g = line();
    connect(g, 'a', 'result', 'in');
    expect(edges(g)).toEqual(['a>b', 'a>result', 'b>c', 'clip>a']);
  });
  it('names what is unfinished', () => {
    const g = line(), m = addNode(g, 'mask', 'c');
    expect(problemsOf(line())).toEqual([]);
    expect(problemsOf(g)).toMatchObject([{ id: m, text: expect.stringContaining('No mask') }]);
    connect(g, 'a', m, 'mask'); disconnect(g, 'result', 'in');
    expect(problemsOf(g).find((x) => x.id === 'result')?.text).toMatch(/without effects/);
    expect(problemsOf(g).find((x) => x.id === 'b')?.text).toMatch(/changes nothing/);
  });
  it('lays nodes out in the order pictures flow', () => {
    const g = line(), m = addNode(g, 'merge', 'c'), s = addNode(g, 'solid', null);
    connect(g, s, m, 'over'); tidyGraph(g);
    const x = (id: string) => g.nodes.find((n) => n.id === id)!.x;
    expect(['clip', 'a', 'b', 'c', m, 'result'].map(x)).toEqual([0, 1, 2, 3, 4, 5].map((n) => n * 200));
    expect(x(s)).toBe(600);
    expect(g.nodes.filter((n) => n.id !== s).every((n) => n.y === 0)).toBe(true);
  });
  it('shows a step in between', () => { expect(edges(upTo(line(), 'b'))).toEqual(['a>b', 'b>c', 'b>result', 'clip>a']); });
});
