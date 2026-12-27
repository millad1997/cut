/** Long recordings: selects, the full-length master, stories from several recordings, several angles, translated subtitles. `model.ts` and `angles/switch.ts` also run in the browser. */
export * from './model.ts';
export { chaptersOf, nameChapters } from './chapters.ts';
export { findSelects, madeFrom, topicWords } from './selects.ts';
export { applyCleanup, insertMaster, planCleanup, planMaster, removedSeconds, subtitleStyle, subtitleTrack, subtitlesFor, type CleanupResult, type MasterPlan } from './master.ts';
export { describeKept, directSelect, linkToSource, regenerate, storyOf, type ExcerptPlan, type Regenerated } from './excerpt.ts';
export { directTale, planTale, type Tale, type TaleOptions, type TalePlan } from './tale.ts';
export { recordedAt, dateInName, type Recorded } from './when.ts';
export { align, onsetCurve, type Alignment } from './angles/align.ts';
export { findGroups, type FoundGroups } from './angles/group.ts';
export { planShots, replan, switchInput, layShots, type Shot } from './angles/switch.ts';
export { planAngles, reactionsOf } from './angles/master.ts';
export { addTranslation, burnLanguage, checkLine, cuesOf, importTranslation, languageLabel, LANGUAGES, translateCues, translateSequence, type Translated } from './translate.ts';
export { readAll, readFor, type Reading } from './scenes.ts';
