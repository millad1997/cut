/** Seeing: where things move, which takes match, faces and text. Everything here works on this computer and says what it skipped. */
export { scanVision, GRID_LONG, type Box, type Look, type ScanOptions, type VisionScan } from './scan.ts';
export { watchPicture, type Pieces, type Watched, type WatchOptions } from './watch.ts';
export { activity, cellsIn, energyIn, motionSpans, movers, pathOf, percentile, union, type MotionSpan, type Mover } from './motion.ts';
export { background, bestStills, changes, lookAt, newMovement, sameSetup } from './compare.ts';
export { findFaces, type Face, type FaceTrack } from './faces.ts';
export { readText, type SeenText, type TextTrack } from './text.ts';
export { firstMove, whenItMoves } from './moment.ts';
