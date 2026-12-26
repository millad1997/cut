import { BlendMode, DeviceFrame, framesToSec, mapTime, setCaptionText, Transition, VISUAL_KINDS, type CaptionClip, type Clip, type Sequence, type TextStyle, type Track, type VisualClip } from '@cut/core';
import { BED_STYLES, FX_PARAMS, SYNTH_PARAMS } from '@cut/audio';
import { DEFAULT_CAPTION_STYLE, defaultCaptionArea, TEXTURE_PARAMS } from '@cut/renderer';
import { Crop, Dices, ExternalLink, Lock, LockOpen, Plus, Power, X } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { Button, IconButton, Menu } from '../../ui/index.tsx';
import * as cmd from '../commands.ts';
import { assertFree, moveClips, OPENING_FIXED, onTimeline, openingOf, retime, sourceRoom, sourceSecond, trim } from '../logic/timeline.ts';
import { openTimeline } from '../nav.ts';
import { commit, finishPreview, preview, selected, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { visibleCrop } from '../viewer/stage.ts';
import { Colour } from './Colour.tsx';
import { Effects } from './Effects.tsx';
import { ColorField, Input, NumberField, Pick, Row, Section, Switch, TextArea, words, type Live } from './fields.tsx';
import { Movement } from './Movement.tsx';
import { Prop, TargetContext, targetFor, useTarget, useWrite } from './Prop.tsx';
import { SequencePanel } from './SequencePanel.tsx';
import { TextStyleFields } from './TextStyle.tsx';

const KIND: Record<Clip['kind'], string> = { video: 'Footage', image: 'Picture', capture: 'Website', text: 'Text', shape: 'Shape', texture: 'Background', particles: 'Particles', scene3d: '3D scene', sequence: 'Timeline', adjustment: 'Adjustment', caption: 'Subtitle', audio: 'Sound', synth: 'Generated sound' };
const visual = (c: Clip): c is VisualClip => (VISUAL_KINDS as readonly string[]).includes(c.kind);

export function Inspector() {
  // While something is dragged on the timeline the numbers may follow a moment later, so the drag itself stays smooth.
  const p = useEdited(), live = useSequence(), late = useDeferredValue(live), selection = useEditor((s) => s.selection), frame = useHead((s) => s.settled);
  // Something just added is not in the late copy yet.
  const seq = selected(late, selection).length === selection.length && late?.id === live?.id ? late : live, picked = useMemo(() => selected(seq, selection), [seq, selection]);
  if (!p || !seq) return null;
  if (!picked.length) return <SequencePanel seq={seq} p={p} />;
  // A shot and its own sound are one thing to the person editing, so the picture leads and the sound gets its own section.
  const lead = picked.find((g) => visual(g.clip)) ?? picked[0], alike = picked.filter((g) => g.clip.kind === lead.clip.kind).map((g) => g.clip.id);
  const target = targetFor(p, seq, lead.track, lead.clip, alike, frame);
  const sound = visual(lead.clip) && lead.clip.linkId ? seq.tracks.flatMap((track) => track.clips.filter((c) => c.linkId === lead.clip.linkId && c.kind === 'audio').map((clip) => ({ track, clip })))[0] : null;
  return (
    <div className="inspector" data-clip={lead.clip.id}>
      <TargetContext value={target}>
        <Head count={picked.length} alike={alike.length} />
        <Body c={lead.clip} />
      </TargetContext>
      {sound && picked.length === 1 && <TargetContext value={targetFor(p, seq, sound.track, sound.clip, [sound.clip.id], frame)}><Sound title="Its sound" /></TargetContext>}
    </div>
  );
}

function Head({ count, alike }: { count: number; alike: number }) {
  const { p, clip, seq, track, ids } = useTarget(), timing = useWrite('timing'), ev = clip.evidenceId ? p.evidence[clip.evidenceId] : null, fps = seq.fps;
  const sec = (n: number) => framesToSec(n, fps), toF = (s: number) => Math.round((s * fps.num) / fps.den), src = sourceSecond(seq, clip, clip.start);
  const isOpening = clip.id === seq.openings?.clipId, blocked = isOpening ? OPENING_FIXED : timing.blocked;
  const time = (label: string, apply: (s: Sequence, frames: number) => void): Live<number> => {
    const r = (v: number) => onTimeline(seq.id, (s) => { assertFree(s, s.tracks.find((t) => t.id === track.id)!, s.tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id)!, 'timing'); apply(s, toF(v)); });
    return { show: (v) => { preview(r(v)); }, save: () => { finishPreview(label); }, set: (v) => { commit(label, r(v)); } };
  };
  return (
    <header className="ins-head">
      <div className="ins-title">
        <span className="kind">{KIND[clip.kind]}{count > 1 && <em> {alike === count ? `${count} selected` : `${alike} of ${count} selected`}</em>}</span>
        <IconButton size="sm" label={clip.enabled ? 'Switch off (B)' : 'Switch on (B)'} aria-pressed={!clip.enabled} disabled={!!blocked && !clip.locked} onClick={() => cmd.setEnabled(ids, !clip.enabled)}><Power size={13} /></IconButton>
        <IconButton size="sm" label={clip.locked ? 'Unlock clip' : 'Lock clip'} aria-pressed={clip.locked} onClick={() => cmd.toggleClipLock(ids)}>{clip.locked ? <Lock size={13} /> : <LockOpen size={13} />}</IconButton>
      </div>
      {clip.kind !== 'text' && clip.kind !== 'caption' && <Input label="Clip name" value={clip.name} placeholder={cmd.clipName(clip, p)} onSave={(v) => { timing.set('Rename clip', (c) => { c.name = v.trim(); }); }} />}
      <div className="times">
        <NumberField label="Start in seconds" bare="Start" unit="s" step={0.01} min={0} value={sec(clip.start)} disabled={blocked} on={time('Move clip', (s, n) => { const c = s.tracks.flatMap((t) => t.clips).find((x) => x.id === clip.id)!; moveClips(s, [c.id], { delta: n - c.start }); })} />
        <NumberField label="Length in seconds" bare="Length" unit="s" step={0.01} min={sec(1)} value={sec(clip.duration)} disabled={blocked} on={time('Trim clip', (s, n) => trim(s, p, clip.id, 'out', Math.max(1, n) - clip.duration, { ripple: false }))} />
      </div>
      {(ev || clip.beat || src !== null) && <dl className="ed-facts">
        {clip.beat && <><dt>Beat</dt><dd>{clip.beat}</dd></>}
        {ev && <><dt>{{ observed: 'Seen in the source', quoted: 'Said in the source', attributed: 'Claimed by the site' }[ev.basis]}</dt><dd>{ev.claim}</dd></>}
        {src !== null && 'assetId' in clip && <><dt>From</dt><dd>{p.assets[clip.assetId]?.name ?? 'Missing file'} at {src.toFixed(2)} s{sourceRoom(p, seq, clip) <= clip.duration ? ', to its end' : ''}{p.assets[clip.assetId]?.testAsset ? ' (generated test asset)' : ''}</dd></>}
      </dl>}
    </header>
  );
}

function Body({ c }: { c: Clip }) {
  if (c.kind === 'audio' || c.kind === 'synth') return <><Sound title="Sound" />{c.kind === 'audio' && <Speed c={c} />}</>;
  if (c.kind === 'caption') return <Caption c={c} />;
  return (
    <>
      {c.kind === 'text' && <Text c={c} />}
      {c.kind === 'sequence' && <Nested c={c} />}
      {(c.kind === 'video' || c.kind === 'image' || c.kind === 'capture') && <Framing c={c} />}
      {c.kind === 'capture' && <Page c={c} />}
      {c.kind === 'shape' && <Shape c={c} />}
      {c.kind === 'texture' && <Texture c={c} />}
      {c.kind === 'particles' && <Particles c={c} />}
      {c.kind === 'scene3d' && <Camera />}
      {c.kind !== 'adjustment' && <Place />}
      {c.kind === 'video' && <Speed c={c} />}
      {c.kind === 'capture' && <PageTime c={c} />}
      <Movement />
      <Colour />
      <Effects />
      <Transitions c={c} />
      <MaskFields c={c} />
    </>
  );
}

function Place() {
  const { clip, seq } = useTarget(), { blocked, set } = useWrite('framing');
  if (!visual(clip)) return null;
  return (
    <Section title="Place" action={<button type="button" className="mini-text" disabled={!!blocked} onClick={() => set('Centre clip', (c) => { if (visual(c)) { c.transform.x = seq.width / 2; c.transform.y = seq.height / 2; } })}>Centre</button>}>
      <Prop label="Across" path="transform.x" fallback={0} parts={[{ label: 'Across', unit: 'px' }]} />
      <Prop label="Down" path="transform.y" fallback={0} parts={[{ label: 'Down', unit: 'px' }]} />
      <Prop label="Scale" path="transform.scale" fallback={1} parts={[{ label: 'Scale', factor: 100, min: 1, max: 2000, step: 0.5, unit: '%' }]} />
      <Prop label="Rotation" path="transform.rotation" fallback={0} parts={[{ label: 'Rotation', step: 0.5, unit: '°' }]} />
      <Prop label="Opacity" path="transform.opacity" fallback={1} parts={[{ label: 'Opacity', factor: 100, min: 0, max: 100, unit: '%' }]} />
      <Prop label="Tilt" path="transform.rotX" fallback={0} parts={[{ label: 'Tilt', min: -89, max: 89, step: 0.5, unit: '°' }]} />
      <Prop label="Turn" path="transform.rotY" fallback={0} parts={[{ label: 'Turn', min: -89, max: 89, step: 0.5, unit: '°' }]} />
      <Row label="Blend"><Pick label="Blend mode" disabled={blocked} value={clip.blend} options={BlendMode.options} onChange={(v) => { set('Change blend', (c) => { if (visual(c)) c.blend = v; }); }} /></Row>
    </Section>
  );
}

function Framing({ c }: { c: Extract<Clip, { kind: 'video' | 'image' | 'capture' }> }) {
  const { p } = useTarget(), { blocked, set } = useWrite('framing'), crop = useEditor((s) => s.crop), toggle = () => useEditor.getState().set({ crop: !crop });
  const reframe = <button type="button" className="btn sm" aria-pressed={crop} disabled={!!blocked} title={blocked ?? 'Drag the picture in the preview to choose what shows'} onClick={toggle}><Crop size={13} />Reframe</button>;
  if (c.kind === 'capture') return <Section title="Camera" action={reframe}><Prop label="Looks at" path="view" fallback={[195, 400, 390]} parts={[{ label: 'across', bare: 'X' }, { label: 'down', bare: 'Y' }, { label: 'width shown', bare: 'W', min: 24, max: 4000 }]} /></Section>;
  const a = p.assets[c.assetId], s = a?.video ?? a?.image;
  return (
    <Section title="Framing" action={reframe}>
      <Row label="Fit"><Pick label="Fit" disabled={blocked} value={c.fit} options={[{ value: 'cover', label: 'Fill the box' }, { value: 'contain', label: 'Show all of it' }]} onChange={(v) => { set('Change fit', (d) => { if (d.kind === 'video' || d.kind === 'image') d.fit = v; }); }} />
        {c.crop && <button type="button" className="mini-text" disabled={!!blocked} onClick={() => { set('Reset framing', (d) => { if (d.kind === 'video' || d.kind === 'image') delete d.crop; }); }}>Reset</button>}</Row>
      {c.crop ? <Prop label="Part shown" path="crop" fallback={[0, 0, 1, 1]} parts={['X', 'Y', 'W', 'H'].map((n) => ({ label: n, bare: n, factor: 100, min: 0, max: 100, step: 0.5 }))} />
        : <p className="prop-hint">{c.fit === 'cover' && s ? `Shows ${Math.round(visibleCrop(s.width / s.height, c.box, 'cover')[2] * 100)}% of the width. ` : ''}Choose Reframe, then drag the picture.</p>}
    </Section>
  );
}

function Page({ c }: { c: Extract<Clip, { kind: 'capture' }> }) {
  const { p, f } = useTarget(), { blocked, set, live } = useWrite('style'), cap = p.captures[c.captureId], is = (d: Clip) => d.kind === 'capture';
  const put = (label: string, fn: (d: Extract<Clip, { kind: 'capture' }>) => void) => set(label, (d) => { if (is(d)) fn(d as Extract<Clip, { kind: 'capture' }>); });
  return (
    <Section title="Page">
      {cap && cap.status !== 'ok' && <p className="prop-hint warn">{{ stale: 'The site has changed since this was filmed.', 'missing-anchor': 'Something this shot follows is no longer on the page.', 'claim-changed': 'What this shot shows has changed on the site.', failed: 'Filming this page again did not work.', ok: '' }[cap.status]}</p>}
      <Row label="Shown in"><Pick label="Device" disabled={blocked} value={c.device} options={DeviceFrame.options.map((v) => ({ value: v, label: { none: 'Nothing', phone: 'A phone', browser: 'A browser window', laptop: 'A laptop', card: 'A card' }[v] }))} onChange={(v) => { put('Change device', (d) => { d.device = v; }); }} /></Row>
      <Prop what="style" label="Corners" path="radius" fallback={0} parts={[{ label: 'Corners', min: 0, max: 400, unit: 'px' }]} />
      <Row label="Pointer"><Pick label="Pointer" disabled={blocked} value={c.pointer.style} options={[{ value: 'none', label: 'Hidden' }, { value: 'touch', label: 'Touches' }, { value: 'arrow', label: 'Mouse' }]} onChange={(v) => { put('Change pointer', (d) => { d.pointer.style = v; }); }} />
        {c.pointer.style !== 'none' && <NumberField label="Pointer size" bare="Size" value={c.pointer.size * 100} min={30} max={400} step={5} unit="%" disabled={blocked} on={live('Change pointer size', (d, v: number) => { if (d.kind === 'capture') d.pointer.size = v / 100; })} />}</Row>
      {c.highlights.map((h, i) => (
        <div className="effect" key={i}>
          <div className="effect-head"><strong>{h.label || cap?.anchors.find((a) => a.id === h.anchorId)?.label || 'Highlight'}</strong><button type="button" className="mini" aria-label="Remove highlight" title="Remove" disabled={!!blocked} onClick={() => put('Remove highlight', (d) => { d.highlights.splice(i, 1); })}><X size={13} /></button></div>
          <Row label="Style"><Pick label="Highlight style" disabled={blocked} value={h.style} options={['ring', 'spotlight', 'underline', 'box', 'arrow'] as const} onChange={(v) => put('Change highlight', (d) => { d.highlights[i].style = v; })} /><ColorField label="Highlight colour" value={h.color} alpha={false} disabled={blocked} on={live('Change highlight', (d, v: string) => { if (d.kind === 'capture') d.highlights[i].color = v; })} /></Row>
          <Row label="Frames"><NumberField label="Highlight from" bare="From" value={h.from} min={0} max={c.duration} disabled={blocked} on={live('Move highlight', (d, v: number) => { if (d.kind === 'capture') d.highlights[i].from = v; })} /><NumberField label="Highlight to" bare="To" value={h.to} min={1} max={c.duration} disabled={blocked} on={live('Move highlight', (d, v: number) => { if (d.kind === 'capture') d.highlights[i].to = v; })} /></Row>
          <Row label="Label"><Input label="Highlight label" value={h.label ?? ''} disabled={blocked} onSave={(v) => put('Label highlight', (d) => { if (v.trim()) d.highlights[i].label = v.trim(); else delete d.highlights[i].label; })} /></Row>
        </div>
      ))}
      {cap && cap.anchors.length > 0 && <Menu size="sm" align="start" tone="plain" label="Highlight something on the page" trigger={<><Plus size={13} />Highlight</>} items={cap.anchors.slice(0, 24).map((a) => ({ label: a.label, disabled: !!blocked, run: () => { put('Add highlight', (d) => { d.highlights.push({ anchorId: a.id, style: 'ring', color: p.sites[0]?.colors[0] ?? '#ffe14a', from: Math.round(f), to: Math.min(c.duration, Math.round(f) + 45), pad: 8 }); }); } }))} />}
      {cap && <a className="link small" href={cap.finalUrl} target="_blank" rel="noreferrer noopener">{cap.pageTitle || cap.finalUrl}<ExternalLink size={11} aria-label="opens in a new tab" /></a>}
    </Section>
  );
}

const ANIMS = ['none', 'fade', 'rise', 'drop', 'pop', 'slam', 'blur', 'mask', 'typewriter', 'track', 'slide-left', 'slide-right', 'wave', 'scramble'] as const;
function Text({ c }: { c: Extract<Clip, { kind: 'text' }> }) {
  const w = useWrite('words'), st = useWrite('style');
  const style = { blocked: st.blocked, live: <T,>(label: string, put: (s: TextStyle, v: T) => void) => st.live<T>(label, (d, v) => { if (d.kind === 'text') put(d.style, v); }), set: (label: string, put: (s: TextStyle) => void) => { st.set(label, (d) => { if (d.kind === 'text') put(d.style); }); } };
  const words = w.live<string>('Edit text', (d, v) => { if (d.kind !== 'text') return; d.text = v; d.spans = d.spans.filter((s) => s.to <= v.length); });
  return (
    <>
      <Section title="Text">
        <TextArea label="Text" field="text" rows={3} value={c.text} disabled={w.blocked} onShow={words.show} onSave={words.set} />
        <Row label="Wrap at"><NumberField label="Wrap width" value={c.maxWidth} min={40} max={4000} unit="px" disabled={st.blocked} on={st.live('Change wrap width', (d, v: number) => { if (d.kind === 'text') d.maxWidth = v; })} /></Row>
        <TextStyleFields s={c.style} w={style} />
      </Section>
      <Section title="Entrance and exit">
        {(['animIn', 'animOut'] as const).map((side) => { const a = c[side]; return <div key={side}><Row label={side === 'animIn' ? 'Enters' : 'Leaves'}><Pick label={side === 'animIn' ? 'Entrance' : 'Exit'} disabled={st.blocked} value={a?.type ?? 'none'} options={ANIMS} onChange={(type) => { st.set('Change text animation', (d) => { if (d.kind !== 'text') return; if (type === 'none') delete d[side]; else d[side] = { frames: 10, stagger: 2, by: 'word', ...d[side], type }; }); }} />{a && <NumberField label={side === 'animIn' ? 'Entrance length' : 'Exit length'} value={a.frames} min={0} max={120} unit="f" disabled={st.blocked} on={st.live('Change text animation', (d, v: number) => { if (d.kind === 'text' && d[side]) d[side].frames = v; })} />}</Row>
          {a && <Row label=""><Pick label="Animate by" disabled={st.blocked} value={a.by} options={[{ value: 'block', label: 'All at once' }, { value: 'line', label: 'Line by line' }, { value: 'word', label: 'Word by word' }, { value: 'char', label: 'Letter by letter' }]} onChange={(by) => { st.set('Change text animation', (d) => { if (d.kind === 'text' && d[side]) d[side].by = by; }); }} />{a.by !== 'block' && <NumberField label="Delay between parts" bare="Delay" value={a.stagger} min={0} max={30} step={0.5} unit="f" disabled={st.blocked} on={st.live('Change text animation', (d, v: number) => { if (d.kind === 'text' && d[side]) d[side].stagger = v; })} />}</Row>}</div>; })}
      </Section>
    </>
  );
}

function Caption({ c }: { c: CaptionClip }) {
  const { seq, track, p } = useTarget(), w = useWrite('words'), auto = defaultCaptionArea(seq.width, seq.height);
  const base = track.captionStyle ?? { ...DEFAULT_CAPTION_STYLE, size: Math.round((DEFAULT_CAPTION_STYLE.size * Math.min(seq.width, seq.height)) / 1080) }, own = c.style && Object.keys(c.style).length > 0;
  const setText = (t: string) => onTimeline(seq.id, (s) => { assertFree(s, s.tracks.find((x) => x.id === track.id)!, c, 'words'); setCaptionText(s, c.id, t); });
  const onTrack = (fn: (t: Track) => void) => onTimeline(seq.id, (s) => { const t = s.tracks.find((x) => x.id === track.id)!; if (t.locked) throw new Error(`Track “${t.name}” is locked. Unlock it first.`); fn(t); });
  const trackLive = <T,>(label: string, put: (t: Track, v: T) => void): Live<T> => ({ show: (v) => { preview(onTrack((t) => put(t, v))); }, save: () => { finishPreview(label); }, set: (v) => { commit(label, onTrack((t) => put(t, v))); } });
  const styleOf = (t: Track): TextStyle => (t.captionStyle ??= structuredClone(base));
  const all = { blocked: track.locked ? `Track “${track.name}” is locked. Unlock it first.` : null, live: <T,>(label: string, put: (s: TextStyle, v: T) => void) => trackLive<T>(label, (t, v) => put(styleOf(t), v)), set: (label: string, put: (s: TextStyle) => void) => { commit(label, onTrack((t) => put(styleOf(t)))); } };
  const mine = { blocked: w.blocked, live: <T,>(label: string, put: (s: TextStyle, v: T) => void) => w.live<T>(label, (d, v) => { if (d.kind === 'caption') { const s = { ...structuredClone(base), ...d.style }; put(s, v); d.style = s; } }), set: (label: string, put: (s: TextStyle) => void) => { w.set(label, (d) => { if (d.kind === 'caption') { const s = { ...structuredClone(base), ...d.style }; put(s); d.style = s; } }); } };
  const count = c.text.split(/\s+/).filter(Boolean).length, who = c.speaker && Object.values(p.transcripts).find((t) => t.speakers[c.speaker!])?.speakers[c.speaker].label;
  return (
    <>
      <Section title="Subtitle">
        <TextArea label="Subtitle text" field="text" value={c.text} disabled={w.blocked} onShow={(v) => { preview(setText(v)); }} onSave={(v) => { commit('Edit subtitle', setText(v)); }} />
        <p className="prop-hint">{c.words.length ? count === c.words.length ? `Timing for all ${count} words is kept.` : 'The number of words changed, so their timing is spread evenly over this subtitle.' : 'This subtitle has no word timing.'}{who ? ` Spoken by ${who}.` : ''}</p>
        <Row label="Own height"><Switch label="Own height" checked={c.y !== undefined} disabled={w.blocked} onChange={(on) => { w.set('Move subtitle', (d) => { if (d.kind === 'caption') { if (on) d.y = Math.round(track.captionY ?? auto.y); else delete d.y; } }); }} />{c.y !== undefined && <NumberField label="Subtitle height" value={c.y} min={0} max={seq.height} unit="px" disabled={w.blocked} on={w.live('Move subtitle', (d, v: number) => { if (d.kind === 'caption') d.y = v; })} />}</Row>
        <Row label="Own style"><Switch label="Own style" checked={!!own} disabled={w.blocked} onChange={(on) => { w.set(on ? 'Give subtitle its own style' : 'Use track style', (d) => { if (d.kind === 'caption') { if (on) d.style = structuredClone(base); else delete d.style; } }); }} /></Row>
        {own && <TextStyleFields s={{ ...base, ...c.style }} w={mine} highlight />}
      </Section>
      <Section title="Every subtitle on this track">
        <Row label="Height"><NumberField label="Track subtitle height" value={track.captionY ?? auto.y} min={0} max={seq.height} unit="px" disabled={all.blocked} on={trackLive('Move subtitles', (t, v: number) => { t.captionY = v; })} /></Row>
        <Row label="Wrap at"><NumberField label="Track subtitle width" value={track.captionMaxWidth ?? auto.maxWidth} min={80} max={seq.width} unit="px" disabled={all.blocked} on={trackLive('Change subtitle width', (t, v: number) => { t.captionMaxWidth = v; })} /></Row>
        <TextStyleFields s={base} w={all} highlight />
        <Row label="In the video"><Switch label="Burn subtitles into the video" checked={track.burnIn} disabled={all.blocked} onChange={(on) => { commit(on ? 'Burn in subtitles' : 'Leave subtitles out of the picture', onTrack((t) => { t.burnIn = on; })); }} /></Row>
        <p className="prop-hint">{track.burnIn ? 'Drawn into the picture. SRT and VTT files are exported as well.' : 'Exported as SRT and VTT files only.'}</p>
      </Section>
    </>
  );
}

const TRANSITIONS: { value: string; label: string }[] = [{ value: 'none', label: 'Cut' }, ...Transition.shape.type.options.map((t) => ({ value: t as string, label: { dissolve: 'Dissolve', dip: 'Dip to colour', whip: 'Whip pan', zoom: 'Zoom through', slide: 'Slide', wipe: 'Wipe', blur: 'Blur', flash: 'Flash', match: 'Match' }[t] }))];
function Transitions({ c }: { c: VisualClip }) {
  const { blocked, set, live } = useWrite('style');
  return (
    <Section title="Transitions" open={!!(c.in || c.out)}>
      {(['in', 'out'] as const).map((side) => { const t = c[side], dirs: NonNullable<Transition['dir']>[] | null = !t ? null : t.type === 'zoom' ? ['in', 'out'] : ['whip', 'slide', 'wipe'].includes(t.type) ? ['left', 'right', 'up', 'down'] : null; return (
        <div key={side}>
          <Row label={side === 'in' ? 'At start' : 'At end'}><Pick label={side === 'in' ? 'Transition at start' : 'Transition at end'} disabled={blocked} value={(t?.type ?? 'none') as string} options={TRANSITIONS} onChange={(v) => { set('Change transition', (d) => { if (!visual(d)) return; if (v === 'none') delete d[side]; else d[side] = { type: v as Transition['type'], frames: d[side]?.frames ?? 10, ...(['whip', 'slide', 'wipe'].includes(v) ? { dir: 'left' as const } : v === 'zoom' ? { dir: 'in' as const } : {}) }; }); }} />
            {t && <NumberField label="Transition length" value={t.frames} min={1} max={Math.min(90, c.duration)} unit="f" disabled={blocked} on={live('Change transition length', (d, v: number) => { if (visual(d) && d[side]) d[side].frames = Math.round(v); })} />}</Row>
          {dirs && <Row label=""><Pick label="Direction" disabled={blocked} value={t!.dir ?? dirs[0]} options={dirs} onChange={(v) => { set('Change transition', (d) => { if (visual(d) && d[side]) d[side].dir = v; }); }} /></Row>}
          {t && (t.type === 'dip' || t.type === 'flash') && <Row label=""><ColorField label="Transition colour" value={t.color ?? (t.type === 'dip' ? '#000000' : '#ffffff')} disabled={blocked} on={live('Change transition colour', (d, v: string) => { if (visual(d) && d[side]) d[side].color = v; })} /></Row>}
        </div>); })}
    </Section>
  );
}

function MaskFields({ c }: { c: VisualClip }) {
  const { seq } = useTarget(), { blocked, set } = useWrite('style'), m = c.mask, others = seq.tracks.flatMap((t) => t.clips).filter((x) => visual(x) && x.id !== c.id);
  return (
    <Section title="Mask" open={!!m}>
      <Row label="Shape"><Pick label="Mask" disabled={blocked} value={m?.type ?? 'none'} options={[{ value: 'none', label: 'No mask' }, { value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }, ...(m?.type === 'path' ? [{ value: 'path' as const, label: 'Path' }] : []), { value: 'clip', label: 'Shape of another clip' }]} onChange={(v) => { set('Change mask', (d) => { if (!visual(d)) return; if (v === 'none') delete d.mask; else d.mask = { channel: 'alpha', feather: 0, invert: false, ...d.mask, type: v, ...(v === 'rect' || v === 'ellipse' ? { rect: d.mask?.rect ?? [0.1, 0.1, 0.8, 0.8] } : {}), ...(v === 'clip' ? { clipId: d.mask?.clipId ?? others[0]?.id } : {}) }; }); }} />
        {m && <button type="button" className="mini-text" aria-pressed={m.invert} disabled={!!blocked} onClick={() => { set('Invert mask', (d) => { if (visual(d) && d.mask) d.mask.invert = !d.mask.invert; }); }}>{m.invert ? 'Inverted' : 'Invert'}</button>}</Row>
      {m?.type === 'clip' && <Row label="Clip"><Pick label="Clip used as mask" disabled={blocked} value={m.clipId ?? ''} options={others.map((x) => ({ value: x.id, label: cmd.clipName(x) }))} onChange={(v) => { set('Change mask', (d) => { if (visual(d) && d.mask) d.mask.clipId = v; }); }} /><Pick label="Use its" disabled={blocked} value={m.channel} options={[{ value: 'alpha', label: 'Shape' }, { value: 'luma', label: 'Brightness' }]} onChange={(v) => { set('Change mask', (d) => { if (visual(d) && d.mask) d.mask.channel = v; }); }} /></Row>}
      {m && (m.type === 'rect' || m.type === 'ellipse') && <Prop what="style" label="Area" path="mask.rect" fallback={[0, 0, 1, 1]} parts={['X', 'Y', 'W', 'H'].map((n) => ({ label: n, bare: n, factor: 100, min: -100, max: 200, step: 0.5 }))} />}
      {m?.type === 'rect' && <Prop what="style" label="Corners" path="mask.radius" fallback={0} parts={[{ label: 'Corners', min: 0, max: 540, unit: 'px' }]} />}
      {m && m.type !== 'clip' && <Prop what="style" label="Soft edge" path="mask.feather" fallback={0} parts={[{ label: 'Soft edge', min: 0, max: 400, unit: 'px' }]} />}
    </Section>
  );
}

/** Which moment of the filmed page is shown, and how fast it runs. Speed changes inside the clip keep their proportions. */
function PageTime({ c }: { c: Extract<Clip, { kind: 'capture' }> }) {
  const { seq, p } = useTarget(), { blocked, live } = useWrite('timing'), a = c.timeMap[0], z = c.timeMap[c.timeMap.length - 1], fps = seq.fps.num / seq.fps.den;
  const speed = ((z.s - a.s) / Math.max(1, z.f - a.f)) * fps, end = p.captures[c.captureId]?.durationSec ?? Infinity;
  return (
    <Section title="Speed" open={false}>
      <Row label="Starts at"><NumberField label="Page time at the first frame" value={mapTime(c.timeMap, 0)} min={0} max={end} step={0.05} unit="s" disabled={blocked} on={live('Change page time', (d, v: number) => { if (d.kind !== 'capture') return; const by = v - mapTime(d.timeMap, 0); for (const k of d.timeMap) k.s = Math.max(0, k.s + by); })} /></Row>
      <Row label="Speed"><NumberField label="Page speed" value={speed * 100} min={0} max={800} unit="%" disabled={blocked} on={live('Change speed', (d, v: number) => { if (d.kind !== 'capture') return; const s0 = mapTime(d.timeMap, 0), k = speed > 0.001 ? v / 100 / speed : 0; for (const q of d.timeMap) q.s = k ? Math.max(0, s0 + (q.s - s0) * k) : s0 + ((v / 100) * q.f) / fps; })} /></Row>
      <p className="prop-hint">{c.timeMap.length > 2 ? 'This shot changes speed along the way; the figure is its average. ' : ''}The page holds still once its recording ends.</p>
    </Section>
  );
}

function Speed({ c }: { c: Extract<Clip, { kind: 'video' | 'audio' }> }) {
  const { seq, clip, p } = useTarget(), { blocked } = useWrite('timing'), ripple = useEditor((s) => s.ripple);
  const r = (v: number) => onTimeline(seq.id, (s, d) => retime(s, d, clip.id, v / 100, ripple), { ripple });
  if (c.timeMap) return <Section title="Speed"><p className="prop-hint">This clip has {c.timeMap.length - 1} speed changes. Setting one speed replaces them.</p><button type="button" className="btn sm" disabled={!!blocked} onClick={() => { commit('Reset speed', r(100)); }}>Play at normal speed</button></Section>;
  const native = (c.kind === 'video' && p.assets[c.assetId]?.video?.fps) || Infinity, out = seq.fps.num / seq.fps.den;
  return (
    <Section title="Speed" open={c.speed !== 1}>
      <Row label="Speed"><NumberField label="Speed" value={c.speed * 100} min={10} max={800} step={1} unit="%" disabled={blocked} on={{ show: (v) => { preview(r(v)); }, save: () => { finishPreview('Change speed'); }, set: (v) => { commit('Change speed', r(v)); } }} />{[50, 100, 200].map((v) => <button key={v} type="button" className="mini-text" disabled={!!blocked} onClick={() => { commit('Change speed', r(v)); }}>{v}%</button>)}</Row>
      <p className="prop-hint">{native * c.speed < out - 1 ? `Below ${Math.round((out / native) * 100)}% this ${Math.round(native)} fps recording repeats frames. ` : ''}{ripple ? 'Everything after it moves along.' : 'With Ripple off, the clip stops at its neighbour.'}</p>
    </Section>
  );
}

function Sound({ title }: { title: string }) {
  const { clip, seq, p } = useTarget(), w = useWrite('sound'), { blocked, set, live } = w;
  if (clip.kind !== 'audio' && clip.kind !== 'synth') return null;
  const clean = clip.kind === 'audio' && p.assets[clip.assetId]?.derived.audioClean, params = clip.kind === 'synth' ? SYNTH_PARAMS[clip.generator] : [];
  return (
    <>
      <Section title={title}>
        <Prop what="sound" label="Volume" path="gain" fallback={0} parts={[{ label: 'Volume', min: -60, max: 24, step: 0.1, unit: 'dB' }]} />
        <Prop what="sound" label="Balance" path="pan" fallback={0} parts={[{ label: 'Balance', factor: 100, min: -100, max: 100 }]} />
        <Row label="Fades"><NumberField label="Fade in" bare="In" value={clip.fadeIn} min={0} max={clip.duration} unit="f" disabled={blocked} on={live('Change fade', (d, v: number) => { if ('fadeIn' in d) d.fadeIn = Math.round(v); })} /><NumberField label="Fade out" bare="Out" value={clip.fadeOut} min={0} max={clip.duration} unit="f" disabled={blocked} on={live('Change fade', (d, v: number) => { if ('fadeOut' in d) d.fadeOut = Math.round(v); })} /></Row>
        <Row label="Bus"><Pick label="Bus" disabled={blocked} value={clip.bus} options={seq.buses.map((b) => ({ value: b.id, label: b.name }))} onChange={(v) => { set('Change bus', (d) => { if ('bus' in d) d.bus = v; }); }} /></Row>
        {clip.kind === 'audio' && <Row label="Channels"><Pick label="Channels" disabled={blocked} value={clip.channel} options={[{ value: 'both', label: 'Stereo' }, { value: 'mono', label: 'Mix to mono' }, { value: 'left', label: 'Left only' }, { value: 'right', label: 'Right only' }]} onChange={(v) => { set('Change channels', (d) => { if (d.kind === 'audio') d.channel = v; }); }} /></Row>}
        {clean && clip.kind === 'audio' && <Row label="Noise reduction"><Switch label="Use the cleaned recording" checked={clip.clean} disabled={blocked} onChange={(on) => { set(on ? 'Use cleaned sound' : 'Use original sound', (d) => { if (d.kind === 'audio') d.clean = on; }); }} /></Row>}
        {clip.kind === 'synth' && <>
          {clip.generator === 'bed' && <Row label="Style"><Pick label="Bed style" disabled={blocked} value={String(clip.params.style ?? BED_STYLES[0].id)} options={BED_STYLES.map((b) => ({ value: b.id, label: b.label }))} onChange={(v) => { set('Change bed', (d) => { if (d.kind === 'synth') { d.params.style = v; delete d.params.bpm; } }); }} /></Row>}
          {clip.generator === 'bed' && <p className="prop-hint">{BED_STYLES.find((b) => b.id === (clip.params.style ?? BED_STYLES[0].id))?.mood}</p>}
          {params.map((d) => { const auto = d.key === 'bpm' && !Number(clip.params.bpm), v = auto ? BED_STYLES.find((b) => b.id === clip.params.style)?.bpm ?? BED_STYLES[0].bpm : Number(clip.params[d.key] ?? d.default); return d.min === 0 && d.max === 1 && d.step === 1 ? <Row key={d.key} label={d.label}><Switch label={d.label} checked={v >= 0.5} disabled={blocked} onChange={(on) => { set(`Change ${d.label.toLowerCase()}`, (x) => { if (x.kind === 'synth') x.params[d.key] = on ? 1 : 0; }); }} /></Row> : <Row key={d.key} label={d.label}><NumberField label={d.label} value={v} min={d.min} max={d.max} step={d.step} unit={d.unit === 'semitones' ? 'st' : d.unit} disabled={blocked} on={live(`Change ${d.label.toLowerCase()}`, (x, n: number) => { if (x.kind === 'synth') x.params[d.key] = n; })} /></Row>; })}
          <button type="button" className="btn sm" disabled={!!blocked} onClick={() => { set('Try another version', (d) => { if (d.kind === 'synth') d.seed += 1; }); }}><Dices size={13} />Another version</button>
        </>}
      </Section>
      <Section title="Sound effects" open={clip.fx.length > 0} action={<Menu size="sm" label="Add a sound effect" trigger={<Plus size={13} />} items={(Object.keys(FX_PARAMS) as (keyof typeof FX_PARAMS)[]).map((t) => ({ label: fxName(t), disabled: !!blocked, run: () => { set(`Add ${fxName(t).toLowerCase()}`, (d) => { if ('fx' in d) d.fx.push({ type: t, params: {} }); }); } }))} />}>
        {!clip.fx.length && <p className="prop-hint">None on this clip.</p>}
        {clip.fx.map((e, i) => (
          <div className="effect" key={i}><div className="effect-head"><strong>{fxName(e.type)}</strong><button type="button" className="mini" aria-label={`Remove ${fxName(e.type)}`} title="Remove" disabled={!!blocked} onClick={() => { set(`Remove ${fxName(e.type).toLowerCase()}`, (d) => { if ('fx' in d) d.fx.splice(i, 1); }); }}><X size={13} /></button></div>
            {FX_PARAMS[e.type].map((d) => <Row key={d.key} label={d.label}><NumberField label={d.label} value={e.params[d.key] ?? d.default} min={d.min} max={d.max} step={d.step} unit={d.unit} disabled={blocked} on={live(`Change ${d.label.toLowerCase()}`, (x, v: number) => { if ('fx' in x && x.fx[i]) x.fx[i].params[d.key] = v; })} /></Row>)}</div>
        ))}
      </Section>
      {title === 'Sound' && <Movement />}
    </>
  );
}
export const fxName = (t: string): string => ({ eq: 'Equaliser', denoise: 'Noise reduction', gate: 'Noise gate', highpass: 'Low cut', lowpass: 'High cut', deess: 'De-esser' })[t] ?? words(t);

function Nested({ c }: { c: Extract<Clip, { kind: 'sequence' }> }) {
  const { p } = useTarget(), s = p.sequences[c.sequenceId], of = openingOf(p, c.sequenceId);
  return <Section title={of ? 'Opening' : 'Timeline'}><p className="prop-hint">{s ? `“${s.name}”, ${framesToSec(s.duration, s.fps).toFixed(1)} seconds.` : 'This timeline is missing from the project.'}{of ? ` One of ${of.cut.openings!.variants.length} openings that lead into the same cut.` : ''}</p>{s && <Button size="sm" onClick={() => openTimeline(s.id)}>Open it</Button>}</Section>;
}
function Shape({ c }: { c: Extract<Clip, { kind: 'shape' }> }) {
  const { blocked, set, live } = useWrite('style');
  return (
    <Section title="Shape">
      <Row label="Size">{([0, 1] as const).map((i) => <NumberField key={i} label={i ? 'Height' : 'Width'} bare={i ? 'H' : 'W'} value={c.box[i]} min={1} max={8000} disabled={blocked} on={live('Resize shape', (d, v: number) => { if (d.kind === 'shape') d.box[i] = v; })} />)}</Row>
      <Row label="Fill"><Switch label="Fill" checked={!!c.fill} disabled={blocked} onChange={(on) => { set('Change fill', (d) => { if (d.kind === 'shape') { if (on) d.fill = '#ffffff'; else delete d.fill; } }); }} />{c.fill && <ColorField label="Fill colour" value={c.fill} disabled={blocked} on={live('Change fill', (d, v: string) => { if (d.kind === 'shape') d.fill = v; })} />}</Row>
      <Row label="Line"><Switch label="Line" checked={!!c.stroke} disabled={blocked} onChange={(on) => { set('Change line', (d) => { if (d.kind === 'shape') { if (on) d.stroke = { color: '#ffffff', width: 8, cap: 'round' }; else delete d.stroke; } }); }} />{c.stroke && <><ColorField label="Line colour" value={c.stroke.color} alpha={false} disabled={blocked} on={live('Change line', (d, v: string) => { if (d.kind === 'shape' && d.stroke) d.stroke.color = v; })} /><NumberField label="Line width" value={c.stroke.width} min={0.5} max={200} step={0.5} unit="px" disabled={blocked} on={live('Change line', (d, v: number) => { if (d.kind === 'shape' && d.stroke) d.stroke.width = v; })} /></>}</Row>
      {c.shape === 'rect' && <Prop what="style" label="Corners" path="radius" fallback={0} parts={[{ label: 'Corners', min: 0, max: 960, unit: 'px' }]} />}
      {c.stroke && <Prop what="style" label="Drawn part" path="trim" fallback={[0, 1]} parts={[{ label: 'from', bare: 'From', factor: 100, min: 0, max: 100 }, { label: 'to', bare: 'To', factor: 100, min: 0, max: 100 }]} />}
    </Section>
  );
}
function Texture({ c }: { c: Extract<Clip, { kind: 'texture' }> }) {
  const { blocked, set, live } = useWrite('style');
  return (
    <Section title="Background">
      <Row label="Kind"><Pick label="Background kind" disabled={blocked} value={c.texture} options={Object.keys(TEXTURE_PARAMS) as (typeof c.texture)[]} onChange={(v) => { set('Change background', (d) => { if (d.kind === 'texture') { d.texture = v; d.params = {}; } }); }} /></Row>
      {c.colors.map((col, i) => <Row key={i} label={i ? '' : 'Colours'}><ColorField label={`Colour ${i + 1}`} value={col} disabled={blocked} on={live('Change background colour', (d, v: string) => { if (d.kind === 'texture') d.colors[i] = v; })} />{c.colors.length > 1 && <button type="button" className="mini" aria-label={`Remove colour ${i + 1}`} title="Remove" disabled={!!blocked} onClick={() => { set('Remove colour', (d) => { if (d.kind === 'texture') d.colors.splice(i, 1); }); }}><X size={12} /></button>}</Row>)}
      {c.colors.length < 5 && c.texture !== 'solid' && <button type="button" className="mini-text" disabled={!!blocked} onClick={() => { set('Add colour', (d) => { if (d.kind === 'texture') d.colors.push(d.colors.at(-1)!); }); }}>Add a colour</button>}
      {TEXTURE_PARAMS[c.texture].map((d) => <Prop key={d.key} what="style" label={d.label} path={`params.${d.key}`} fallback={d.default} parts={[{ label: d.label, min: d.min, max: d.max, step: d.step }]} />)}
    </Section>
  );
}
function Particles({ c }: { c: Extract<Clip, { kind: 'particles' }> }) {
  const { blocked, set, live } = useWrite('style');
  return (
    <Section title="Particles">
      <Row label="Kind"><Pick label="Particle kind" disabled={blocked} value={c.emitter} options={['burst', 'rain', 'float', 'confetti', 'dust', 'sparks'] as const} onChange={(v) => { set('Change particles', (d) => { if (d.kind === 'particles') d.emitter = v; }); }} /></Row>
      {([['count', 'Amount', 1, 2000, 1], ['size', 'Size', 1, 200, 0.5], ['speed', 'Speed', 0, 10, 0.05], ['gravity', 'Gravity', -5, 5, 0.05]] as const).map(([k, label, min, max, step]) => <Row key={k} label={label}><NumberField label={label} value={c[k]} min={min} max={max} step={step} disabled={blocked} on={live(`Change particle ${label.toLowerCase()}`, (d, v: number) => { if (d.kind === 'particles') d[k] = k === 'count' ? Math.round(v) : v; })} /></Row>)}
    </Section>
  );
}
function Camera() {
  const xyz = ['X', 'Y', 'Z'].map((n) => ({ label: n, bare: n }));
  return (
    <Section title="Camera">
      <Prop label="Stands at" path="camera.pos" fallback={[0, 0, 2000]} parts={xyz} /><Prop label="Looks at" path="camera.target" fallback={[0, 0, 0]} parts={xyz} />
      <Prop label="Lens angle" path="camera.fov" fallback={35} parts={[{ label: 'Lens angle', min: 5, max: 120, step: 0.5, unit: '°' }]} /><Prop label="Roll" path="camera.roll" fallback={0} parts={[{ label: 'Roll', step: 0.5, unit: '°' }]} />
      <Prop label="Blur strength" path="camera.aperture" fallback={0} parts={[{ label: 'Blur strength', min: 0, max: 100, step: 0.1 }]} /><Prop label="Focus" path="camera.focus" fallback={2000} parts={[{ label: 'Focus', min: 1, max: 20000 }]} />
    </Section>
  );
}
