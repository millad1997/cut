/**
 * @cut/reference: learns a look from one to three videos the user supplies, as numbers, and puts it on new or existing cuts.
 * `types.ts`, `stats.ts`, `colour.ts`, `glyphs.ts` and `look.ts` also run in the browser; import them by path there.
 */
export * from './types.ts';
export { learnLook, adjustLook, resetGroup, resolveLook, learnedOf, targetsFrom, nearestLook, describe, disagreements, certaintyOf, pooled, type LearnedLook, type LookChange } from './look.ts';
export { measureReference, type MeasureOptions } from './measure.ts';
export { applyLook, finishPlan, addStyled, dropStyled, storyOf, type ApplyOptions, type Facts, type Styled, type StyledRecord, type Note } from './apply.ts';
export { gatherFacts } from './facts.ts';
export { gradeTowards, toneOf, type Tone } from './colour.ts';
