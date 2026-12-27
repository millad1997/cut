import { type Lock, type Sequence } from '@cut/core';
import { useState } from 'react';
import { Button, Checkbox } from '../../ui/index.tsx';
import { addLock, editMarker, lockTarget } from '../commands.ts';

const KINDS: { id: Lock['what'][number]; label: string }[] = [{ id: 'trims', label: 'Cuts and timing' }, { id: 'captions', label: 'Subtitle wording and timing' }, { id: 'music', label: 'Music' }, { id: 'framing', label: 'Framing and movement' }];

export function LockForm({ onDone }: { onDone(): void }) {
  const [target] = useState(lockTarget), [what, setWhat] = useState<Lock['what']>(['all']), [reason, setReason] = useState('');
  if (!target) return <p className="ed-form">Select clips or mark a range first.</p>;
  const all = what.includes('all');
  const toggle = (id: Lock['what'][number], on: boolean) => setWhat((w) => { const next = w.filter((x) => x !== 'all' && x !== id); return on ? [...next, id] : next; });
  return (
    <form className="ed-form" onSubmit={(e) => { e.preventDefault(); if (addLock(target, what, reason.trim())) onDone(); }}>
      <p>Protects {target.label}. Nothing here changes until you remove the lock, including when CUT remakes the edit.</p>
      <Checkbox label="Everything" checked={all} onChange={(v) => setWhat(v ? ['all'] : KINDS.map((k) => k.id))} />
      {!all && KINDS.map((k) => <Checkbox key={k.id} label={k.label} checked={what.includes(k.id)} onChange={(v) => toggle(k.id, v)} />)}
      <input className="input" placeholder="Reason, such as approved by Sam" aria-label="Reason" value={reason} maxLength={80} onChange={(e) => setReason(e.target.value)} />
      <Button type="submit" tone="light" disabled={!what.length}>Add lock</Button>
    </form>
  );
}
export function MarkerForm({ seq, id, onDone }: { seq: Sequence; id: string; onDone(): void }) {
  const m = seq.markers.find((x) => x.id === id), [label, setLabel] = useState(m?.label ?? '');
  if (!m) return null;
  return (
    <form className="ed-form" onSubmit={(e) => { e.preventDefault(); if (label.trim() !== m.label) editMarker(id, label.trim()); onDone(); }}>
      <input className="input" autoFocus placeholder="Marker name" aria-label="Marker name" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
      <div className="row"><Button type="submit" tone="light">Save</Button><Button tone="danger" onClick={() => { editMarker(id, null); onDone(); }}>Delete</Button></div>
    </form>
  );
}
