/** One animatable property: its fields, its keyframe control and its expression. */
import { checkExpression, clipEnd, EXPRESSION_FUNCTIONS, EXPRESSION_VARIABLES, type Clip, type Project, type Sequence, type Track } from '@cut/core';
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { createContext, use, useState } from 'react';
import { cx } from '../../ui/index.tsx';
import { onClips } from '../commands.ts';
import { player } from '../engine/player.ts';
import { addKey, exprOf, getPath, keyAt, keysOf, neighbours, removeKey, setPath, setValue, valueAt, type Value } from '../logic/keys.ts';
import { lockReason, type ChangeOf } from '../logic/timeline.ts';
import { commit, finishPreview, preview, useEd, useEditor } from '../state.ts';
import { contextFor } from '../viewer/stage.ts';
import { NumberField, Row, type Live } from './fields.tsx';

export interface Target { p: Project; seq: Sequence; track: Track; clip: Clip; /** Every selected clip of the same kind; changes reach all of them. */ ids: string[]; /** Playhead relative to the clip, kept inside it. */ f: number; inside: boolean }
export const TargetContext = createContext<Target | null>(null);
export function useTarget(): Target { const t = use(TargetContext); if (!t) throw new Error('A property needs a selected clip.'); return t; }

export function targetFor(p: Project, seq: Sequence, track: Track, clip: Clip, ids: string[], frame: number): Target {
  return { p, seq, track, clip, ids, f: Math.max(0, Math.min(clip.duration - 1, frame - clip.start)), inside: frame >= clip.start && frame < clipEnd(clip) };
}

/** Saves and previews changes to the selected clips. */
export function useWrite(what: ChangeOf) {
  const { ids, seq, track, clip } = useTarget();
  return {
    blocked: lockReason(seq, track, clip, what),
    /** A field that is not animated. */
    live<T>(label: string, put: (c: Clip, v: T) => void): Live<T> {
      return { show: (v) => { preview(onClips(ids, what, (c) => put(c, v))); }, save: () => { finishPreview(label); }, set: (v) => { commit(label, onClips(ids, what, (c) => put(c, v))); } };
    },
    set(label: string, put: (c: Clip) => void): boolean { return commit(label, onClips(ids, what, put)); },
  };
}

export interface Part { label: string; bare?: string; min?: number; max?: number; step?: number; unit?: string; /** Shown value = stored value × factor. */ factor?: number; /** Resting value. The field then shows how far from it the value is. */ from?: number }
export function Prop({ label, path, parts, fallback, what = 'framing' }: { label: string; path: string; parts: Part[]; fallback: Value; what?: ChangeOf }) {
  const t = useTarget(), { clip, f, ids } = t, { blocked } = useWrite(what), { key, set } = useEd('key', 'set'), [editing, setEditing] = useState(false);
  const raw = getPath(clip, path), ctx = contextFor(t.p, t.seq, clip), now = valueAt(raw, f, ctx, fallback), list = Array.isArray(now) ? now : [now];
  const keys = keysOf(raw), expr = exprOf(raw), here = keyAt(raw, f), near = neighbours(raw, f), name = label.toLowerCase();
  const change = (v: Value) => onClips(ids, what, (c) => setPath(c, path, setValue(getPath(c, path) ?? fallback, f, v)));
  const partOf = (i: number): Live<number> => {
    const k = parts[i].factor ?? 1, value = (v: number): Value => (Array.isArray(now) ? now.map((x, j) => (j === i ? v / k : x)) : v / k);
    return { show: (v) => { preview(change(value(v))); }, save: () => { finishPreview(`Change ${name}`); }, set: (v) => { commit(`Change ${name}`, change(value(v))); } };
  };
  const toggle = () => {
    if (here) { commit('Delete keyframe', onClips(ids, what, (c) => setPath(c, path, removeKey(getPath(c, path), f)))); set({ key: null }); }
    else if (commit(keys ? 'Add keyframe' : `Animate ${name}`, onClips(ids, what, (c) => setPath(c, path, addKey(getPath(c, path) ?? fallback, f, contextFor(t.p, t.seq, c), fallback))))) set({ key: { clipId: clip.id, path, f: Math.round(f) } });
  };
  const go = (to: number | null) => { if (to === null) return; player().pause(); player().seek(clip.start + to); set({ key: { clipId: clip.id, path, f: to } }); };
  const picked = key?.clipId === clip.id && key.path === path;
  return (
    <div className={cx('animatable', keys && 'keyed', picked && 'picked')} data-prop={path}>
      <Row label={label}>
        <span className="parts">{expr === null ? parts.map((p, i) => <NumberField key={p.label} label={parts.length > 1 ? `${label} ${p.label}` : label} bare={p.bare} value={(list[i] ?? 0) * (p.factor ?? 1)} min={p.min} max={p.max} step={p.step} unit={p.unit} from={p.from} on={partOf(i)} disabled={blocked} field={i ? undefined : path} />)
          : <button type="button" className="expr-chip mono clamp-1" title="Edit the expression" onClick={() => setEditing((v) => !v)}>{expr}</button>}</span>
        <span className="key-controls">
          {keys && <button type="button" className="key-step" disabled={near.prev === null} aria-label={`Previous ${name} keyframe`} title="Previous keyframe" onClick={() => go(near.prev)}><ChevronLeft size={12} /></button>}
          {expr === null && <button type="button" className={cx('key-toggle', here && 'on')} disabled={!!blocked || !t.inside} aria-pressed={!!here} aria-label={here ? `Remove ${name} keyframe` : `Add ${name} keyframe`} title={blocked ?? (!t.inside ? 'Move the playhead over this clip to add a keyframe' : here ? 'Remove this keyframe' : keys ? 'Add a keyframe here' : 'Animate: add a first keyframe here')} onClick={toggle}><Diamond size={11} fill={here ? 'currentColor' : 'none'} /></button>}
          {keys && <button type="button" className="key-step" disabled={near.next === null} aria-label={`Next ${name} keyframe`} title="Next keyframe" onClick={() => go(near.next)}><ChevronRight size={12} /></button>}
          <button type="button" className={cx('fx', expr !== null && 'on')} aria-pressed={expr !== null} disabled={!!blocked} aria-label={`Expression for ${name}`} title="Drive this with an expression" onClick={() => setEditing((v) => !v)}>ƒ</button>
        </span>
      </Row>
      {editing && <Expression key={`${clip.id}${path}`} path={path} what={what} label={label} current={expr} resting={expr !== null ? ((raw as { base?: Value }).base ?? fallback) : now} vector={Array.isArray(now) ? now.length : 0} onDone={() => setEditing(false)} />}
    </div>
  );
}

function Expression({ path, what, label, current, resting, vector, onDone }: { path: string; what: ChangeOf; label: string; current: string | null; resting: Value; vector: number; onDone(): void }) {
  const { ids } = useTarget(), [text, setText] = useState(current ?? (vector ? `[${(resting as number[]).map((v) => Number(v.toFixed(2))).join(', ')}]` : 'value')), problem = checkExpression(text) ?? wrongShape(text, vector);
  // The preview already runs the expression, so the resting value has to be the one from before it was opened.
  const [base] = useState(resting), recipe = (src: string) => onClips(ids, what, (c) => setPath(c, path, { expr: src, base }));
  const type = (v: string) => { setText(v); if (!checkExpression(v) && !wrongShape(v, vector)) preview(recipe(v)); };
  return (
    <form className="expression" onSubmit={(e) => { e.preventDefault(); if (!problem && commit(`Set ${label.toLowerCase()} expression`, recipe(text))) { useEditor.setState({ draft: null }); onDone(); } }}>
      <textarea className="textarea mono" rows={2} autoFocus aria-label={`${label} expression`} aria-invalid={!!problem} spellCheck={false} value={text} onChange={(e) => type(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } if (e.key === 'Escape') { useEditor.setState({ draft: null }); onDone(); } }} />
      <p className={problem ? 'bad' : 'quiet'} role="status">{problem ?? 'Works. Shown in the preview now.'}</p>
      <details><summary>What can I use?</summary><p className="mono">{EXPRESSION_VARIABLES.join(' ')}</p><p>f frame, t seconds, d length in frames, p progress from 0 to 1, value the resting value.</p><p className="mono">{EXPRESSION_FUNCTIONS.join(' ')}</p><p className="mono">value + sin(t*3)*20{'\n'}value + wiggle(2, 12)</p></details>
      <div className="row"><button type="submit" className="btn light sm" disabled={!!problem}>Use expression</button>
        {current !== null && <button type="button" className="btn plain sm" onClick={() => { if (commit(`Remove ${label.toLowerCase()} expression`, onClips(ids, what, (c) => setPath(c, path, base)))) onDone(); }}>Remove, keep this value</button>}
        <button type="button" className="btn plain sm" onClick={() => { useEditor.setState({ draft: null }); onDone(); }}>Cancel</button></div>
    </form>
  );
}
/** `[a, b]` is needed for a position, a single number for a scale. */
function wrongShape(text: string, vector: number): string | null {
  const commas = /^\s*\[/.test(text);
  if (vector && !commas && !/\bvalue\b/.test(text)) return `This needs ${vector} numbers, written as [${Array.from({ length: vector }, (_, i) => 'xyzw'[i]).join(', ')}].`;
  if (!vector && commas) return 'This needs one number, not a list.';
  return null;
}
