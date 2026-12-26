import { describe, expect, it } from 'vitest';
import { readLines, wantsOut } from '../src/lines.ts';
import { script } from './helpers.ts';

describe('what somebody asks to keep out of the film', () => {
  it.each([
    'Please leave that out.', 'Can you leave that out?', 'Leave that out, please.', 'Actually, leave that out.', "Let's leave that out.", 'You can leave that out.', "We'll just leave this out.", 'Leave it out.', 'Leave me out of it.',
    'He owes me money, so please leave that out.', "That was my sister's idea, can you cut that bit out?", 'Could we cut this out?', 'Take that part out.', 'Can you take it out later?', 'Keep that out of the episode.', 'Take it out of the final cut.', 'Maybe edit that out.',
    'If you could leave that out, I would be happy.', 'Would you mind leaving that out?', "I'd rather you left that out.", "I'd like that part left out.", 'I want that kept out of the video.', 'That should stay out.', 'That has to be cut out before it goes online.', 'No wait, leave that out, my boss will hear it.',
    "Please don't use my name.", "Can we not mention the company?", "Please don't put that in the video.", "Don't use that part.", 'This is off the record.', 'Between us, he never paid.', 'That stays between us.', 'Strike that.', 'Just between you and me, it was broken.', 'Can you stop recording?', 'This is not for the camera.',
  ])('%s', (s) => expect(wantsOut(s)).toBe(true));

  it.each([
    'What is left if I take it out?', 'What happens if you leave it out?', 'What do we have if we leave that out?', 'If you leave that out, the bread goes flat.', 'When I take it out, it rattles.', 'So I take it out and look at it.', 'Then you take it out of the oven.', 'Take it out of the oven.', 'Take that out of the box first.',
    'Take it out slowly.', 'Then you can take it out.', 'Keep it out of the sun.', 'Leave it out overnight.', 'You can leave it out for a week.', 'Leave this out on the counter until it is soft.', "Don't leave that out, it is the best part.", 'Never leave it out.', 'Why did they leave that out?', 'Did you leave that out on purpose?', 'Most recipes leave that out.',
    'I always leave it out.', 'They cut it out.', 'How do you take it out?', 'Can I take it out now?', 'Should I leave this out?', 'Once it is dry you can take it out.', 'He told me to cut it out.', 'You have to take it out to see it.',
    "Let's not put the lid on yet.", 'Can we not use butter?', 'There was a long silence between us.', 'The difference between the two of us is ten years.', 'Strike that with the small hammer.', 'I had to stop recording because it rained.', 'If you do not use this part, the pump leaks.', 'This stays here, and the ring goes on top.',
  ])('%s is about something else', (s) => expect(wantsOut(s)).toBe(false));

  it('takes only the request, with what led to it, out of a transcript', () => {
    const l = readLines(script('a', [['s1', 'What is left if I take it out?'], ['s2', 'Nothing holds the wheel then.'], ['s2', 'Please leave that out.', 2]]));
    expect(l.map((x) => x.off?.kind)).toEqual([undefined, undefined, 'asked']);
  });
});
