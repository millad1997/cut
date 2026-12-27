import { activateOpening, type Sequence } from '@cut/core';
import { Columns2 } from 'lucide-react';
import { Button, Segmented } from '../../ui/index.tsx';
import { commit, useEd } from '../state.ts';

/** Which opening leads into this cut, one press away from hearing nothing and seeing all of them at once. */
export function OpeningPick({ seq }: { seq: Sequence }) {
  const { compare, set } = useEd('compare', 'set'), o = seq.openings;
  if (!o || o.variants.length < 2) return null;
  const on = compare?.kind === 'openings';
  return (
    <span className="opening-pick">
      <i className="rule" />
      <span className="quiet">Opening</span>
      <Segmented size="sm" label="Opening" value={o.active} onChange={(id) => commit('Switch opening', (d) => activateOpening(d, seq.id, id))} options={o.variants.map((v, i) => ({ value: v.id, label: 'ABCDEF'[i] ?? String(i + 1), title: `${v.label}. ${v.hypothesis}` }))} />
      <Button size="sm" tone="plain" aria-pressed={on} title="Play all openings side by side" onClick={() => set({ compare: on ? null : { kind: 'openings', hear: null } })}><Columns2 size={13} />Compare</Button>
    </span>
  );
}
