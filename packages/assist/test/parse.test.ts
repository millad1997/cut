import { describe, expect, it } from 'vitest';
import { parseRequest } from '../src/parse.ts';

const p = (s: string) => parseRequest(s);
describe('reading requests', () => {
  it('handles the three requests from the brief', () => {
    expect(p('Put the payoff first and leave the next ten seconds alone')).toEqual({ intents: [{ do: 'payoff-first' }], constraints: { protect: { from: 'after-opening', seconds: 10 } }, leftover: [] });
    expect(p('Make the website feel more expensive without slowing it down')).toEqual({ intents: [{ do: 'look', look: 'premium-minimal' }], constraints: { keepTiming: true }, leftover: [] });
    expect(p('Keep her pause before the punchline, lose the other dead air')).toEqual({ intents: [{ do: 'dead-air', keepPauseBefore: 'last' }], constraints: {}, leftover: [] });
  });
  it('reads several things at once', () => {
    expect(p('Make the captions bigger, turn the music down and hold the ending two seconds longer').intents).toEqual([{ do: 'hold', where: 'end', seconds: 2 }, { do: 'captions', size: 1.2 }, { do: 'level', bus: 'music', db: -4 }]);
    expect(p('No sound effects. Cut it to 15 seconds.').intents).toEqual([{ do: 'length', seconds: 15 }, { do: 'level', bus: 'sfx', db: 'off' }]);
  });
  it('keeps quoted text exactly', () => {
    expect(p('Change "Can we even go?" to "Can we go or not?"').intents).toEqual([{ do: 'replace-text', from: 'Can we even go?', to: 'Can we go or not?' }]);
    expect(p('Remove the part where she says "forty dollars"').intents).toEqual([{ do: 'remove-line', quote: 'forty dollars' }]);
  });
  it('reads everyday wording without asking a model about the small words', () => {
    expect(p('Could you swap to the second opening and turn the music down a bit please')).toMatchObject({ intents: [{ do: 'opening', pick: 2 }, { do: 'level', bus: 'music', db: -4 }], leftover: [] });
    expect(p('Make the hook say "Wrong wedding"')).toEqual({ intents: [{ do: 'hook-text', to: 'Wrong wedding' }], constraints: {}, leftover: [] });
    expect(p('Change the headline to “Six friends, one date”').intents).toEqual([{ do: 'hook-text', to: 'Six friends, one date' }]);
    expect(p('Make it a bit punchier')).toEqual({ intents: [{ do: 'dead-air' }], constraints: {}, leftover: [] });
    expect(p('Keep the pause before the punchline and tighten it up')).toEqual({ intents: [{ do: 'dead-air', keepPauseBefore: 'last' }], constraints: {}, leftover: [] });
  });
  it('admits what it does not understand', () => {
    const r = p('Make the captions bigger and add a dancing cat');
    expect(r.intents).toEqual([{ do: 'captions', size: 1.2 }]);
    expect(r.leftover.join()).toContain('dancing cat');
    expect(p('what do you think?').intents).toEqual([]);
  });
});
