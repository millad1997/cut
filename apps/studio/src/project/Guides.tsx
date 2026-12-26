import { PLATFORMS, type Platform } from '@cut/core';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { useRef, useState } from 'react';
import { useInsets, usePlayback, type Insets } from '../state/playback.ts';
import { Button, Checkbox, Popover, Segmented } from '../ui/index.tsx';
import { ALL_PLATFORMS } from './model.ts';

const NAMES = { header: 'Header', rail: 'Buttons', caption: 'Caption and account' } as const;

/** What each app draws over a video. Shown on top of a player only; never part of an export. */
export function Guides({ platform }: { platform: Platform }) {
  const p = PLATFORMS[platform], at = useInsets(platform);
  const x = (v: number) => `${(v / p.width) * 100}%`, y = (v: number) => `${(v / p.height) * 100}%`;
  const shapes = p.overlay.map((o) => (o.kind === 'header' ? { ...o, h: at.top } : o.kind === 'rail' ? { ...o, x: p.width - at.right, w: at.right } : { ...o, y: p.height - at.bottom, h: at.bottom, w: p.width - at.right }));
  return <div className="guides" aria-hidden>{shapes.map((o) => <i key={o.kind} className={`guide-${o.kind}`} style={{ left: x(o.x), top: y(o.y), width: x(o.w), height: y(o.h) }}><span>{NAMES[o.kind]}</span></i>)}</div>;
}

const SIDES: { key: keyof Insets; label: string; max: number }[] = [{ key: 'top', label: 'Header', max: 400 }, { key: 'right', label: 'Buttons', max: 320 }, { key: 'bottom', label: 'Caption', max: 800 }];
export function GuidesControl() {
  const ref = useRef<HTMLButtonElement>(null);
  const { guides, setGuides, insets, setInsets } = usePlayback();
  const [open, setOpen] = useState(false), [platform, setPlatform] = useState<Platform>('tiktok');
  const p = PLATFORMS[platform], at = useInsets(platform);
  return (
    <>
      <Button ref={ref} size="sm" tone="plain" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>App overlays{guides ? ' on' : ''}<ChevronDown size={13} /></Button>
      {open && (
        <Popover anchor={ref} align="end" label="App overlays" onClose={() => setOpen(false)}>
          <div className="guides-control">
            <Checkbox label="Show what each app draws over the video" checked={guides} onChange={setGuides} />
            <Segmented size="sm" label="App" value={platform} onChange={setPlatform} options={ALL_PLATFORMS.map((v) => ({ value: v, label: PLATFORMS[v].name.replace(/^(Instagram|YouTube) /, '') }))} />
            {SIDES.map((s) => <label key={s.key} className="guides-side"><span>{s.label}</span><span className="scrub"><input type="range" min={0} max={s.max} step={2} value={at[s.key]} onChange={(e) => setInsets(platform, { [s.key]: Number(e.target.value) })} style={{ '--at': `${(at[s.key] / s.max) * 100}%` } as React.CSSProperties} /></span><span className="mono">{at[s.key]} px</span></label>)}
            <p>{p.note} {p.checkedOn === 'unverified' ? 'CUT has not checked these sizes against the app, so compare them with your phone.' : `Checked ${p.checkedOn}.`} <a className="link" href={p.source} target="_blank" rel="noreferrer noopener">Source<ExternalLink size={11} aria-label="opens in a new tab" /></a></p>
            {insets[platform] && <Button size="sm" onClick={() => setInsets(platform, null)}>Use the original sizes</Button>}
          </div>
        </Popover>
      )}
    </>
  );
}
