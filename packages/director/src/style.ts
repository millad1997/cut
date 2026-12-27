/** House style for every line CUT writes: plain, specific, no hype and no begging. */

const HYPE = /\b(?:insane(?:ly)?|crazy|mind[- ]?blow(?:n|ing)|jaw[- ]dropping|game[- ]?chang(?:er|ing)|revolutionary|revolutioni[sz]e\w*|unleash\w*|unlock\w*|supercharge\w*|skyrocket\w*|effortless(?:ly)?|seamless(?:ly)?|next[- ]level|cutting[- ]edge|state of the art|ultimate|epic|magical(?:ly)?|like magic|genius|viral|hack(?:s|ed)?|elevate\w*|leverag\w+|harness\w*|empower\w*|transform(?:s|ative|ing)?|say goodbye to|say hello to|takes? it to the next|you need this|a must[- ]have|obsessed|literally|absolutely)\b/i;
const TEASE = /\b(?:you won'?t believe|wait for it|wait (?:till|until) (?:the end|you see)|watch (?:till|until|to) the end|what happen(?:s|ed) next|this one (?:trick|secret)|they don'?t want you to know|nobody (?:is )?talk(?:s|ing) about|the secret (?:to|of)|stop scrolling|don'?t scroll|here'?s the thing|let that sink in|number \w+ will)\b/i;
const BEG = /\b(?:follow (?:me|us|for)|like (?:and|if|this)|hit (?:the )?(?:like|follow|subscribe)|subscribe|smash (?:the|that)|link in (?:bio|the (?:comments?|description))|comment (?:below|\S+ (?:for|and|to))|drop a (?:comment|like)|tag (?:a|your|someone)|share this|save this|turn on notifications|double[- ]tap|dm me)\b/i;
const URGENCY = /\b(?:hurry|last chance|act now|limited time|before it'?s (?:gone|too late)|don'?t miss(?: out)?|only today|running out)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;
const TEMPLATE = /\b(?:meet \w+[,:]|introducing\b|imagine a world|in today'?s (?:world|video)|it'?s not (?:just )?(?:an? |the )?\w+[,;.]? it'?s|not just (?:a |an )?\w+[,;]? (?:but|it'?s)|and that'?s (?:it|when|why) everything|gone are the days|look no further)\b/i;

export interface StyleOptions { maxChars?: number; avoid?: string[] }
export function styleProblems(line: string, o: StyleOptions = {}): string[] {
  const s = line.replace(/[‘’]/g, "'"), out: string[] = [];
  const bad = (re: RegExp, why: string) => { const m = re.exec(s); if (m) out.push(`${why}: “${m[0]}”.`); };
  if (!s.trim()) return ['The line is empty.'];
  if (o.maxChars && s.trim().length > o.maxChars) out.push(`Too long: ${s.trim().length} characters, the limit is ${o.maxChars}.`);
  bad(HYPE, 'Hype word'); bad(TEASE, 'Bait phrase'); bad(BEG, 'Asks for engagement'); bad(URGENCY, 'Invented urgency'); bad(TEMPLATE, 'Stock phrase');
  if (EMOJI.test(s)) out.push('Contains an emoji.');
  if (/#\w/.test(s)) out.push('Contains a hashtag.');
  // The dash inside "6–7" is part of the range: without it the line would name two days instead of a span.
  if (/—|(?<!\d)–|–(?!\d)|\s--?\s/.test(s)) out.push('Contains a dash; use a full stop or a comma.');
  if ((s.match(/!/g) ?? []).length > 0) out.push('Contains an exclamation mark.');
  if ((s.match(/\b[A-Z]{4,}\b/g) ?? []).length > 0 && s !== s.toUpperCase()) out.push('Shouts in capitals.');
  if (/[<>{}[\]\\|]|https?:/.test(s)) out.push('Contains markup or a link.');
  for (const w of o.avoid ?? []) if (w.trim() && new RegExp(`(^|\\P{L})${escape(w.trim())}(?=\\P{L}|$)`, 'iu').test(s)) out.push(`Uses “${w.trim()}”, which you asked to avoid.`);
  return out;
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Harmless repairs, so a good line is not thrown away for its punctuation. */
export function tidyLine(line: string): string {
  let s = line.replace(/\s+/g, ' ').trim();
  s = s.replace(/^(["“'‘])(.*)(["”'’])$/, (m, a: string, inner: string) => (/["“”]/.test(inner) ? m : inner));
  s = s.replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/\s*—\s*|(?<!\d)\s*–\s*|\s*–\s*(?!\d)|\s+--?\s+/g, (_, i: number, all: string) => (/[.!?]$/.test(all.slice(0, i)) ? ' ' : ', '));
  return s.replace(/\s+([,.!?;:])/g, '$1').replace(/,\s*([.!?])/g, '$1').replace(/!+/g, '.').replace(/\.{2}(?!\.)/g, '.').trim();
}
