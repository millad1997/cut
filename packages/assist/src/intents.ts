/** The complete list of things a chat request can turn into. The writer may only choose from this list, never edit the project itself. */
export type Bus = 'voice' | 'source' | 'sfx' | 'music';
export type Intent =
  | { do: 'payoff-first' }
  | { do: 'opening'; pick: number | string }
  | { do: 'look'; look: string }
  /** `keepPauseBefore` is a quoted line, 'payoff', or 'last' for the punchline. */
  | { do: 'dead-air'; keepPauseBefore?: string; longerThan?: number }
  | { do: 'length'; seconds: number }
  | { do: 'captions'; size?: number; move?: 'up' | 'down'; show?: boolean; color?: string }
  | { do: 'replace-text'; from: string; to: string }
  /** The headline of the opening that is in use. */
  | { do: 'hook-text'; to: string }
  | { do: 'level'; bus: Bus; db: number | 'off' | 'on' }
  | { do: 'hold'; where: 'end' | 'payoff'; seconds: number }
  | { do: 'remove-line'; quote: string }
  | { do: 'remove-shot'; index: number }
  | { do: 'closer'; where: 'payoff' | 'all'; amount: number }
  | { do: 'lock'; what: 'captions' | 'music' | 'framing' | 'trims' | 'all'; on: boolean };

/** Limits the user attached to the request; checked after the edits and enforced by refusing any that break them. */
export interface Constraints { keepTiming?: boolean; protect?: { from: 'after-opening' | number; seconds: number } }
export interface Parsed { intents: Intent[]; constraints: Constraints; leftover: string[] }

export const INTENT_SCHEMA = {
  type: 'object', required: ['intents'], properties: {
    intents: { type: 'array', maxItems: 5, items: { oneOf: [
      { type: 'object', required: ['do'], properties: { do: { const: 'payoff-first' } } },
      { type: 'object', required: ['do', 'look'], properties: { do: { const: 'look' }, look: { type: 'string' } } },
      { type: 'object', required: ['do'], properties: { do: { const: 'dead-air' }, keepPauseBefore: { type: 'string' } } },
      { type: 'object', required: ['do', 'seconds'], properties: { do: { const: 'length' }, seconds: { type: 'number' } } },
      { type: 'object', required: ['do'], properties: { do: { const: 'captions' }, size: { type: 'number' }, move: { enum: ['up', 'down'] }, show: { type: 'boolean' } } },
      { type: 'object', required: ['do', 'from', 'to'], properties: { do: { const: 'replace-text' }, from: { type: 'string' }, to: { type: 'string' } } },
      { type: 'object', required: ['do', 'to'], properties: { do: { const: 'hook-text' }, to: { type: 'string' } } },
      { type: 'object', required: ['do', 'bus', 'db'], properties: { do: { const: 'level' }, bus: { enum: ['voice', 'source', 'sfx', 'music'] }, db: { type: 'number' } } },
      { type: 'object', required: ['do', 'where', 'seconds'], properties: { do: { const: 'hold' }, where: { enum: ['end', 'payoff'] }, seconds: { type: 'number' } } },
      { type: 'object', required: ['do', 'quote'], properties: { do: { const: 'remove-line' }, quote: { type: 'string' } } },
      { type: 'object', required: ['do', 'where', 'amount'], properties: { do: { const: 'closer' }, where: { enum: ['payoff', 'all'] }, amount: { type: 'number' } } },
    ] } },
  },
} as const;
