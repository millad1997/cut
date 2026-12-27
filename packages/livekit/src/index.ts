/**
 * CUT Live: checkpoints in a film where the viewer gets the real product. This entry is for Node; the player uses
 * `manifest.ts` and `protocol.ts`, which also run in a browser.
 */
export * from './manifest.ts';
export { choicesOf, describeCheckpoint, LiveError, nextAction, stepsUntil, suggestCheckpoints, type DescribeOptions, type Suggestion } from './checkpoint.ts';
export { pagesAt, type Shown } from './pages.ts';
export { compareMarks, FrameTalk, PROTOCOL, reachState, type Notice, type Reached, type Wire } from './protocol.ts';
export { admitAgent, demoUrl, DemoProxy, isOwnSite, isThisComputer, probeDemo, refusesFrame, type DemoSite, type Probe } from './proxy.ts';
export { compareShots, likeness, planes, verdictOf, type Likeness } from './compare.ts';
export { checkDemo, type CheckResult } from './verify.ts';
export { planGuided } from './guided.ts';
export { buildLive, LiveRecord, type BuildOptions, type PlannedCheckpoint } from './build.ts';
export { DemoHost } from './host.ts';
