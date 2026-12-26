/** The audience graph above the ruler. This file and everything it brings along is fetched only when a timeline is on screen. */
import { RetentionLane } from '../../insights/RetentionLane.tsx';
import { recordsOfCut, useInsightsData } from '../../insights/state.ts';
import { useIssues } from '../../insights/useEdit.ts';
import { useProject } from '../../state/project.ts';
import { player } from '../engine/player.ts';
import { useEd, useEditor } from '../state.ts';

/** Guesses alone are not worth a quarter of the timeline, so the lane begins folded until there is a measured graph or somebody opens it. */
function startFolded(measured: boolean): void { try { if (!measured && localStorage.getItem('cut.retention') === null) localStorage.setItem('cut.retention', JSON.stringify({ open: false, guesses: true })); } catch { /* private window */ } }

export default function Retention({ seqId, width }: { seqId: string; width: number }) {
  const project = useProject((s) => s.payload?.project ?? null), cut = project?.cuts.find((c) => c.sequenceId === seqId), { data } = useInsightsData(), { scale, left } = useEd('scale', 'left');
  const issues = useIssues(project, seqId, cut), measured = recordsOfCut(data, cut?.id).some((r) => r.curves.length > 0), other = useEditor((s) => !!s.shown || !!s.compare);
  // A suggestion or another version has not been watched by anybody, so there is nothing true to draw over it.
  if (!width || other || (!measured && !issues.length)) return null;
  startFolded(measured);
  return <div className="tl-lane"><RetentionLane sequenceId={seqId} pxPerFrame={scale} scrollLeft={left * scale} width={width} onSeek={(f) => { player().pause(); player().seek(f); }} onReplay={(from, to) => { player().seek(from); void player().play(1, to); }} /></div>;
}
