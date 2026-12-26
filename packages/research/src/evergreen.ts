/** The five lasting hypotheses from the brief, with what each linked study does and does not show. They are tests, not rules. */
import type { Archetype, ResearchSnapshot } from '@cut/core';

type Evergreen = ResearchSnapshot['evergreen'][number];
export const EVERGREEN: Evergreen[] = [
  { id: 'eg-recognition', principle: 'Recognition. Open on one viewer’s specific situation, and test it against a general introduction.',
    basis: 'Shows: in three studies people were more willing to share content they expected their own circle to see the way they do. Does not show: that a hook about a shared predicament raises views, or anything about TikTok, Reels or Shorts.', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12215788/' },
  { id: 'eg-curiosity', principle: 'Curiosity with a fair answer. Leave one interesting detail open and answer it on screen, and test it against showing the answer at once.',
    basis: 'Shows: across 8,977 headline experiments, being more specific helped vague headlines and hurt headlines that were already very specific. Does not show: anything about video. It measured clicks on headlines.', url: 'https://pubmed.ncbi.nlm.nih.gov/39762307/' },
  { id: 'eg-emotion', principle: 'Earned emotion. Build to one genuine moment of relief, surprise or delight, and test it against a list of features.',
    basis: 'Shows: New York Times articles that stirred strong, active emotions were emailed more often than ones that stirred quiet emotions. Does not show: that emotion added in the edit works, or that the pattern holds for short video.', url: 'https://journals.sagepub.com/doi/10.1509/JMR.10.0353' },
  { id: 'eg-useful', principle: 'Usefulness before branding. Let the tool solve a visible problem before the product name gets a long treatment.',
    basis: 'Shows: in a study of YouTube ads from large brands, a prominent brand went with less sharing and strong emotion with more. Does not show: cause and effect for a small product or an unpaid post.', url: 'https://www.ama.org/2019/06/07/the-hidden-secrets-of-creating-a-viral-youtube-ad/' },
  { id: 'eg-clarity', principle: 'One subject per beat. Use simpler frames, and cut when the viewer needs new information.',
    basis: 'Shows: eye tracking on 42 public service videos found that viewers looked at the same place more in short, simple scenes and less in complex ones. Does not show: an ideal number of seconds between cuts, or an effect on views.', url: 'https://link.springer.com/article/10.1007/s11747-025-01137-x' },
  { id: 'eg-payoff', principle: 'Pay off the promise. Tie each promise to the exact frame, line or action that fulfils it, and test a clean ending against a natural loop.',
    basis: 'This is an editing principle from the brief with no study linked to it. Compare your own posts to find out whether it holds.', url: null },
];
const FOR: Record<Archetype, string> = {
  recognition: 'eg-recognition', anecdote: 'eg-recognition', founder: 'eg-recognition', 'question-answer': 'eg-curiosity', disagreement: 'eg-curiosity', discovery: 'eg-curiosity', reaction: 'eg-emotion', funny: 'eg-emotion', moment: 'eg-emotion',
  tutorial: 'eg-useful', demonstration: 'eg-useful', comparison: 'eg-clarity', challenge: 'eg-payoff', 'attempt-outcome': 'eg-payoff', 'outcome-first': 'eg-payoff', evergreen: 'eg-clarity',
};
export const evergreenFor = (a: Archetype): Evergreen => EVERGREEN.find((e) => e.id === FOR[a]) ?? EVERGREEN[0];
