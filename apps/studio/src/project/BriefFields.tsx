import type { Brief } from '@cut/core';
import { LOOKS } from '@cut/director/looks.ts';
import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { languageName } from '../lib/format.ts';
import { LooksEntry, savedLooks } from '../looks/index.tsx';
import { useProject } from '../state/project.ts';
import { Segmented } from '../ui/index.tsx';
import { CLEANUPS, GOALS, LENGTHS, VOICES } from './model.ts';

/** Changing a field makes it the user's own, so it stops being shown as an assumption. */
export function setBrief(label: string, change: Partial<Brief>): void {
  useProject.getState().edit(label, (d) => {
    Object.assign(d.brief, change);
    d.brief.assumed = d.brief.assumed.filter((k) => !(k in change));
  });
}
export const lookLabel = (id: string): string => LOOKS[id]?.label ?? savedLooks(useProject.getState().payload?.project).find((l) => l.id === id)?.label ?? id;

/** Saves on Enter or when the field is left, not on every key, so undo steps stay meaningful. */
export function TextField({ id, value, placeholder, label, onSave, multiline, autoFocus }: { id: string; value: string; placeholder: string; label: string; onSave(v: string): void; multiline?: boolean; autoFocus?: boolean }) {
  const [draft, setDraft] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setDraft(value); } // changed elsewhere: undo, or CUT inferring it
  const save = () => { if (draft.trim() !== value) onSave(draft.trim()); };
  const shared = { id, value: draft, placeholder, 'aria-label': label, autoFocus, onBlur: save, onChange: (e: { target: { value: string } }) => setDraft(e.target.value) };
  return multiline ? <textarea className="textarea" rows={2} {...shared} /> : <input className="input" {...shared} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />;
}

export function Select<T extends string>({ id, value, options, onChange }: { id: string; value: T; options: [T, string][]; onChange(v: T): void }) {
  return <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}

const LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'da', 'fi', 'cs', 'el', 'hu', 'ro', 'uk', 'ja', 'ko', 'zh', 'hi', 'ar', 'tr', 'id'];
type Props<K extends keyof Brief> = { id: string; value: Brief[K]; autoFocus?: boolean };

export const Audience = (p: Props<'audience'>) => <TextField {...p} label="Audience" placeholder="People who plan the group trip" onSave={(v) => setBrief('Change audience', { audience: v })} />;
export const Topic = (p: Props<'topic'>) => <TextField {...p} label="Topic" placeholder="Group travel planning" onSave={(v) => setBrief('Change topic', { topic: v })} />;
export const Market = (p: Props<'market'>) => <TextField {...p} value={p.value === 'broad' ? '' : p.value} label="Country or market" placeholder="Broad, or a country" onSave={(v) => setBrief('Change market', { market: v || 'broad' })} />;
export const Language = ({ id, value }: Props<'language'>) => <Select id={id} value={value} options={[...new Set([value, ...LANGUAGES])].map((l) => [l, languageName(l)])} onChange={(v) => setBrief('Change language', { language: v })} />;
export const Goal = ({ id, value }: Props<'goal'>) => <Select id={id} value={value} options={Object.entries(GOALS) as [Brief['goal'], string][]} onChange={(v) => setBrief('Change goal', { goal: v })} />;
export const Voice = ({ id, value }: Props<'voice'>) => <Select id={id} value={value} options={Object.entries(VOICES) as [Brief['voice'], string][]} onChange={(v) => setBrief('Change voice', { voice: v })} />;
export const Cleanup = ({ id, value }: Props<'cleanup'>) => <Select id={id} value={value} options={Object.entries(CLEANUPS) as [Brief['cleanup'], string][]} onChange={(v) => setBrief('Change clean-up', { cleanup: v })} />;

export function Length({ value }: Pick<Props<'targetSec'>, 'value'>) {
  const preset = LENGTHS.find((l) => l.value[0] === value[0] && l.value[1] === value[1]);
  const [custom, setCustom] = useState(!preset);
  const step = (i: 0 | 1, by: number) => {
    const next: [number, number] = [...value];
    next[i] = Math.max(3, Math.min(600, next[i] + by));
    if (next[0] > next[1]) next[i === 0 ? 1 : 0] = next[i];
    setBrief('Change length', { targetSec: next });
  };
  return (
    <div className="length">
      <Segmented label="Length" value={custom ? 'custom' : preset!.label} options={[...LENGTHS.map((l) => ({ value: l.label, label: l.label })), { value: 'custom', label: 'Custom' }]}
        onChange={(v) => { const l = LENGTHS.find((x) => x.label === v); setCustom(!l); if (l) setBrief('Change length', { targetSec: l.value }); }} />
      {custom && (
        <div className="length-custom">
          {(['From', 'to'] as const).map((word, i) => (
            <span key={word}>{word}<span className="stepper">
              <button type="button" aria-label={`${word === 'From' ? 'Shortest' : 'Longest'}, less`} onClick={() => step(i as 0 | 1, -1)}><Minus size={12} /></button>
              <input className="mono" inputMode="numeric" aria-label={`${word === 'From' ? 'Shortest' : 'Longest'} in seconds`} key={value[i]} defaultValue={value[i]} onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (n && n !== value[i]) step(i as 0 | 1, n - value[i]); }} />
              <button type="button" aria-label={`${word === 'From' ? 'Shortest' : 'Longest'}, more`} onClick={() => step(i as 0 | 1, 1)}><Plus size={12} /></button>
            </span></span>
          ))}seconds
        </div>
      )}
    </div>
  );
}

export function Look({ value }: Pick<Props<'look'>, 'value'>) {
  const learned = savedLooks(useProject((s) => s.payload?.project));
  const all = [{ id: 'auto', label: 'CUT decides', blurb: 'Each cut gets the look that suits its story and platform.' }, ...learned, ...Object.values(LOOKS)];
  return (
    <>
      <div className="looks" role="radiogroup" aria-label="Look">
        {all.map((l) => <button key={l.id} type="button" role="radio" aria-checked={value === l.id} onClick={() => setBrief('Change look', { look: l.id })}><strong>{l.label}</strong><span>{l.blurb}</span></button>)}
      </div>
      <div className="looks-foot"><LooksEntry /></div>
    </>
  );
}
