import { describe, expect, it } from 'vitest';
import type { Evidence } from '@cut/core';
import { factsFrom, givesAway, guardLine, quantities } from '../src/facts.ts';

const ev = (claim: string, o: Partial<Evidence> = {}): Evidence => ({ id: claim.slice(0, 8), studio: 'website', kind: 'state', roles: [], claim, basis: 'observed', source: {}, strength: 0.8, context: [], data: {}, ...o });
const ONE = factsFrom([
  ev('Six friends are listed: Ana, Ben, Priya, Tom, Yuki and Omar.'),
  ev('The calendar offers 8 possible weekends.'),
  ev('Tapping a person removes the weekends they cannot make.', { kind: 'interaction' }),
  ev('After all six people are selected, only one weekend remains: June 14.', { roles: ['payoff'] }),
]);
const ZERO = factsFrom([
  ev('Six friends are listed: Ana, Ben, Priya, Tom, Yuki and Omar.'),
  ev('The calendar offers 8 possible weekends.'),
  ev('After five people, 3 weekends remain.'),
  ev('After all six people are selected, 0 weekends remain.', { roles: ['payoff'] }),
]);
const HUM = factsFrom([
  ev('There is a loud hum in the recording.', { studio: 'footage', kind: 'sound', roles: ['problem'] }),
  ev('Swapping the battery did not work; the hum is still there.', { studio: 'footage', roles: ['failure'] }),
  ev('After the cable is moved, the hum is gone.', { studio: 'footage', roles: ['payoff'] }),
  ev('The speaker says the cable was next to the power supply.', { studio: 'footage', basis: 'quoted', source: { quote: 'I had the cable right next to the power supply the whole time' } }),
]);
const ok = (l: string, f: string[]) => expect(guardLine(l, f), l).toEqual({ ok: true, problems: [] });
const no = (l: string, f: string[], why?: RegExp) => { const r = guardLine(l, f); expect(r.ok, l).toBe(false); if (why) expect(r.problems.join(' ')).toMatch(why); };

describe('quantities', () => {
  it('reads digits and words with their noun', () => {
    expect(quantities('Six friends, eight weekends').map((q) => [q.value, q.nouns[0]])).toEqual([[6, 'person'], [8, 'date']]);
    expect(quantities('two hundred and six people')[0].value).toBe(206);
    expect(quantities('$1,299 or 40% off, 3x faster at 3:30 pm').map((q) => [q.value, q.unit])).toEqual([[1299, '$'], [40, '%'], [3, 'x'], [930, 'clock']]);
  });
  it('does not count a pronoun', () => {
    for (const s of ["When you're the only one planning the trip", 'No one answers', 'This one is mine', 'You know the one.', 'One of those days']) expect(quantities(s), s).toEqual([]);
    expect(quantities('Only one date survives')[0].value).toBe(1);
  });
});

describe('guardLine with one result', () => {
  it('accepts lines the evidence supports', () => {
    for (const l of ['Six friends. Eight weekends. Can we even go?', 'Only one weekend works for everyone.', "Okay, who's booking it?", "When you're the only one planning the group trip.", 'Tap the last person and one date is left.', 'June 14. That’s the one.', 'Can six people agree on one weekend?', 'Priya picks last.']) ok(l, ONE);
  });
  it('rejects wrong numbers, however they are written', () => {
    no('Seven friends. Eight weekends.', ONE, /Six friends|does not match/);
    no('Eight friends, six weekends.', ONE);
    no('Two weekends survive.', ONE);
    no('Want to save 3 hours of planning?', ONE, /3 hours/);
    no('90% of group trips never happen.', ONE);
    no('Did you know it takes 47 messages to pick a date?', ONE);
  });
  it('rejects a failed outcome when there is a result', () => { no('No weekend works.', ONE, /source shows a result/); });
  it('rejects invented names, days, praise, prices and speed', () => {
    no('Sarah ruins every plan.', ONE, /Sarah/);
    no('Everyone is free on March 3.', ONE);
    no('The easiest way to plan a trip.', ONE, /easiest/);
    no('The best app for group trips.', ONE);
    no('It’s free to use.', ONE, /price/);
    no('Pick a date in seconds.', ONE, /speed/);
    no('Loved by thousands of teams.', ONE);
    no('Why is this the fastest planner?', ONE, /fastest/);
    no('No sign-up needed.', ONE, /sign-up/);
  });
});

describe('guardLine with no result', () => {
  it('stops every way of claiming success', () => {
    for (const l of ['Only one weekend works.', 'One date left.', "Okay, who's booking it?", 'It’s a date.', 'We have a winner.', 'So which one is the winner?', 'Why does only one date work?', 'A single weekend survives.', 'And it works for all six.']) no(l, ZERO);
  });
  it('lets the honest version through', () => {
    for (const l of ['Six friends. Eight weekends. Zero that work.', 'No weekend works.', 'Can six friends find one weekend?', 'None of the weekends work.', 'Not one works.', 'No shared date for everyone.', 'Not a single weekend works.', 'Three weekends left, then the last person taps.']) ok(l, ZERO);
  });
});

describe('guardLine with a result told in words', () => {
  // No zero is written anywhere here, and the line still says exactly what was shown.
  const WORDS = ['It shows five guests and seven dishes.', 'Result: Choosing all five guests leaves none of the seven dishes.', 'Said: “Nothing suits everyone”'];
  it('accepts “not one” for “none of the seven”, and no other count', () => {
    ok('Seven dishes. Not one works.', WORDS);
    no('Zero guests.', WORDS, /guests/); no('One dish works.', WORDS, /./); no('Not one works.', ['It shows five guests and seven dishes.', 'Result: Choosing all five guests leaves one of the seven dishes: Ramen.'], /./);
  });
});

describe('givesAway', () => {
  it('knows a spoiler from a question', () => {
    expect(givesAway('Noise starts loud. Not the battery. The cable.', HUM.slice(0, 3))).toBe(true); expect(givesAway('One weekend works for all six.', ONE)).toBe(true);
    expect(givesAway('Hear that hum? It is not the battery.', HUM)).toBe(false); expect(givesAway('Six friends. Eight weekends. Can we even go?', ONE)).toBe(false);
  });
});

describe('guardLine on comparisons', () => {
  const PACKS = factsFrom([ev('The 12-pack costs $18.00, which is $1.50 each.'), ev('The 6-pack is cheaper per item: $1.25 each.', { roles: ['payoff'] })]);
  it('keeps the comparison on the right side', () => {
    ok('The 6-pack is cheaper per item.', PACKS); ok('Twelve for $18.00.', PACKS);
    no('The 12-pack is cheaper.', PACKS, /does not say “cheaper”/); no('A faster way to shop.', PACKS, /faster/); no('Save $5 on every pack.', PACKS);
  });
});

describe('guardLine on footage', () => {
  it('keeps failure and fix in their places', () => {
    ok('The battery did not work.', HUM); ok('Moved the cable. Hum gone.', HUM); ok('It was the cable the whole time.', HUM);
    no('The battery fixed it in 2 minutes.', HUM);
  });
  it('does not promote the site’s own claims', () => {
    const facts = factsFrom([ev('Setup takes 5 minutes.', { basis: 'attributed' }), ev('The fastest invoicing tool.', { basis: 'attributed' })]);
    no('Set up in 5 minutes.', facts, /only the site’s own claim/);
    ok('They say setup takes 5 minutes.', facts);
    no('The fastest invoicing tool.', facts, /own claim/);
  });
});
