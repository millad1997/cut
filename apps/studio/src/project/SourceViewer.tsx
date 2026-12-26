import type { Asset, Project } from '@cut/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { clock } from '../lib/format.ts';
import { cx, Dialog, Note } from '../ui/index.tsx';
import { assetFacts } from './model.ts';

/** Plays one original with its transcript; choosing a sentence jumps to it. */
export function SourceViewer({ project, asset, at, onClose }: { project: Project; asset: Asset; at: number; onClose(): void }) {
  const media = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(at);
  const [failed, setFailed] = useState(false);
  const transcript = asset.transcriptId ? project.transcripts[asset.transcriptId] : undefined;
  const src = asset.derived.proxy ? url.file(project.id, asset.derived.proxy) : url.original(project.id, asset.id);
  const current = useMemo(() => transcript?.sentences.findLastIndex((s) => s.t0 <= now + 0.05) ?? -1, [transcript, now]);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.children[current]?.scrollIntoView({ block: 'nearest' }); }, [current]);
  const start = () => { if (media.current) media.current.currentTime = at; };
  const jump = (t: number) => { const m = media.current; if (m) { m.currentTime = t; void m.play().catch(() => {}); } };

  return (
    <Dialog title={asset.name} width={transcript ? 1040 : 760} onClose={onClose} head={<span className="mono quiet">{assetFacts(asset)}</span>}>
      <div className={cx('viewer', transcript && 'with-words')}>
        <div className="viewer-picture">
          {asset.kind === 'image' ? <img src={url.original(project.id, asset.id)} alt={asset.name} />
            : asset.kind === 'audio' ? <audio ref={media as never} src={src} controls onLoadedMetadata={start} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onError={() => setFailed(true)} />
              : <video ref={media} src={src} controls playsInline onLoadedMetadata={start} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onError={() => setFailed(true)} />}
          {failed && <Note tone="warn">{asset.derived.proxy ? 'This file could not be played.' : 'This browser cannot play the original format. A preview copy is being made; try again when the clip is ready.'}</Note>}
        </div>
        {transcript && (
          <ol className="viewer-words" ref={list} aria-label="Transcript">
            {transcript.sentences.map((s, i) => (
              <li key={s.id}><button type="button" className={cx(i === current && 'on')} onClick={() => jump(s.t0)}><span className="mono">{clock(s.t0)}</span><span>{s.speaker && Object.keys(transcript.speakers).length > 1 && <b>{transcript.speakers[s.speaker]?.label ?? s.speaker} </b>}{s.text}</span></button></li>
            ))}
          </ol>
        )}
      </div>
    </Dialog>
  );
}
