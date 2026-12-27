/** The effects of one clip as connected nodes. */
import { clipEnd, EffectType, type EffectGraph, type Project, type VisualClip } from '@cut/core';
import { CircleAlert, Eye, ListTree, Plus, Rows3, Trash2, Workflow } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { toast } from '../../state/ui.ts';
import { Button, cx, IconButton, Menu } from '../../ui/index.tsx';
import { changeGraph, onClip, removePicked } from '../commands.ts';
import { player } from '../engine/player.ts';
import { ParamRows } from '../inspector/Effects.tsx';
import { TargetContext, targetFor } from '../inspector/Prop.tsx';
import { addNode, COMBINERS, connect, disconnect, hasOutput, HEAD_H, lostInGraph, NODE_W, nodeHeight, PORT_H, PORT_NAMES, portsOf, problemsOf, refusal, tidyGraph, toGraph, toList, upTo, type Node } from '../logic/graph.ts';
import { effectName, paramsOf } from '../logic/properties.ts';
import { lockReason } from '../logic/timeline.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, commit, finishPreview, leadOf, preview, useEd, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { useSize } from '../useSize.ts';
import { isVisual } from '../viewer/stage.ts';
import { Choose, DockFrame } from './Curves.tsx';

export function Nodes() {
  const p = useEdited(), seq = useSequence(), ids = useEditor((s) => s.selection), g = seq && leadOf(seq, ids);
  useEffect(() => { useEditor.setState({ node: null }); }, [g?.clip.id]);
  if (!p || !seq) return null;
  if (!g || !isVisual(g.clip)) return <DockFrame><Choose seq={seq} p={p} what="effects" fits={isVisual} moves={(c) => isVisual(c) && (!!c.graph || c.effects.length > 0)} /></DockFrame>;
  const clip = g.clip, blocked = lockReason(seq, g.track, clip, 'style');
  return clip.graph ? <Board key={clip.id} p={p} clip={clip} graph={clip.graph} blocked={blocked} /> : <Start clip={clip} blocked={blocked} />;
}

/** Turning a list into nodes is a choice, because the list is easier while it is enough. */
function Start({ clip, blocked }: { clip: VisualClip; blocked: string | null }) {
  const on = clip.effects.filter((e) => e.enabled), lost = lostInGraph(clip.effects);
  const start = () => commit('Turn effects into nodes', onClip(clip.id, 'style', (c) => { if (!isVisual(c)) return; const { graph, rest } = toGraph(c.effects); c.graph = graph; c.effects = rest; }));
  return (
    <DockFrame>
      <div className="dock-empty"><p>{on.length ? `This clip has a plain list of effects: ${on.map((e) => effectName(e.type).toLowerCase()).join(', ')}. As nodes they can be split up, masked and laid over each other.` : 'This clip has no effects. As nodes they can be split up, masked and laid over each other.'}{lost ? ` ${lost}` : ''}</p>
        <div><Button size="sm" tone="light" disabled={!!blocked} title={blocked ?? undefined} onClick={start}><Workflow size={13} />{on.length ? 'Turn into nodes' : 'Start with nodes'}</Button></div></div>
    </DockFrame>
  );
}

interface Wire { from: string | null; to: { id: string; port: string } | null; x: number; y: number; note: string | null }
function Board({ p, clip, graph: g, blocked }: { p: Project; clip: VisualClip; graph: EffectGraph; blocked: string | null }) {
  const box = useRef<HTMLDivElement>(null), size = useSize(box), { node: picked, set } = useEd('node', 'set'), [view, setView] = useState<{ x: number; y: number; k: number } | null>(null), [wire, setWire] = useState<Wire | null>(null), [through, setThrough] = useState<string | null>(null);
  const problems = useMemo(() => problemsOf(g), [g]), list = useMemo(() => toList(g), [g]), one = g.nodes.find((n) => n.id === picked) ?? null, at = view ?? fitNodes(g, size);
  const save = (label: string, fn: (g: EffectGraph) => void) => commit(label, changeGraph(clip.id, fn)), pick = (node: string | null) => set({ node });

  useEffect(() => { // The picture shows one step while its eye is on, without touching the project.
    const id = through && g.nodes.some((n) => n.id === through) ? through : null;
    return player().lookThrough(id === null ? null : (q) => ({ ...q, sequences: Object.fromEntries(Object.entries(q.sequences).map(([k, s]) => [k, s.tracks.some((t) => t.clips.some((c) => c.id === clip.id)) ? { ...s, tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === clip.id && isVisual(c) && c.graph ? { ...c, graph: upTo(c.graph, id) } : c)) })) } : s])) }));
  }, [through, clip.id, g.nodes]);

  const local = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - at.x) / at.k, y: (e.clientY - r.top - at.y) / at.k }; };
  const portAt = (n: Node, port: string | null) => (port === null ? { x: n.x + NODE_W, y: n.y + HEAD_H + PORT_H / 2 } : { x: n.x, y: n.y + HEAD_H + PORT_H * (portsOf(n.type).indexOf(port) + 0.5) });
  /** The input nearest to a point: a port itself, or the first open one of the node under it. */
  const target = (x: number, y: number, from: string): { id: string; port: string } | null => {
    let best: { id: string; port: string } | null = null, d = 20;
    for (const n of g.nodes) for (const port of portsOf(n.type)) { const q = portAt(n, port), off = Math.hypot(q.x - x, q.y - y); if (off < d) { d = off; best = { id: n.id, port }; } }
    if (best) return best;
    const over = g.nodes.find((n) => n.id !== from && x >= n.x && x <= n.x + NODE_W && y >= n.y && y <= n.y + nodeHeight(n)), ports = over ? portsOf(over.type) : [];
    return over && ports.length ? { id: over.id, port: ports.find((q) => !g.edges.some((e) => e.to === over.id && e.port === q)) ?? ports[0] } : null;
  };
  const pull = (e: PointerEvent<Element>, from: string, loose: { id: string; port: string } | null) => {
    if (blocked) { e.stopPropagation(); return; }
    let to: { id: string; port: string } | null = null, no: string | null = null;
    follow(e, {
      cursor: 'crosshair',
      move(_dx, _dy, m) { const q = local(m); to = target(q.x, q.y, from); const without = loose ? { ...g, edges: g.edges.filter((x) => !(x.to === loose.id && x.port === loose.port)) } : g; no = to && refusal(without, from, to.id, to.port); setWire({ from, to: loose, x: q.x, y: q.y, note: no }); },
      end(moved, keep) {
        setWire(null);
        if (!moved || !keep) return;
        if (to && no) { toast(no, 'warn'); return; }
        if (to) { const t = to; if (loose && t.id === loose.id && t.port === loose.port) return; save(loose ? 'Move connection' : 'Connect nodes', (q) => { if (loose) disconnect(q, loose.id, loose.port); connect(q, from, t.id, t.port); }); }
        else if (loose) save('Disconnect nodes', (q) => disconnect(q, loose.id, loose.port));
      },
    });
  };
  const drag = (e: PointerEvent<Element>, n: Node) => {
    pick(n.id);
    if (blocked) { e.stopPropagation(); return; }
    follow(e, { cursor: 'grabbing', move(dx, dy) { preview(changeGraph(clip.id, (q) => { const m = q.nodes.find((x) => x.id === n.id); if (m) { m.x = Math.round(n.x + dx / at.k); m.y = Math.round(n.y + dy / at.k); } })); }, end(moved, keep) { if (moved && keep) finishPreview('Move node'); else cancelPreview(); } });
  };
  const pan = (e: PointerEvent<HTMLDivElement>) => { const from = at; follow(e, { cursor: 'grabbing', move: (dx, dy) => setView({ ...from, x: from.x + dx, y: from.y + dy }), end(moved) { if (!moved) pick(null); } }); };
  const now = useRef(at);
  now.current = at;
  useEffect(() => {
    const el = box.current!, wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = now.current, r = el.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      if (!e.ctrlKey && !e.metaKey) { setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }); return; }
      const k = Math.max(0.3, Math.min(1.6, v.k * Math.exp(-e.deltaY * 0.004)));
      setView({ k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const add = (type: Node['type']) => { let id = ''; if (save(`Add ${effectName(type).toLowerCase()} node`, (q) => { id = addNode(q, type, one && hasOutput(one.type) ? one.id : null); })) pick(id); };
  const back = () => {
    if ('why' in list) { toast(list.why, 'warn'); return; }
    commit('Turn nodes into a list', onClip(clip.id, 'style', (c) => { if (!isVisual(c) || !c.graph) return; const r = toList(c.graph); if ('why' in r) return; c.effects = [...r.effects, ...c.effects]; delete c.graph; }));
  };
  const bend = (a: { x: number; y: number }, b: { x: number; y: number }) => { const d = Math.max(28, Math.abs(b.x - a.x) * 0.5); return `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`; };
  const edgeId = (e: EffectGraph['edges'][number]) => `edge:${e.to}:${e.port}`;
  return (
    <DockFrame bar={<span className="dock-tools">
      <Menu size="sm" align="start" label="Add a node" trigger={<><Plus size={13} />Add node</>} items={[...COMBINERS.map((t) => ({ label: effectName(t), disabled: !!blocked, run: () => add(t) })), ...EffectType.options.map((t, i) => ({ label: effectName(t), rule: i === 0, disabled: !!blocked, run: () => add(t) }))]} />
      <IconButton size="sm" label={picked?.startsWith('edge:') ? 'Remove connection (Del)' : 'Delete node (Del)'} disabled={!!blocked || !picked || one?.type === 'input' || one?.type === 'output'} onClick={() => removePicked()}><Trash2 size={14} /></IconButton>
      <i className="rule" />
      <Button size="sm" tone="plain" disabled={!!blocked} onClick={() => { save('Tidy nodes', tidyGraph); setView(null); }}><ListTree size={13} />Tidy</Button>
      <Button size="sm" tone="plain" onClick={() => setView(null)}>Fit</Button>
      <span className="spacer" />
      <Button size="sm" tone="plain" disabled={!!blocked} title={'why' in list ? list.why : 'The same look as a plain list, which is easier to handle'} onClick={back}><Rows3 size={13} />Back to a list</Button>
    </span>}>
      <div className="tl-body">
        <div className="board" ref={box} data-testid="nodes" onPointerDown={pan} style={{ '--k': at.k, backgroundPosition: `${at.x}px ${at.y}px`, backgroundSize: `${24 * at.k}px ${24 * at.k}px` } as React.CSSProperties}>
          <div className="board-in" style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${at.k})` }}>
            <svg className="wires" aria-hidden>
              {g.edges.map((e) => { const a = g.nodes.find((n) => n.id === e.from), b = g.nodes.find((n) => n.id === e.to); if (!a || !b || (wire?.to?.id === e.to && wire.to.port === e.port)) return null; const d = bend(portAt(a, null), portAt(b, e.port)); return <g key={edgeId(e)} data-edge={`${e.from}>${e.to}:${e.port}`} className={cx(picked === edgeId(e) && 'on')} onPointerDown={(q) => { q.stopPropagation(); pick(edgeId(e)); }}><path className="near" d={d} /><path d={d} /></g>; })}
              {wire?.from && <path className={cx('live', wire.note && 'no')} d={bend(portAt(g.nodes.find((n) => n.id === wire.from)!, null), wire)} />}
            </svg>
            {g.nodes.map((n) => { const ports = portsOf(n.type), bad = problems.filter((x) => x.id === n.id); return (
              <div key={n.id} role="button" tabIndex={0} aria-pressed={picked === n.id} aria-label={`${effectName(n.type)}${bad.length ? `. ${bad[0].text}` : ''}`} data-node={n.id} data-type={n.type} className={cx('node', picked === n.id && 'on', bad.length > 0 && 'idle', (n.type === 'input' || n.type === 'output') && 'end')} style={{ transform: `translate(${n.x}px, ${n.y}px)`, width: NODE_W, height: nodeHeight(n) }} onPointerDown={(e) => drag(e, n)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick(n.id); } }}>
                <div className="node-head"><strong className="clamp-1">{effectName(n.type)}</strong>
                  {bad.length > 0 && <CircleAlert size={12} aria-hidden />}
                  {n.type !== 'output' && <button type="button" className="mini" aria-pressed={through === n.id} aria-label={`Show the picture after ${effectName(n.type)}`} title={through === n.id ? 'Show the result again' : 'Show the picture at this point'} onPointerDown={(e) => e.stopPropagation()} onClick={() => setThrough(through === n.id ? null : n.id)}><Eye size={12} /></button>}</div>
                {ports.map((port) => { const e = g.edges.find((x) => x.to === n.id && x.port === port); return <div key={port} className="node-port"><i className={cx('port', e && 'used')} data-port={`${n.id}:${port}`} title={e ? 'Drag away to disconnect' : 'Drag a connection here'} onPointerDown={(q) => { if (e) pull(q, e.from, { id: n.id, port }); else q.stopPropagation(); }} />{ports.length > 1 ? PORT_NAMES[port] ?? port : ''}</div>; })}
                {hasOutput(n.type) && <i className="port out" data-port={`${n.id}:out`} title="Drag to another node" onPointerDown={(e) => pull(e, n.id, null)} />}
              </div>); })}
            {wire?.note && <span className="wire-note" style={{ transform: `translate(${wire.x + 14}px, ${wire.y - 26}px)` }}>{wire.note}</span>}
          </div>
          {through && <span className="board-note">The picture shows “{effectName(g.nodes.find((n) => n.id === through)?.type ?? '')}”, not the result. <button type="button" className="link" onClick={() => setThrough(null)}>Show the result</button></span>}
        </div>
        <NodeParams p={p} clip={clip} node={one} index={one ? g.nodes.indexOf(one) : -1} notes={problems.filter((x) => (one ? x.id === one.id : true)).map((x) => ({ text: x.text, id: x.id, name: effectName(g.nodes.find((n) => n.id === x.id)?.type ?? '') }))} onPick={pick} />
      </div>
    </DockFrame>
  );
}
function fitNodes(g: EffectGraph, size: { w: number; h: number }): { x: number; y: number; k: number } {
  const x0 = Math.min(...g.nodes.map((n) => n.x)), y0 = Math.min(...g.nodes.map((n) => n.y)), w = Math.max(...g.nodes.map((n) => n.x)) + NODE_W - x0, h = Math.max(...g.nodes.map((n) => n.y + nodeHeight(n))) - y0, k = Math.max(0.3, Math.min(1, (size.w - 48) / w, (size.h - 48) / h));
  return { k, x: (size.w - w * k) / 2 - x0 * k, y: (size.h - h * k) / 2 - y0 * k };
}

function NodeParams({ p, clip, node, index, notes, onPick }: { p: Project; clip: VisualClip; node: Node | null; index: number; notes: { text: string; id: string | null; name: string }[]; onPick(id: string | null): void }) {
  const seq = useSequence(), frame = useHead((s) => s.settled), track = seq?.tracks.find((t) => t.clips.some((c) => c.id === clip.id));
  if (!seq || !track) return null;
  return (
    <aside className="node-side" aria-label="Node settings">
      {node ? <>
        <h3>{effectName(node.type)}</h3>
        {notes.map((n) => <p key={n.text} className="prop-hint warn">{n.text}</p>)}
        {node.type === 'input' && <p className="prop-hint">The clip as it is, before any effect.</p>}
        {node.type === 'output' && <p className="prop-hint">What ends up in the cut.</p>}
        {paramsOf(node.type).length > 0 && <TargetContext value={targetFor(p, seq, track, clip, [clip.id], Math.max(clip.start, Math.min(clipEnd(clip) - 1, frame)))}><ParamRows type={node.type} at={`graph.nodes.${index}`} values={node.params} /></TargetContext>}
      </> : <>
        <h3>Nodes</h3>
        <p className="prop-hint">Pictures flow from left to right. Drag from the dot on the right of a node to an input. Drag an input away to disconnect it.</p>
        {notes.map((n) => <button key={`${n.id}${n.text}`} type="button" className="node-note" onClick={() => onPick(n.id)}><CircleAlert size={12} aria-hidden /><span><strong>{n.name}</strong> {n.text}</span></button>)}
      </>}
    </aside>
  );
}
