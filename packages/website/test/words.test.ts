import { describe, expect, it } from 'vitest';
import { countedNouns, countOf, listWords, nounFor, plural, singular, statedCount } from '../src/words.ts';

const dishes = { many: 'dishes', one: 'dish', from: 'label' as const, sure: true };

describe('nouns', () => {
  it('moves between one and many', () => {
    for (const [one, many] of [['dish', 'dishes'], ['person', 'people'], ['city', 'cities'], ['weekend', 'weekends'], ['movie', 'movies'], ['box', 'boxes'], ['child', 'children']]) {
      expect(singular(many), many).toBe(one);
      expect(plural(one), one).toBe(many);
    }
  });
  it('finds what a page counts by itself', () => {
    expect(countedNouns(['Five guests. Seven dishes.', 'All 7 possible dates are open'])).toEqual([{ n: 5, noun: 'guests' }, { n: 7, noun: 'dishes' }, { n: 7, noun: 'dates' }]);
    expect(countedNouns(['Ready in 5 minutes', 'It works'])).toEqual([]);
  });
  it('prefers the page\'s own count and says so', () => {
    expect(nounFor({ count: 6, label: 'Who is coming?', hints: ['chips'], names: ['Maya', 'Theo', 'Sam'], texts: ['Six friends, eight weekends.'] })).toMatchObject({ many: 'friends', one: 'friend', from: 'page-count', sure: true });
  });
  it('uses a label that is a plain noun', () => {
    expect(nounFor({ count: 4, label: 'Players', hints: [], names: [], texts: [] })).toMatchObject({ many: 'players', from: 'label', sure: true });
    expect(nounFor({ count: 4, label: 'Who is coming?', hints: [], names: ['A', 'B', 'C'], texts: [] })).toBeNull();
  });
  it('uses a word every item repeats', () => {
    expect(nounFor({ count: 3, label: '', hints: [], names: ['Weekend 1', 'Weekend 2', 'Weekend 3'], texts: [] })?.many).toBe('weekends');
  });
  it('marks a word that only the markup suggests as unsure, and ignores one the page never says', () => {
    expect(nounFor({ count: 3, label: '', hints: ['walks'], names: ['a', 'b', 'c'], texts: ['Pick a walk'] })?.sure).toBe(false);
    expect(nounFor({ count: 3, label: '', hints: ['widgets'], names: ['a', 'b', 'c'], texts: ['Hello'] })).toBeNull();
  });
  it('does not guess between two equally likely words', () => {
    expect(nounFor({ count: 5, label: '', hints: [], names: [], texts: ['5 guests', '5 chairs'] })?.sure).toBe(false);
  });
});

describe('stated counts', () => {
  it.each([['Only 1 dish works: Ramen', 1], ['No dish works for everyone.', 0], ['3 dishes still work', 3], ['There are two possible dishes', 2], ['3 of 7 left', 3], ['A single dish is left', 1], ['Nothing fits', 0]])('%s → %s', (t, n) => expect(statedCount(t, dishes)).toBe(n));
  it.each(['Nobody ticked yet.', 'Tacos it is', 'Ready at 7 pm'])('%s says no number of dishes', (t) => expect(statedCount(t, dishes)).toBeNull());
});

it('writes lists and counts', () => {
  expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
  expect(listWords(['a', 'b', 'c', 'd', 'e'], 3)).toBe('a, b, c and 2 more');
  expect(countOf(1, dishes)).toBe('1 dish');
  expect(countOf(0, dishes)).toBe('0 dishes');
});
