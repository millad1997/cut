/** The website studio: finds stories in what a site was seen doing or saying, and directs them. See `story/` and `direct/`. */
import type { Studio } from '@cut/core';
import { direct } from './direct/direct.ts';
import { pick, propose } from './story/propose.ts';

export const studio: Studio = { id: 'website', propose, pick, direct };
