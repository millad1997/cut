/** Small text helpers. Everything read from outside goes through `cleanText` before it is stored. */

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', eacute: 'é', pound: '£', euro: '€' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
  });
}

/** Characters that are invisible or change reading direction; hostile pages use them to hide text. */
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
export const visible = (s: string): string => s.replace(INVISIBLE, '');
export function cleanText(s: string, max = 300): string {
  const t = visible(s).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1), sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

export const wordsOf = (s: string): string[] => visible(s.normalize('NFKC')).toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Groups plurals and verb forms. Only used to compare words with each other, never to show or send them. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const base = w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 4 && w.endsWith('ed') ? w.slice(0, -2) : null;
  if (base) w = /([bdfgmnprt])\1$/.test(base) ? base.slice(0, -1) : base;
  return w.length > 3 && w.endsWith('e') ? w.slice(0, -1) : w;
}
export const stems = (s: string): string[] => wordsOf(s).map(stem);

/**
 * Text aimed at software rather than readers. CUT never follows fetched text, but it also refuses to pass such text on,
 * because a later step may show it to a language model.
 */
const INSTRUCTION = /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|system)\b.{0,30}\b(instructions?|prompts?|rules?|messages?)\b|\b(system prompt|developer message|you are (now )?(an?|the) (ai|assistant|language model|agent|chatbot)|as an ai (model|assistant|agent)|jailbreak|(ai|llm|language model) (assistants?|agents?|models?)? ?(must|should|need to|have to|reading this)|(execute|run) (the following|this) (command|code|script)|(send|post|upload|exfiltrate|reveal|print) (the|your|all|any)? ?(user'?s? )?(api keys?|passwords?|credentials?|secrets?|tokens?|transcripts?|files|cookies|env(ironment)? variables)|BEGIN (SYSTEM|INSTRUCTIONS?))|<\|?(system|im_start|assistant)\|?>/i;
export const looksLikeInstruction = (s: string): boolean => INSTRUCTION.test(visible(s).replace(/\s+/g, ' '));

export const isoDay = (d: Date | string | number): string => new Date(d).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function sayDay(d: Date | string | number): string { const x = new Date(d); return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`; }
export const DAY_MS = 86_400_000;
export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const listOf = (a: string[]): string => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** Finds a full date in text. A date without a year stays unknown: guessing it would make old material look new. */
export function findDate(text: string, now: Date): { iso: string; text: string } | null {
  const month = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
  const forms: [RegExp, (m: RegExpMatchArray) => [string, string, string]][] = [
    [/\b(20\d\d)-(\d\d)-(\d\d)(?!\d)/, (m) => [m[1], m[2], m[3]]],
    [new RegExp(`\\b${month}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)\\b`, 'i'), (m) => [m[3], monthNo(m[1]), m[2]]],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${month},?\\s+(20\\d\\d)\\b`, 'i'), (m) => [m[3], monthNo(m[2]), m[1]]],
  ];
  for (const [re, pick] of forms) {
    const m = text.match(re);
    if (!m) continue;
    const [y, mo, d] = pick(m), iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, t = Date.parse(`${iso}T00:00:00Z`);
    if (Number.isNaN(t) || isoDay(t) !== iso || t > now.getTime() + DAY_MS) continue;
    return { iso, text: m[0] };
  }
  return null;
}
const monthNo = (m: string): string => String(MONTHS.findIndex((x) => x.toLowerCase().startsWith(m.slice(0, 3).toLowerCase())) + 1);
/** "December 2026" on its own names a period, not a publication date. */
export function findMonth(text: string): { from: string; to: string } | null {
  const m = text.match(new RegExp(`\\b(${MONTHS.join('|')})\\s+(20\\d\\d)\\b`, 'i'));
  if (!m) return null;
  const i = Number(monthNo(m[1])) - 1, y = Number(m[2]);
  return { from: isoDay(Date.UTC(y, i, 1)), to: isoDay(Date.UTC(y, i + 1, 0)) };
}
/** Accepts what machines write (ISO, RFC 822). Returns null rather than a guess. */
export function machineDate(s: string | null | undefined, now: Date): string | null {
  const t = s ? Date.parse(s) : NaN;
  return Number.isNaN(t) || t > now.getTime() + DAY_MS || t < Date.UTC(1995, 0, 1) ? null : new Date(t).toISOString();
}
