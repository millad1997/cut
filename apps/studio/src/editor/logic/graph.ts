/**
 * Effects as connected nodes. A graph always has one node for the clip itself and one for the result; everything between
 * them is an effect or a node that combines pictures. Pictures flow one way, so a connection that would loop is refused.
 */
import { newId, type Effect, type EffectGraph } from '@cut/core';
import { NODE_PORTS } from '@cut/renderer';
import { effectName } from './properties.ts';

export type Node = EffectGraph['nodes'][number];
export type Edge = EffectGraph['edges'][number];
export const portsOf = (type: Node['type']): string[] => (type === 'input' || type === 'solid' || type === 'noise' ? [] : NODE_PORTS[type] ?? ['in']);
export const hasOutput = (type: Node['type']): boolean => type !== 'output';
export const PORT_NAMES: Record<string, string> = { in: 'Picture', over: 'On top', mask: 'Mask' };
/** Nodes that are not effects, in the order they are offered. */
export const COMBINERS = ['merge', 'mask', 'transform', 'solid', 'noise'] as const;
export const NODE_W = 148, HEAD_H = 28, PORT_H = 20;
export const nodeHeight = (n: Pick<Node, 'type'>): number => HEAD_H + Math.max(1, portsOf(n.type).length) * PORT_H + 6;

/** The same look as the list, laid out left to right. Effects that are switched off stay behind in the list. */
export function toGraph(effects: Effect[]): { graph: EffectGraph; rest: Effect[] } {
  const on = effects.filter((e) => e.enabled), graph: EffectGraph = { nodes: [{ id: 'clip', type: 'input', params: {}, x: 0, y: 0 }, ...on.map((e, i) => ({ id: e.id, type: e.type, params: e.params, x: (i + 1) * (NODE_W + 52), y: 0 })), { id: 'result', type: 'output', params: {}, x: (on.length + 1) * (NODE_W + 52), y: 0 }], edges: [] };
  graph.edges = graph.nodes.slice(1).map((n, i) => ({ from: graph.nodes[i].id, to: n.id, port: 'in' }));
  return { graph, rest: effects.filter((e) => !e.enabled) };
}
/** What a list cannot do in a graph, said before it is lost. */
export const lostInGraph = (effects: Effect[]): string | null => (effects.some((e) => e.enabled && e.type === 'motion-blur' && !(Number(e.params.length) > 0)) ? 'Blur that follows the movement of the clip only works in the list. As a node, motion blur is a fixed smear.' : null);

/** The effects in order when the graph is one plain line, otherwise why it cannot be a list. */
export function toList(g: EffectGraph): { effects: Effect[] } | { why: string } {
  const out = g.nodes.find((n) => n.type === 'output'), effects: Effect[] = [], seen = new Set<string>();
  if (!out) return { why: 'The graph has no result node.' };
  let at: Node = out;
  for (;;) {
    const e = g.edges.find((x) => x.to === at.id && x.port === 'in'), from = e && g.nodes.find((n) => n.id === e.from);
    if (!from || seen.has(from.id)) return { why: 'Nothing leads from the clip to the result.' };
    seen.add(from.id);
    if (from.type === 'input') break;
    if ((COMBINERS as readonly string[]).includes(from.type)) return { why: `“${effectName(from.type)}” only exists as a node, so this cannot be a plain list.` };
    effects.unshift({ id: from.id, type: from.type as Effect['type'], enabled: true, params: from.params });
    at = from;
  }
  const idle = g.nodes.find((n) => n.type !== 'output' && !seen.has(n.id));
  return idle ? { why: `“${effectName(idle.type)}” is not on the way to the result and would be lost. Delete it first.` } : { effects };
}

/** True when `to` already feeds `from`, directly or through others. */
export function wouldLoop(g: EffectGraph, from: string, to: string): boolean {
  const todo = [from], seen = new Set<string>();
  while (todo.length) { const id = todo.pop()!; if (id === to) return true; if (seen.has(id)) continue; seen.add(id); for (const e of g.edges) if (e.to === id) todo.push(e.from); }
  return false;
}
/** Why two nodes cannot be connected, or null when they can. */
export function refusal(g: EffectGraph, from: string, to: string, port: string): string | null {
  const a = g.nodes.find((n) => n.id === from), b = g.nodes.find((n) => n.id === to);
  if (!a || !b) return 'That node is no longer there.';
  if (!hasOutput(a.type)) return 'The result is the end of the line. Nothing can come after it.';
  if (!portsOf(b.type).includes(port)) return `“${effectName(b.type)}” takes no picture in.`;
  if (from === to) return 'A node cannot feed itself.';
  return wouldLoop(g, from, to) ? `“${effectName(b.type)}” already feeds “${effectName(a.type)}”, so this would go round in circles.` : null;
}
/** One picture per input: a new connection replaces the old one. */
export function connect(g: EffectGraph, from: string, to: string, port: string): void {
  const no = refusal(g, from, to, port);
  if (no) throw new Error(no);
  disconnect(g, to, port);
  g.edges.push({ from, to, port });
}
export function disconnect(g: EffectGraph, to: string, port: string): void { const i = g.edges.findIndex((e) => e.to === to && e.port === port); if (i >= 0) g.edges.splice(i, 1); }

/**
 * Adds a node into the line behind `after`, or right before the result. When `after` is a loose source such as noise and
 * the new node takes two pictures, the source is what goes on top, or the mask, and the clip keeps coming through below.
 */
export function addNode(g: EffectGraph, type: Node['type'], after: string | null): string {
  const loose = g.nodes.find((n) => n.id === after && n.type !== 'input' && !portsOf(n.type).length && !g.edges.some((e) => e.from === n.id)), second = portsOf(type)[1];
  if (loose && second) {
    const id = addNode(g, type, null);
    g.edges.push({ from: loose.id, to: id, port: second });
    // A source covers the whole frame. Laid on at full strength it would hide the clip and look like a fault.
    if (type === 'merge') g.nodes.find((n) => n.id === id)!.params = loose.type === 'noise' ? { mode: 'overlay', mix: 0.35 } : { mix: 0.5 };
    return id;
  }
  const id = newId('nod'), out = g.nodes.find((n) => n.type === 'output')!, from = g.nodes.find((n) => n.id === after && hasOutput(n.type)), port = portsOf(type)[0];
  const next = g.edges.find((e) => (from ? e.from === from.id : e.to === out.id && e.port === 'in')), at = from ?? g.nodes.find((n) => n.id === next?.from);
  const node: Node = { id, type, params: {}, x: (at?.x ?? 0) + NODE_W + 52, y: at?.y ?? 0 };
  g.nodes.push(node);
  if (!port) { node.x = at?.x ?? 0; node.y = (at?.y ?? 0) + 110; settle(g, node); return id; } // a source waits to be connected
  if (at) g.edges.push({ from: at.id, to: id, port });
  if (next) { next.from = id; const gap = (g.nodes.find((n) => n.id === next.to)?.x ?? 0) - node.x; if (gap < NODE_W + 30) push(g, next.to, NODE_W + 52 - gap); }
  settle(g, node);
  return id;
}
/** Moves a node and everything after it to the right. */
function push(g: EffectGraph, id: string, by: number, seen = new Set<string>()): void { if (seen.has(id)) return; seen.add(id); const n = g.nodes.find((x) => x.id === id); if (n) n.x += by; for (const e of g.edges) if (e.from === id) push(g, e.to, by, seen); }
/** Never lets a new node land on top of another. */
function settle(g: EffectGraph, n: Node): void { while (g.nodes.some((x) => x !== n && Math.abs(x.x - n.x) < NODE_W && Math.abs(x.y - n.y) < 60)) n.y += 80; }

/** Takes a node out and joins its neighbours, so removing an effect from a line does not cut the line. */
export function removeNode(g: EffectGraph, id: string): void {
  const n = g.nodes.find((x) => x.id === id);
  if (!n || n.type === 'input' || n.type === 'output') throw new Error('The clip and the result always stay.');
  const from = g.edges.find((e) => e.to === id && e.port === portsOf(n.type)[0])?.from;
  g.edges = g.edges.filter((e) => e.to !== id);
  for (const e of g.edges) if (e.from === id && from) e.from = from;
  g.edges = g.edges.filter((e) => e.from !== id);
  g.nodes.splice(g.nodes.indexOf(n), 1);
}

/** Columns by distance from the clip, rows in the order things are combined. */
export function tidyGraph(g: EffectGraph): void {
  const depth = new Map<string, number>(), of = (id: string, trail: string[] = []): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (trail.includes(id)) return 0;
    const d = Math.max(-1, ...g.edges.filter((e) => e.to === id).map((e) => of(e.from, [...trail, id]))) + 1;
    depth.set(id, d);
    return d;
  };
  for (const n of g.nodes) of(n.id);
  const last = Math.max(0, ...depth.values()), rows = new Map<number, number>();
  // Sources sit right before what they feed instead of far to the left.
  for (const n of g.nodes) if (n.type === 'output') depth.set(n.id, last); else if (!portsOf(n.type).length && n.type !== 'input') { const uses = g.edges.filter((e) => e.from === n.id).map((e) => depth.get(e.to)!); if (uses.length) depth.set(n.id, Math.max(0, Math.min(...uses) - 1)); }
  const main = new Set<string>();
  for (let id: string | undefined = g.nodes.find((n) => n.type === 'output')?.id; id && !main.has(id); id = g.edges.find((e) => e.to === id && e.port === 'in')?.from) main.add(id);
  for (const n of [...g.nodes].sort((a, b) => Number(main.has(b.id)) - Number(main.has(a.id)))) { const d = depth.get(n.id)!, row = rows.get(d) ?? (main.has(n.id) ? 0 : 1); n.x = d * (NODE_W + 52); n.y = row * 100; rows.set(d, row + 1); }
}

export interface Problem { id: string | null; text: string }
/** What is unfinished, in words, for the node it concerns. The picture still draws; this explains what it leaves out. */
export function problemsOf(g: EffectGraph): Problem[] {
  const out: Problem[] = [], result = g.nodes.find((n) => n.type === 'output'), into = (id: string, port: string) => g.edges.some((e) => e.to === id && e.port === port && g.nodes.some((n) => n.id === e.from));
  if (!result) return [{ id: null, text: 'There is no result node, so the effects are skipped.' }];
  if (!into(result.id, 'in')) out.push({ id: result.id, text: 'Nothing is connected to the result, so the clip is shown without effects.' });
  const used = new Set<string>(), todo = [result.id];
  while (todo.length) { const id = todo.pop()!; if (used.has(id)) continue; used.add(id); for (const e of g.edges) if (e.to === id) todo.push(e.from); }
  for (const n of g.nodes) {
    if (n.type === 'output') continue;
    if (!used.has(n.id)) { out.push({ id: n.id, text: n.type === 'input' ? 'The clip itself is not connected, so it does not show.' : 'Does not lead to the result, so it changes nothing.' }); continue; }
    if (n.type === 'merge' && !into(n.id, 'over')) out.push({ id: n.id, text: 'Nothing to lay on top yet. The picture passes through.' });
    else if (n.type === 'mask' && !into(n.id, 'mask')) out.push({ id: n.id, text: 'No mask is connected yet. The picture passes through.' });
    else if (portsOf(n.type)[0] && !into(n.id, 'in')) out.push({ id: n.id, text: 'No picture comes in.' });
  }
  return out;
}
/** The graph with one node's picture as its result, to look at a step in between. */
export function upTo(g: EffectGraph, id: string): EffectGraph { const out = g.nodes.find((n) => n.type === 'output'); return out ? { nodes: g.nodes, edges: [...g.edges.filter((e) => e.to !== out.id), { from: id, to: out.id, port: 'in' }] } : g; }
