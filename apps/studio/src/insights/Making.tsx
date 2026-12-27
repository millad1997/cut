/** Making the videos that these pages replay and compare, with their progress and, when one fails, the reason. */
import type { Job, JobStage } from '@cut/core';
import { useState } from 'react';
import { savedQuality } from '../project/MakeBar.tsx';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { ProgressBar } from '../ui/index.tsx';
import { insightsApi } from './api.ts';

export interface Making { job: Job | undefined; busy: boolean; problem: Job['error'] | null; make(cutIds: string[]): Promise<void> }
/** Follows the job that makes this cut's video, whoever started it. */
export function useMaking(projectId: string | undefined, cutId: string | undefined): Making {
  const jobs = useProjectJobs(projectId), [busy, setBusy] = useState(false), [started, setStarted] = useState<string | null>(null);
  const mine = jobs.filter((j) => j.kind === 'insight' && !!cutId && (j.input.cutIds as string[] | undefined)?.includes(cutId)), last = mine.find((j) => j.id === started);
  return {
    job: mine.find(isActive), busy, problem: last?.state === 'failed' ? last.error : null,
    async make(cutIds) {
      setBusy(true);
      try { const job = await insightsApi.makeVersions(projectId!, cutIds, savedQuality()); setStarted(job.id); useJobs.getState().put(job); } catch (e) { toastError(e, 'The video was not started.'); } finally { setBusy(false); }
    },
  };
}
/** Laid over a phone while its video is being made. */
export function MakingCover({ stage }: { stage: JobStage | undefined }) {
  if (!stage || stage.state === 'done' || stage.state === 'failed') return null;
  const running = stage.state === 'running';
  return <div className="phone-wait"><div><p>{running ? 'Making the video' : 'Next in line'}{stage.progress ? <span className="mono"> {Math.round(stage.progress * 100)}%</span> : null}</p><ProgressBar value={running ? stage.progress ?? null : 0} label="Making the video" /></div></div>;
}
