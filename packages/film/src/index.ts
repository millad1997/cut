/**
 * @cut/film: cinematic films, loops and stills made from a filmed website.
 *
 *   const plan = await film.plan(ctx, { kind: 'launch' });            // 'launch' | 'hero-loop' | 'teaser'
 *   const { stills, sequences, assets } = await film.thumbnails(ctx);
 *
 * A plan is an ordinary CutPlan: put its sequences, assets and cut into the project and export the cut's sequence.
 * See film.ts for how a film is directed and shots.ts for the shots, which can be used on their own with a Stage.
 */
import { plan } from './film.ts';
import { thumbnails } from './stills.ts';

export const film = { plan, thumbnails };
export { plan, prepare, DEFAULT_SEC, type FilmKind, type FilmOptions, type Prepared } from './film.ts';
export { thumbnails, STILL_SIZES, type Still, type StillSet } from './stills.ts';
export { signpost, aside, skim, work, glide, lean, separate, reveal, sway, playSteps, type Cue, type Shot, type Span } from './shots.ts';
export { shoot, poseAt, stand, holdAll, type Pose } from './camera.ts';
export { Stage, type Plane, type Sign, type SignOptions } from './stage.ts';
export { filmLook, blend, type FilmLook } from './looks.ts';
export { readMaterial, linesFor, spokenOf, FilmError, type Lift, type Lines, type Material, type Spoken, type Step } from './material.ts';
export { takeApart, type Part, type PartRole, type Parts } from './parts.ts';
export { compose, pickBed, type Score } from './score.ts';
