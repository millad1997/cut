/** What a post should say about how it was made. Worked out from what is heard now, so an edit, a recording or another opening changes it by itself. */
import { flattenAudio } from './flatten.ts';
import type { Cut, PostCopy, Project } from './schema.ts';

/** Whether a computer-made voice is heard in this timeline as it stands: only the opening that is switched on counts. */
export const hearsNarrator = (p: Project, sequenceId: string): boolean => !!p.sequences[sequenceId] && flattenAudio(p, sequenceId).some(({ clip }) => clip.kind === 'audio' && p.assets[clip.assetId]?.origin === 'narration');

/** Projects made earlier carry this sentence as text, whatever is heard. It is worked out now, and half of it was never meant for viewers. */
const STORED = /The narration is a computer-generated voice\. Turn on the platform[’']s AI label if its rules ask for it\.\s*/g;
/** What the person wrote themselves. */
export const ownDisclosure = (post: Pick<PostCopy, 'disclosure'>): string => (post.disclosure ?? '').replace(STORED, '').trim();

const NAMES_IT = /\b(?:AI|computer|synthetic)\b[^.]*\bvoice|\bvoice[^.]*\b(?:AI|computer|synthetic)\b/i;
export interface Disclosure { /** For viewers. It goes with the caption. */ text: string; /** For whoever posts it. Never part of what is copied. */ reminder: string }
export function disclosureOf(p: Project, cut: Pick<Cut, 'post' | 'sequenceId'>, sequenceId = cut.sequenceId): Disclosure {
  const own = ownDisclosure(cut.post), heard = hearsNarrator(p, sequenceId), voice = heard && !NAMES_IT.test(own) ? 'Voice: computer-generated.' : '';
  return { text: [voice && own && !/[.!?]$/.test(own) ? `${own}.` : own, voice].filter(Boolean).join(' '), reminder: heard ? 'This cut uses a computer voice. Turn on the app’s AI label if its rules ask for it.' : '' };
}
