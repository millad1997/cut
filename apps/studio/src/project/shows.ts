/** Clips in which nobody speaks: CUT sees what moves in them, and one sentence from their owner says what it is for. */
import type { Project } from '@cut/core';
import { importedAssets } from './model.ts';

/** Whether to ask what the clips show. `null` while somebody speaks in them, while CUT is still studying them, or when it could not listen. */
export function showsQuestion(p: Project): 'open' | 'later' | 'answered' | null {
  const clips = importedAssets(p).filter((a) => !a.offline && a.kind !== 'image'), said = (id?: string) => (id ? p.transcripts[id]?.words.length ?? 0 : 0);
  if (!clips.some((a) => a.kind === 'video') || clips.some((a) => !a.derived.analysis || a.meta.unheard || said(a.transcriptId))) return null;
  return p.brief.shows === undefined ? 'open' : p.brief.shows.trim() ? 'answered' : 'later';
}
