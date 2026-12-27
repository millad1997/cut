/** How written English is said aloud. The narrator speaks this form, and word timing uses it to match sound to script. */

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ' ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALE: [number, string][] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [100, 'hundred']];
const ORDINAL: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

export function cardinal(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  for (const [size, name] of SCALE) if (n >= size) return `${cardinal(Math.floor(n / size))} ${name}${n % size ? ` ${cardinal(n % size)}` : ''}`;
  return String(n);
}
export function ordinal(n: number): string {
  const words = cardinal(n).split(' '), last = words.pop()!;
  return [...words, ORDINAL[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)].join(' ');
}
/** 1984 is “nineteen eighty four”, 2005 is “two thousand five”, 2026 is “twenty twenty six”. */
function year(n: number): string {
  const hi = Math.floor(n / 100), lo = n % 100;
  if (n % 1000 < 10) return cardinal(n);
  return `${cardinal(hi)} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${ONES[lo]}` : cardinal(lo)}`;
}
const digits = (s: string): string => [...s].map((d) => ONES[Number(d)]).join(' ');
function amount(s: string): string {
  const [whole, part] = s.replace(/,/g, '').split('.');
  const say = whole.length > 15 ? digits(whole) : cardinal(Number(whole || 0));
  return part ? `${say} point ${digits(part)}` : say;
}

const NUM = String.raw`\d[\d,]*(?:\.\d+)?|\.\d+`;
const MONEY: Record<string, [string, string, string, string]> = { $: ['dollar', 'dollars', 'cent', 'cents'], '€': ['euro', 'euros', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '¥': ['yen', 'yen', '', ''] };
const SUFFIX: Record<string, string> = { k: 'thousand', m: 'million', b: 'billion', bn: 'billion', t: 'trillion' };
const UNITS: Record<string, [string, string]> = {
  '%': ['percent', 'percent'], x: ['times', 'times'], '×': ['times', 'times'], s: ['second', 'seconds'], sec: ['second', 'seconds'], ms: ['millisecond', 'milliseconds'], min: ['minute', 'minutes'], h: ['hour', 'hours'], hr: ['hour', 'hours'], hrs: ['hours', 'hours'],
  kg: ['kilogram', 'kilograms'], g: ['gram', 'grams'], lb: ['pound', 'pounds'], lbs: ['pounds', 'pounds'], oz: ['ounce', 'ounces'], km: ['kilometer', 'kilometers'], cm: ['centimeter', 'centimeters'], mm: ['millimeter', 'millimeters'], ft: ['foot', 'feet'], mi: ['mile', 'miles'], mph: ['miles per hour', 'miles per hour'],
  gb: ['gigabyte', 'gigabytes'], mb: ['megabyte', 'megabytes'], tb: ['terabyte', 'terabytes'], kb: ['kilobyte', 'kilobytes'], hz: ['hertz', 'hertz'], khz: ['kilohertz', 'kilohertz'], db: ['decibel', 'decibels'], fps: ['frames per second', 'frames per second'], '°': ['degree', 'degrees'], '°c': ['degree celsius', 'degrees celsius'], '°f': ['degree fahrenheit', 'degrees fahrenheit'], px: ['pixel', 'pixels'],
};
const SYMBOLS: Record<string, string> = { '&': 'and', '+': 'plus', '=': 'equals', '@': 'at', '%': 'percent', '→': 'to', '/': 'slash', '~': 'about', '°': 'degrees', '#': 'number', '<': 'less than', '>': 'greater than', vs: 'versus', 'e.g': 'for example', 'i.e': 'that is' };

const RULES: [RegExp, (...m: string[]) => string][] = [
  [new RegExp(String.raw`^([$€£¥])(${NUM})(k|m|bn?|t)?$`, 'i'), (_, sign, n, suffix) => {
    const [one, many, cent, cents] = MONEY[sign];
    if (suffix) return `${amount(n)} ${SUFFIX[suffix.toLowerCase()]} ${many}`;
    const whole = Number(n.replace(/,/g, '').split('.')[0] || 0), part = /\.(\d\d)$/.exec(n)?.[1], c = Number(part ?? 0);
    if (!part && n.includes('.')) return `${amount(n)} ${many}`;
    const money = whole || !c ? `${cardinal(whole)} ${whole === 1 ? one : many}` : '';
    return [money, c && cent ? `${cardinal(c)} ${c === 1 ? cent : cents}` : ''].filter(Boolean).join(' and ');
  }],
  [/^(\d{1,2}):(\d\d)(am|pm)?$/i, (_, h, m, half) => `${cardinal(Number(h))} ${m === '00' ? (half ? '' : "o'clock") : m[0] === '0' ? `oh ${ONES[Number(m)]}` : cardinal(Number(m))} ${half ? [...half.toLowerCase()].join(' ') : ''}`],
  [/^(\d{1,2})(am|pm)$/i, (_, h, half) => `${cardinal(Number(h))} ${[...half.toLowerCase()].join(' ')}`],
  [/^24\/7$/, () => 'twenty four seven'],
  [/^(\d+)[x×](\d+)$/i, (_, a, b) => [a, b].map((n) => (n.length === 4 ? `${cardinal(Number(n.slice(0, 2)))} ${n.endsWith('00') ? 'hundred' : cardinal(Number(n.slice(2)))}` : cardinal(Number(n)))).join(' by ')],
  [/^1\/2$/, () => 'one half'], [/^1\/4$/, () => 'one quarter'], [/^3\/4$/, () => 'three quarters'],
  [/^(\d[\d,]*)(st|nd|rd|th)$/i, (_, n) => ordinal(Number(n.replace(/,/g, '')))],
  [/^['’]?(\d{2}|\d{4})s$/, (_, n) => (n.length === 2 && n[1] !== '0' ? `${cardinal(Number(n))} seconds` : `${n.length === 4 ? year(Number(n)) : cardinal(Number(n))}s`.replace(/ys$/, 'ies').replace(/hundreds$/, 'hundreds'))],
  [/^(\d{3,4})p$/i, (_, n) => `${n.length === 4 ? `${cardinal(Number(n.slice(0, 2)))} ${cardinal(Number(n.slice(2)))}` : `${ONES[Number(n[0])]} ${cardinal(Number(n.slice(1)))}`} p`],
  [/^(\d)k$/i, (_, n) => `${ONES[Number(n)]} k`],
  [/^#(\d+)$/, (_, n) => `number ${amount(n)}`],
  [new RegExp(String.raw`^(${NUM})(k|m|bn)$`, 'i'), (_, n, suffix) => `${amount(n)} ${SUFFIX[suffix.toLowerCase()]}`],
  [new RegExp(String.raw`^(${NUM})(°[cf]?|%|[a-z×]+)$`, 'i'), (whole, n, unit) => { const u = UNITS[unit.toLowerCase()]; return u ? `${amount(n)} ${u[Number(n) === 1 ? 0 : 1]}` : whole; }],
  [new RegExp(String.raw`^[-−](${NUM})$`), (_, n) => `minus ${amount(n)}`],
  [/^(1[1-9]\d\d|20[1-9]\d)$/, (_, n) => year(Number(n))],
  [/^0\d+$/, (n) => digits(n)],
  [new RegExp(`^(${NUM})$`), (_, n) => amount(n)],
  [/^([A-Z]{2,4})(\d)$/, (_, a, n) => `${[...a].join(' ')} ${ONES[Number(n)]}`],
  [/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(\/\S*)?$/i, (_, host) => host.replace(/^www\./, '').split('.').join(' dot ').replace(/-/g, ' ')],
];

export interface SpokenWord { /** As written, for the screen. */ text: string; /** As said. Empty for marks with no sound, such as an emoji. */ said: string }

export function spokenWords(text: string): SpokenWord[] {
  return text.trim().split(/\s+/).filter(Boolean).map((token) => ({ text: token, said: say(token) }));
}
function say(token: string): string {
  const [, core, close] = /^[("'“‘[]*(.*?)([)\]"'”’.,!?;:…—–-]*)$/su.exec(token)!;
  const tail = close.replace(/[)\]"'”’]/g, '').replace(/[—–]/g, ',').replace(/…/g, '...').replace(/^-+$/, ',');
  return ((core && sayCore(core)) + tail).replace(/\s+/g, ' ').trim();
}
function sayCore(core: string): string {
  if (SYMBOLS[core]) return SYMBOLS[core];
  for (const [re, to] of RULES) { const m = re.exec(core); if (m) return to(...(m as unknown as string[])).trim(); }
  // Ranges and joined words: “12–30”, “before/after”, “word—word”.
  const range = /^([$€£]?\d[\d,.]*)[-–—](\d[\d,.]*\S*)$/.exec(core);
  if (range) { const unit = /^[$€£]/.exec(range[1])?.[0] ?? ''; return `${sayCore(unit ? range[1].slice(1) : range[1])} to ${sayCore(unit + range[2])}`; }
  if (/[—–]/.test(core)) return core.split(/[—–]+/).filter(Boolean).map(sayCore).join(', ');
  if (/^[\p{L}\p{N}]+(\/[\p{L}\p{N}]+)+$/u.test(core)) return core.split('/').map(sayCore).join(' ');
  if (/[&+@]/.test(core)) return core.split(/([&+@])/).filter(Boolean).map((p) => SYMBOLS[p] ?? sayCore(p)).join(' ');
  // Anything left that is not a letter, digit or word punctuation has no sound.
  return core.replace(/[^\p{L}\p{M}\p{N}'’.-]/gu, ' ').trim();
}
