/**
 * The dated examples from the brief. They are kept as reported observations and always shown as cached, never as current.
 * CUT did not read these pages; NOTES.md says what a search could and could not confirm about each.
 */
import { Observation } from '@cut/core';
import type { Source } from './types.ts';

export const CHECKED = '2026-12-26T00:00:00.000Z';
/** An example with this limit changes no edit. Reading its page in a run replaces it with what the page really says. */
export const NOT_FOUND = 'This report could not be found again when it was checked, so no edit rests on it.';
const seed = (o: Omit<Observation, 'retrievedAt' | 'sourceId' | 'basis' | 'market' | 'niche' | 'language' | 'sponsorship' | 'metrics' | 'period' | 'creator'> & Partial<Observation>): Observation =>
  Observation.parse({ sourceId: 'examples', retrievedAt: CHECKED, basis: 'reported', market: null, niche: null, language: 'en', sponsorship: 'unknown', period: null, ...o });

export const EXAMPLES: Observation[] = [
  seed({ id: 'ex-familiar', title: 'Openings built on a familiar situation were the most common in Xyla’s product sample', idea: 'Open on a situation the intended viewer recognises.', platform: 'tiktok', url: 'https://www.xyla.ai/hooks/tiktok-trends/', publishedAt: '2026-12-21T00:00:00.000Z', niche: 'product videos',
    attributes: { premise: 'The opening names a familiar situation.' }, metrics: [{ name: 'Share of tracked openings', value: 34, unit: '%' }], quality: 0.4,
    limitations: ['The figure is how often the opening appeared, not how well it performed.', 'Xyla sells tools to online shops and chose the sample.', 'The date of the report was not confirmed.'] }),
  seed({ id: 'ex-constraint', title: 'A recurring grocery challenge in which an app had to solve specific constraints', idea: 'Set a condition, attempt it, and show the real outcome.', platform: 'reels', url: 'https://www.lightreel.ai/blogs/whats-trending-on-instagram', publishedAt: null, period: { from: '2026-12-01', to: '2026-12-26' }, niche: 'consumer apps', creator: 'one creator, not named here',
    attributes: { premise: 'An app has to meet a stated constraint in a shop.', shareReason: 'The viewer waits to see whether it works.' }, quality: 0.3,
    limitations: ['It came from one creator’s series, so it says nothing about wider adoption.', 'Whether the series was sponsored is unknown.', NOT_FOUND] }),
  seed({ id: 'ex-reveal', title: 'A tight crop with text, followed by a wider frame that gives the full picture', idea: 'Start on one detail in a tight crop, then widen to the reveal.', platform: 'reels', url: 'https://later.com/blog/instagram-reels-trends/', publishedAt: '2026-12-25T00:00:00.000Z',
    attributes: { firstFrame: 'A tight crop.', turn: 'A wider frame explains the detail.' }, quality: 0.4, limitations: ['An editor’s pick in a weekly roundup. The number of creators is not given.'] }),
  seed({ id: 'ex-then-now', title: 'Past-to-present comparisons', idea: 'Match an earlier version with the present one.', platform: 'tiktok', url: 'https://later.com/blog/tiktok-trends/', publishedAt: '2026-12-25T00:00:00.000Z',
    attributes: { premise: 'An old picture next to a current one.' }, quality: 0.4, limitations: ['An editor’s pick in a weekly roundup. The number of creators is not given.'] }),
  seed({ id: 'ex-four', title: 'Four-season sequences', idea: 'Show the same subject across four seasons.', platform: 'tiktok', url: 'https://later.com/blog/tiktok-trends/', publishedAt: '2026-12-25T00:00:00.000Z',
    attributes: { premise: 'One person’s looks for spring, summer, autumn and winter in a row.' }, quality: 0.4, limitations: ['An editor’s pick in a weekly roundup. The number of creators is not given.', 'It suits year-end posts, so it may date quickly.'] }),
];
/** Which format each example illustrates, so it does not depend on wording. */
export const EXAMPLE_FORMAT: Record<string, string> = { 'ex-familiar': 'familiar', 'ex-constraint': 'constraint', 'ex-reveal': 'reveal', 'ex-then-now': 'then-now', 'ex-four': 'four-versions' };
export const EXAMPLES_SOURCE: Source = { id: 'examples', name: 'Dated examples', url: null, status: 'cached', retrievedAt: null, covers: '1 December 2026 to 26 December 2026', note: 'A list that came with CUT, dated 26 December 2026, of what Xyla, Lightreel and Later reported. CUT has not opened these pages itself, and they change every week' };
