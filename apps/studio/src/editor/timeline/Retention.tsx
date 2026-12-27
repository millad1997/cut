/** The audience graph above the ruler. This file and everything it brings along is fetched only when a timeline is on screen. */
import { RetentionLane } from '../../insights/RetentionLane.tsx';
import { recordsOfCut, useInsightsData } from '../../insights/state.ts';
import { useIssues } from '../../insights/useEdit.ts';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useProject } from '../../state/project.ts';
import { player } from '../engine/player.ts';
import { useEd, useEditor } from '../state.ts';
import { useSize } from '../useSize.ts';

export default function Retention({ seqId, width }: { seqId: string; width: number }) {
  const project = useProject((s) => s.payload?.project ?? null), cut = project?.cuts.find((c) => c.sequenceId === seqId), { data } = useInsightsData(), { scale, left } = useEd('scale', 'left');
  const issues = useIssues(project, seqId, cut), posted = recordsOfCut(data, cut?.id, project?.id).length > 0, other = useEditor((s) => !!s.shown || !!s.compare);
  // A suggestion or another version has not been watched by anybody, so there is nothing true to draw over it.
  if (!width || other || (!posted && !issues.length)) return null;
  return <Lane><RetentionLane sequenceId={seqId} pxPerFrame={scale} scrollLeft={left * scale} width={width} onSeek={(f) => { player().pause(); player().seek(f); }} onReplay={(from, to) => { player().seek(from); void player().play(1, to); }} /></Lane>;
}
/** Tells the window how much room the graph takes, so the tracks below it keep theirs. */
function Lane({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), { h } = useSize(ref);
  useLayoutEffect(() => { useEditor.setState({ lane: h }); }, [h]);
  useLayoutEffect(() => () => useEditor.setState({ lane: 0 }), []);
  return <div className="tl-lane" ref={ref}>{children}</div>;
}
