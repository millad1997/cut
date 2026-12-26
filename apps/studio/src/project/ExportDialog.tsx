import { DEFAULT_RENDER, framesToSec, type Project, type RenderSettings } from '@cut/core';
import { useState } from 'react';
import { api } from '../api.ts';
import { clock } from '../lib/format.ts';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, Dialog, Field, Segmented } from '../ui/index.tsx';
import { QualityPicker, savedQuality } from './quality.tsx';
import { cutSeconds, type Result } from './model.ts';

export const defaultSettings = (): RenderSettings => ({ ...DEFAULT_RENDER, quality: savedQuality() });
type Container = RenderSettings['container'];
const FORMATS: { value: Container; label: string; note: string }[] = [
  { value: 'mp4', label: 'MP4', note: 'H.264 with AAC sound. Every app accepts it.' },
  { value: 'webm', label: 'WebM', note: 'For websites. Smaller, and can be see-through.' },
  { value: 'mov', label: 'MOV', note: 'ProRes for other editors. Very large, and can be see-through.' },
  { value: 'gif', label: 'GIF', note: 'No sound and 256 colours. Best under six seconds.' },
  { value: 'png', label: 'PNG frames', note: 'One picture per frame in a folder, without sound.' },
];
const even = (n: number) => Math.round(n / 2) * 2;

export function ExportDialog({ project, r, onClose }: { project: Project; r: Pick<Result, 'cut' | 'sequence'>; onClose(): void }) {
  const { cut, sequence } = r;
  const [s, setS] = useState<RenderSettings>(defaultSettings);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<RenderSettings>) => setS((x) => ({ ...x, ...change }));
  const native = sequence.fps.num / sequence.fps.den;
  const canAlpha = s.container === 'webm' || s.container === 'mov' || s.container === 'png';
  const silent = s.container === 'gif' || s.container === 'png';
  const size = (k: number) => `${even(sequence.width * k)}×${even(sequence.height * k)}`;
  const start = async () => {
    setBusy(true);
    try { useJobs.getState().put(await api.render(project.id, { sequenceId: sequence.id, cutId: cut.id, settings: { ...s, alpha: canAlpha && s.alpha, fps: s.fps === native ? undefined : s.fps } })); onClose(); }
    catch (e) { toastError(e, 'The export was not started.'); setBusy(false); }
  };
  return (
    <Dialog title={`Export “${cut.name}”`} width={560} onClose={onClose} foot={<><span className="export-sum mono">{size(s.scale)}, {Number((s.fps ?? native).toFixed(2))} fps, {clock(cutSeconds(sequence))}</span><Button onClick={onClose}>Cancel</Button><Button tone="light" busy={busy} onClick={() => void start()}>Export</Button></>}>
      <div className="export">
        <Field label="Format" hint={FORMATS.find((f) => f.value === s.container)!.note}>{() => <Segmented label="Format" value={s.container} options={FORMATS} onChange={(container) => set({ container })} />}</Field>
        <Field label="Quality">{() => <QualityPicker value={s.quality} onChange={(quality) => set({ quality })} />}</Field>
        <Field label="Size">{() => <Segmented label="Size" value={String(s.scale)} options={[{ value: '0.5', label: size(0.5) }, { value: '1', label: size(1) }, { value: '2', label: size(2), title: 'Text and shapes are drawn at full detail; footage is enlarged.' }]} onChange={(v) => set({ scale: Number(v) })} />}</Field>
        <Field label="Frames per second">{() => <Segmented label="Frames per second" value={String(s.fps ?? native)} options={[...new Set([native, 24, 30, 60])].sort((a, b) => a - b).map((f) => ({ value: String(f), label: String(Number(f.toFixed(2))) }))} onChange={(v) => set({ fps: Number(v) })} />}</Field>
        {!silent && <Field label="Added music" hint={s.music === 'none' ? 'Voice and original sound stay. Add a track inside the app when you post.' : undefined}>{() => <Segmented label="Added music" value={s.music} options={[{ value: 'full', label: 'Included' }, { value: 'none', label: 'Left out' }]} onChange={(music) => set({ music })} />}</Field>}
        <Field label="Captions">{() => <Segmented label="Captions" value={s.captions} options={[{ value: 'burned', label: 'In the picture' }, { value: 'none', label: 'Only as a file' }]} onChange={(captions) => set({ captions })} />}</Field>
        <details className="export-more"><summary>More</summary><div>
          <Field label="Encoder" hint="Hardware is faster where this computer has it. Software gives the same result everywhere.">{() => <Segmented label="Encoder" value={s.encoder} options={[{ value: 'auto', label: 'Automatic' }, { value: 'hardware', label: 'Hardware' }, { value: 'software', label: 'Software' }]} onChange={(encoder) => set({ encoder })} />}</Field>
          {!silent && <Checkbox label="Also save each sound track separately" checked={s.stems} onChange={(stems) => set({ stems })} />}
          <Checkbox label="See-through background" disabled={!canAlpha} checked={canAlpha && s.alpha} onChange={(alpha) => set({ alpha })} />
          {canAlpha && s.alpha && <p className="quiet">The backdrop is left out. Shots that fill the whole frame still cover everything behind them.</p>}
          {sequence.openings && <p className="quiet">Uses opening {'ABCDEF'[sequence.openings.variants.findIndex((v) => v.id === sequence.openings!.active)]}. The body starts at {framesToSec(sequence.openings.handoff, sequence.fps).toFixed(1)} s.</p>}
        </div></details>
      </div>
    </Dialog>
  );
}
