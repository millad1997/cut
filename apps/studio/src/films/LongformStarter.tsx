import type { Project } from '@cut/core';
import { useState } from 'react';
import { api } from '../api.ts';
import { QualityPicker, savedQuality } from '../project/quality.tsx';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Field, Segmented } from '../ui/index.tsx';
import { sizeOf, type Shape } from './model.ts';
import './films.css';

const LENGTHS = [{ value: '180', label: 'About 3 min' }, { value: '480', label: 'About 8 min' }, { value: '900', label: 'About 15 min' }, { value: '', label: 'As long as it needs' }];
/** Shown only while the server says it can make these. */
export function LongformStarter({ project, onStarted }: { project: Project; onStarted(): void }) {
  const [length, setLength] = useState(''), [shape, setShape] = useState<Shape>('16:9'), [quality, setQuality] = useState(savedQuality), [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try { useJobs.getState().put(await api.makeLongform(project.id, { size: sizeOf(shape, 'hd'), quality, ...(length && { targetSec: Number(length) }) })); onStarted(); } catch (e) { toastError(e, 'The longer piece was not started.'); setBusy(false); }
  };
  return (
    <section className="starter" aria-label="Make a longer piece">
      <div className="starter-row">
        <Field label="Length">{() => <Segmented label="Length" value={length} options={LENGTHS} onChange={setLength} />}</Field>
        <Field label="Shape">{() => <Segmented label="Shape" value={shape} options={[{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }]} onChange={setShape} />}</Field>
        <Field label="Quality">{() => <QualityPicker value={quality} onChange={setQuality} />}</Field>
      </div>
      <div className="starter-foot"><Button tone="film" busy={busy} onClick={() => void start()}>Make the longer piece</Button><p>One story in order, from all the recordings in this project.</p></div>
    </section>
  );
}
