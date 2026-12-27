/** Moves subtitles up and down on the picture. They normally share one height, so all of them move unless one is singled out. */
import { isPlatform, PLATFORMS, safeArea, type CaptionClip, type Project, type Sequence, type Track } from '@cut/core';
import { clipBounds, defaultCaptionArea } from '@cut/renderer';
import { useState, type PointerEvent } from 'react';
import { onClip } from '../commands.ts';
import { player } from '../engine/player.ts';
import { lockReason, onTimeline } from '../logic/timeline.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, finishPreview, preview, useEditor } from '../state.ts';
import { pickAt } from './pick.ts';

export function CaptionHandle({ p, seq, track, c, k, frame }: { p: Project; seq: Sequence; track: Track; c: CaptionClip; k: number; frame: number }) {
  const rect = clipBounds(p, seq.id, c.id, frame, player().host), [held, setHeld] = useState<{ one: boolean; line: number | null } | null>(null);
  if (!rect) return null;
  const [x, y, w, h] = rect, usual = defaultCaptionArea(seq.width, seq.height).y, own = c.y !== undefined, now = c.y ?? track.captionY ?? usual, blocked = lockReason(seq, track, c, 'words');
  const dest = p.cuts.find((q) => q.sequenceId === seq.id)?.destination ?? 'other', safe = safeArea(dest, seq.width, seq.height), out = y < safe.y || y + h > safe.y + safe.h;
  const move = (e: PointerEvent<Element>) => {
    let one = own;
    follow(e, {
      cursor: 'ns-resize',
      move(_dx, dy, m) {
        one = own || m.altKey;
        let v = now + dy / k, line: number | null = null;
        if (useEditor.getState().snapping) for (const at of [usual, seq.height / 2, safe.y + h / 2, safe.y + safe.h - h / 2]) if (Math.abs(v - at) * k < 6) { v = at; line = at; }
        v = Math.round(Math.max(h / 2, Math.min(seq.height - h / 2, v)));
        setHeld({ one, line });
        preview(one ? onClip(c.id, 'words', (d) => { if (d.kind === 'caption') d.y = v; }) : onTimeline(seq.id, (s) => { const t = s.tracks.find((q) => q.id === track.id)!; if (t.locked) throw new Error(`Track “${t.name}” is locked. Unlock it first.`); t.captionY = v; }));
      },
      end(moved, keep, last) { setHeld(null); if (moved && keep) finishPreview(one ? 'Move subtitle' : 'Move subtitles'); else { cancelPreview(); if (!moved && last) pickAt(last.clientX, last.clientY); } },
    });
  };
  const covered = out && isPlatform(dest) ? `${PLATFORMS[dest].name} may cover this part` : null;
  return (
    <>
      {held?.line !== null && held && <i className="guide-line h" style={{ top: held.line * k }} />}
      <div className={blocked ? 'handles cue-box is-blocked' : 'handles cue-box'} title={blocked ?? undefined} style={{ left: x * k, top: y * k, width: w * k, height: h * k }} data-handle="caption" onPointerDown={blocked ? undefined : move} />
      {!blocked && <span className={covered ? 'cue-note warn' : 'cue-note'} style={{ left: (x + w / 2) * k, top: (y + h) * k + 8 }}>{covered ?? (held ? (held.one ? 'This subtitle only' : `Every subtitle on “${track.name}”`) : own ? 'Moves this subtitle only' : 'Moves every subtitle. Alt: only this one')}</span>}
    </>
  );
}
