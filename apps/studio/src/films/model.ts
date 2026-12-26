/** Read-only questions about films. No React and no network, so they are easy to test. */
import type { Project, Sequence } from '@cut/core';
import type { FilmKind, FilmRequest } from '../api.ts';
import type { Result } from '../project/model.ts';

export type Shape = '16:9' | '9:16' | '1:1' | '4:5';
const HD: Record<Shape, [number, number]> = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350] };
export const SHAPES = Object.keys(HD) as Shape[];
export const sizeOf = (shape: Shape, detail: 'hd' | '4k'): FilmRequest['size'] => { const [width, height] = HD[shape], k = detail === '4k' ? 2 : 1; return { width: width * k, height: height * k }; };

export interface KindInfo { id: FilmKind; label: string; blurb: string; /** Lengths to choose from, in seconds. The first is the usual one. */ lengths: { label: string; value: [number, number] }[] }
export const KINDS: KindInfo[] = [
  { id: 'launch', label: 'Launch film', blurb: 'Shows the problem, the work and the answer, with a camera that moves through the page.', lengths: [{ label: 'Usual, 26–34 s', value: [26, 34] }, { label: 'Short, 20–25 s', value: [20, 25] }, { label: 'Long, 35–45 s', value: [35, 45] }] },
  { id: 'teaser', label: 'Teaser', blurb: 'The situation and the deciding moment, without the steps between.', lengths: [{ label: 'Usual, 12–17 s', value: [12, 17] }, { label: 'Short, 8–12 s', value: [8, 12] }] },
  { id: 'hero-loop', label: 'Hero loop', blurb: 'One slow move for the top of a page. It ends where it starts, so it never seems to restart.', lengths: [{ label: 'Usual, 7–9 s', value: [7, 9] }, { label: 'Short, 6–7 s', value: [6, 7] }, { label: 'Long, 9–10 s', value: [9, 10] }] },
  { id: 'stills', label: 'Campaign stills', blurb: 'Pictures only: composed scenes in three shapes for posts, headers and stores.', lengths: [] },
];

/** Films and longer pieces are shown wide in a section of their own; everything else is a cut for a phone. */
export const isFilm = (r: Pick<Result, 'cut' | 'sequence'>): boolean => r.sequence.role === 'film' || r.sequence.role === 'master' || r.cut.ideaId.startsWith('film:');

export interface StillPicture { sequence: Sequence; frame: number; label: string }
/** Stills carry a mark on the frame that is the picture, put there when they were composed. */
export const stillsOf = (p: Project): StillPicture[] => Object.values(p.sequences).flatMap((sequence) => { const m = sequence.markers.find((x) => x.data?.still === true); return m ? [{ sequence, frame: m.frame, label: m.label }] : []; });
/** One group per picture, its shapes side by side: the widest first. */
export function groupStills(list: StillPicture[]): { label: string; shapes: StillPicture[] }[] {
  const by = new Map<string, StillPicture[]>();
  for (const s of list) by.set(s.label, [...(by.get(s.label) ?? []), s]);
  return [...by].map(([label, shapes]) => ({ label, shapes: shapes.sort((a, b) => b.sequence.width / b.sequence.height - a.sequence.width / a.sequence.height) }));
}
