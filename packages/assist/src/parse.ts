import type { Bus, Constraints, Intent, Parsed } from './intents.ts';

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60, half: 0.5, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };
const NUM = String.raw`(\d+(?:\.\d+)?|half|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty-five|forty|sixty)`;
const n = (s: string) => WORDS[s.toLowerCase()] ?? Number(s);
const LOOK_WORDS: [RegExp, string][] = [
  [/\b(more )?(expensive|premium|minimal|elegant|classy|high[- ]end|luxur\w+|refined|polished)\b/, 'premium-minimal'],
  [/\b(editorial|magazine)\b/, 'editorial'], [/\b(documentary|cinematic|serious|raw)\b/, 'documentary'],
  [/\b(creator|casual|native|less polished|like a (person|friend) made it)\b/, 'creator'],
  [/\b(tutorial|how-to|instructional)\b/, 'fast-tutorial'], [/\b(experimental|weird\w*|strange\w*|bold\w*)\b/, 'experimental'], [/\b(warm\w*|handmade|cosy|cozy|friendl\w+)\b/, 'handmade'],
];
const BUS: [RegExp, Bus][] = [[/\b(music|bed|beat|track|song)\b/, 'music'], [/\b(sound effects?|sfx|effects|taps?|clicks?|whooshe?s?)\b/, 'sfx'], [/\b(voice|narrat\w+|voiceover|her|him|them|speech|talking)\b/, 'voice'], [/\b(original (sound|audio)|camera sound|room)\b/, 'source']];
const quoted = (s: string) => /["“'‘]([^"”]+?)["”'’](?=\W|$)/.exec(s)?.[1];

/** Reads the common requests directly. Anything it does not recognise is returned in `leftover`, never silently dropped. */
export function parseRequest(text: string): Parsed {
  const intents: Intent[] = [], leftover: string[] = [], constraints: Constraints = {};
  let src = text.trim().replace(/\s+/g, ' ');
  const take = (re: RegExp): RegExpExecArray | null => { const m = re.exec(src); if (m) src = src.replace(m[0], ' ; '); return m; };

  // Constraints first, so "leave the next ten seconds alone" is not mistaken for an instruction to edit them.
  let m = take(new RegExp(String.raw`(?:and |but |, )?(?:leave|keep|don'?t (?:touch|change)|do not (?:touch|change)) the (?:next|following|first) ${NUM} ?s(?:ec(?:ond)?s?)?(?: (?:alone|as (?:is|it is)|the same|untouched|unchanged))?`, 'i'));
  if (m) constraints.protect = { from: 'after-opening', seconds: n(m[1]) };
  if (take(/(?:,? ?(?:but|and)? ?without (?:slowing (?:it|this|things) down|changing the (?:pace|timing|length)|making it (?:longer|slower)))|(?:,? ?(?:but |and )?keep(?:ing)? the (?:same )?(?:timing|pace|length)(?: the same)?)/i)) constraints.keepTiming = true;

  if (take(/\b(?:put|move|bring|show|start with|open (?:with|on)|lead with|begin with)\b[^;,.]*?\b(?:payoff|result|answer|ending|outcome|reveal)\b(?: (?:first|at the (?:start|beginning|front|top)|up front|to the (?:start|front|beginning)))?/i)) intents.push({ do: 'payoff-first' });
  if ((m = take(/\b(?:use|switch to|try|swap (?:in|to)) (?:the )?(first|second|third|\d)(?:st|nd|rd)? opening\b/i))) intents.push({ do: 'opening', pick: n(m[1]) });

  // A pause to protect travels with the instruction to remove the others.
  const keep = take(/\b(?:keep|leave|hold on to|protect) (?:her|his|their|the|my|that) (?:pause|silence|beat|breath) before (?:the |her |his |their |my )?(["“][^"”]+["”]|punch ?line|payoff|last line|final line|answer|reveal)\b["”]?/i);
  // Pace in general means the same thing here: nothing that is said or shown is sped up.
  const pace = take(/\b(?:make (?:it|this|the (?:cut|video|edit)) (?:feel )?(?:a (?:bit|little) |much )?(?:punchier|snappier|tighter|faster|quicker|pacier)|speed (?:it|this|things) up|pick up the pace|tighten (?:it|this|the (?:cut|edit|pacing))(?: up)?)\b/i);
  if (take(/\b(?:lose|remove|cut|trim|delete|tighten|take out|drop|get rid of) (?:all |out )?(?:the |any )?(?:other |remaining |rest of the )?(?:dead air|silences?|gaps?|long pauses?|pauses|empty (?:bits|space))\b/i) || pace || (keep && /dead air|silence|gaps|pauses/i.test(src))) intents.push({ do: 'dead-air', keepPauseBefore: keep ? quoted(keep[1]) ?? (/payoff|answer|reveal/i.test(keep[1]) ? 'payoff' : 'last') : undefined });
  else if (keep) leftover.push(keep[0].trim());

  if ((m = take(new RegExp(String.raw`\b(?:make it|cut it (?:down )?to|get it (?:down )?to|trim it to|shorten it to|bring it to|keep it under|no longer than)(?: about| around| roughly| under)? ${NUM} ?s(?:ec(?:ond)?s?)?\b(?: long)?`, 'i')))) intents.push({ do: 'length', seconds: n(m[1]) });
  if ((m = take(new RegExp(String.raw`\b(?:hold|keep|leave|linger on|stay on) (?:on )?(?:the )?(last shot|ending|end|end card|final frame|payoff|result|answer)(?: up)?(?: on screen)? (?:for )?(?:another )?${NUM} ?(?:more )?s(?:ec(?:ond)?s?)?(?: (?:longer|more))?`, 'i')))) intents.push({ do: 'hold', where: /payoff|result|answer/i.test(m[1]) ? 'payoff' : 'end', seconds: n(m[2]) });
  else if ((m = take(/\bhold (?:on )?(?:the )?(last shot|ending|end|final frame|payoff|result|answer) (?:a (?:bit|little|touch) )?longer\b/i))) intents.push({ do: 'hold', where: /payoff|result|answer/i.test(m[1]) ? 'payoff' : 'end', seconds: 1 });

  if ((m = take(/\b(?:change|replace|swap|correct|fix)(?: the (?:text|word|words|caption|title|hook|line))? (["“'‘][^"”]+?["”'’]) (?:to|with|for|into) (["“'‘][^"”]+?["”'’])(?=\W|$)/i))) intents.push({ do: 'replace-text', from: m[1].slice(1, -1), to: m[2].slice(1, -1) });
  if ((m = take(/\b(?:make|change|set|turn|have|let) the (?:hook|title|headline|opening (?:line|text)|first (?:line|text))(?: text)? (?:to say|to read|say|read|to be|to|be|into) (["“'‘][^"”]+?["”'’])(?=\W|$)/i))) intents.push({ do: 'hook-text', to: m[1].slice(1, -1).trim() });
  if ((m = take(/\b(?:remove|cut|lose|delete|take out|drop)(?: out)? (?:the (?:part|line|bit|sentence|section) )?(?:where (?:she|he|they|i) says? |that says? )?(["“][^"”]+["”])/i))) intents.push({ do: 'remove-line', quote: quoted(m[1]) ?? m[1].slice(1, -1) });
  if ((m = take(/\b(?:remove|cut|lose|delete|drop) the (first|second|third|fourth|fifth|last) (?:shot|clip)\b/i))) intents.push({ do: 'remove-shot', index: n(m[1]) });

  if ((m = take(/\b(?:make |turn )?(?:the )?(?:captions?|subtitles?)\b(?: a (?:bit|little|touch))? (?:much )?(bigger|larger|smaller|off|on|up|down|higher|lower)\b(?: (?:a (?:bit|little|lot|touch)(?: more)?|slightly|much|some))?|\b(?:move|bring|push|turn|hide|remove|show|add)(?: the)? (?:captions?|subtitles?)(?: (?:a (?:bit|little|touch) )?(up|down|higher|lower|off|on))?\b|\b(bigger|larger|smaller) (?:captions?|subtitles?)\b/i))) {
    const w = (m[1] ?? m[2] ?? m[3] ?? (/hide|remove/i.test(m[0]) ? 'off' : 'on')).toLowerCase();
    intents.push(/bigger|larger/.test(w) ? { do: 'captions', size: 1.2 } : w === 'smaller' ? { do: 'captions', size: 0.84 } : /up|higher/.test(w) ? { do: 'captions', move: 'up' } : /down|lower/.test(w) ? { do: 'captions', move: 'down' } : { do: 'captions', show: w === 'on' });
  }
  for (;;) {
    m = take(/\b(?:make |turn |bring )?(?:the |all )?(?:music|bed|beat|song|sound effects?|sfx|taps?|clicks?|voice|narration|voiceover|original (?:sound|audio))\b(?: (?:a (?:bit|little|lot|touch)|much))? (quieter|louder|softer|down|up|lower|higher|off|out|on)\b(?: (?:a (?:bit|little|lot|touch)(?: more)?|slightly|much|some))?|\b(mute|remove|lose|cut|drop|kill|no) (?:the |all )?(?:music|bed|beat|song|sound effects?|sfx|taps?|clicks?|voice|narration|voiceover|original (?:sound|audio))\b|\bturn (up|down|off) (?:the |all )?(?:music|bed|beat|song|sound effects?|sfx|taps?|clicks?|voice|narration|original (?:sound|audio))\b/i);
    if (!m) break;
    const bus = BUS.find(([re]) => re.test(m![0].toLowerCase()))?.[1] ?? 'music', w = (m[1] ?? m[3] ?? 'off').toLowerCase(), big = /lot|much/i.test(m[0]) ? 2 : 1;
    intents.push({ do: 'level', bus, db: /quieter|softer|down|lower/.test(w) ? -4 * big : /louder|up|higher/.test(w) ? 3 * big : w === 'on' ? 'on' : 'off' });
  }
  if ((m = take(/\b(?:zoom|punch|push|get|go|crop) (?:in )?(?:a (?:bit|little) )?(?:closer|tighter|in)(?: (?:on|to|for))?(?: the)?(?: (payoff|result|answer|everything|whole thing))?/i))) intents.push({ do: 'closer', where: /payoff|result|answer/i.test(m[1] ?? '') ? 'payoff' : 'all', amount: 1.15 });
  if ((m = take(/\b(lock|unlock|protect|approve) (?:the |all )?(captions?|subtitles?|music|framing|crops?|trims?|timing|everything|edit)\b/i))) { const w = m[2].toLowerCase(); intents.push({ do: 'lock', on: !/unlock/i.test(m[1]), what: /caption|sub/.test(w) ? 'captions' : w === 'music' ? 'music' : /fram|crop/.test(w) ? 'framing' : /trim|timing/.test(w) ? 'trims' : 'all' }); }
  for (const [re, look] of LOOK_WORDS) if (re.test(src.toLowerCase())) { intents.push({ do: 'look', look }); src = src.replace(/\b(?:make|give|turn)\b[^;.]*/i, ' ; ').replace(new RegExp(re.source, 'i'), ' ; '); break; }

  for (const part of src.split(/[;.!]|,/)) { const p = part.replace(/\b(?:please|kindly|maybe|perhaps|just|also|as well|too|for me|if (?:you can|possible)|(?:can|could|would) you|i(?:'d| would) like(?: you)? to|i want(?: you)? to|let'?s|a (?:bit|little|touch)(?: more)?|slightly|somewhat)\b/gi, ' ').replace(/^\s*(?:and|but|then|so)\b/i, '').replace(/\b(?:and|but|then|please|thanks?(?: you)?)\s*$/i, '').trim(); if (/[a-z]{3}/i.test(p)) leftover.push(p); }
  return { intents, constraints, leftover };
}
