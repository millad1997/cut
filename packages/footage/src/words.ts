/** Which English words exist and how they sound, so that a word that was misheard can be recognised as one. Works offline. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const PHONES = 'AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(' '), CODE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLM';
interface Entry { word: string; /** 2 everyday … 14 rare, 16 names. */ rank: number; sounds: string }
let shelf: Map<string, Entry> | null = null;
function lexicon(): Map<string, Entry> {
  return (shelf ??= new Map(gunzipSync(readFileSync(new URL('../data/words-en.txt.gz', import.meta.url))).toString('utf8').split('\n').map((l) => { const [word, rank, sounds] = l.split('\t'); return [word, { word, rank: Number(rank), sounds }]; })));
}

export const letters = (s: string): string => s.toLowerCase().replace(/[’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
/** A dictionary word, a form of one, a number, or a short sound such as "mm". */
export function isWord(s: string): boolean {
  const w = letters(s), d = lexicon();
  if (w.length < 3 || /\d/.test(w)) return true;
  return w.split(/[-/]/).every((x) => x.length < 3 || d.has(x) || d.has(x.replace(/'(?:s|re|ve|ll|d|m|t)$/, '')) || d.has(x.replace(/s'$/, 's')) || (/(?:s|ed|ing|er|ly)$/.test(x) && (d.has(x.replace(/(?:es|ed|ing|er|ly|s)$/, '')) || d.has(x.replace(/(?:ed|ing|er)$/, 'e')))));
}

/** 2 for everyday words up to 14 for rare ones and 16 for names; null when no dictionary has it. */
export const commonness = (s: string): number | null => lexicon().get(letters(s))?.rank ?? null;

/** Rough English spelling to sound, for words no dictionary has. */
const SPELL: [string, string][] = [['tion', 'SH AH N'], ['sion', 'ZH AH N'], ['eigh', 'EY'], ['igh', 'AY'], ['tch', 'CH'], ['qu', 'K W'], ['ch', 'CH'], ['sh', 'SH'], ['th', 'TH'], ['ph', 'F'], ['wh', 'W'], ['ck', 'K'], ['ng', 'NG'], ['kn', 'N'], ['wr', 'R'], ['ee', 'IY'], ['ea', 'IY'], ['oo', 'UW'], ['ou', 'AW'], ['ow', 'OW'], ['oa', 'OW'], ['ai', 'EY'], ['ay', 'EY'], ['ei', 'IY'], ['ie', 'IY'], ['oi', 'OY'], ['oy', 'OY'], ['au', 'AO'], ['aw', 'AO'], ['ew', 'UW'], ['er', 'ER'], ['ir', 'ER'], ['ur', 'ER'], ['or', 'AO R'], ['ar', 'AA R'], ['ce', 'S'], ['ci', 'S IH'], ['cy', 'S IY'], ['ge', 'JH'],
  ['a', 'AA'], ['b', 'B'], ['c', 'K'], ['d', 'D'], ['e', 'EH'], ['f', 'F'], ['g', 'G'], ['h', 'HH'], ['i', 'IH'], ['j', 'JH'], ['k', 'K'], ['l', 'L'], ['m', 'M'], ['n', 'N'], ['o', 'AA'], ['p', 'P'], ['q', 'K'], ['r', 'R'], ['s', 'S'], ['t', 'T'], ['u', 'AH'], ['v', 'V'], ['w', 'W'], ['x', 'K S'], ['y', 'IY'], ['z', 'Z']];
export function soundsOf(word: string): string {
  const known = lexicon().get(letters(word))?.sounds;
  if (known) return known;
  let s = letters(word).replace(/[^a-z]/g, '').replace(/(.)\1/g, '$1').replace(/([^aeiou])e$/, '$1'), out = '';
  while (s) { const r = SPELL.find(([k]) => s.startsWith(k)); if (!r) break; for (const p of r[1].split(' ')) out += CODE[PHONES.indexOf(p)]; s = s.slice(r[0].length); }
  return out;
}

const code = (list: string) => list.split(' ').map((p) => CODE[PHONES.indexOf(p)]), VOWEL = new Set(code('AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW')), LIGHT = new Set(code('HH R T D N Y W'));
const ALIKE = new Set(['P B', 'T D', 'K G', 'F V', 'S Z', 'SH ZH', 'CH JH', 'TH DH', 'M N', 'N NG', 'L R', 'S SH', 'Z ZH', 'T TH', 'D DH', 'W V', 'CH SH', 'S TH', 'CH T', 'JH D'].flatMap((x) => { const [a, b] = code(x); return [a + b, b + a]; }));
const swap = (a: string, b: string) => (a === b ? 0 : VOWEL.has(a) && VOWEL.has(b) ? 0.35 : ALIKE.has(a + b) ? 0.4 : VOWEL.has(a) !== VOWEL.has(b) ? 1.2 : 1), miss = (a: string) => (VOWEL.has(a) ? 0.6 : LIGHT.has(a) ? 0.45 : 0.75);
/** How far apart two words sound, per sound: 0 the same, under 0.2 easily confused, 1 nothing alike. */
export function soundGap(a: string, b: string): number {
  let d = [0];
  for (let j = 1; j <= b.length; j++) d[j] = d[j - 1] + miss(b[j - 1]);
  for (const x of a) { const e = [d[0] + miss(x)]; for (let j = 1; j <= b.length; j++) e[j] = Math.min(d[j - 1] + swap(x, b[j - 1]), d[j] + miss(x), e[j - 1] + miss(b[j - 1])); d = e; }
  return d[b.length] / Math.max(1, a.length, b.length);
}
const root = (w: string) => w.replace(/(?:es|s|ed|ing|er|ly)$/, '');
/**
 * The dictionary word that sounds most like everything that was heard, when no other word comes close. `heard` holds the same
 * word as different listens spelled it. Null when it is a toss-up, because a wrong word is worse than none.
 */
export function likeliest(heard: string[], usual: (word: string) => boolean = () => false): string | null {
  const own = heard.map(soundsOf).filter(Boolean);
  if (!own.length || Math.min(...own.map((x) => x.length)) < 4) return null;
  let first: { w: string; v: number } | null = null, second = Infinity;
  for (const e of lexicon().values()) {
    if (!e.sounds || e.rank > 12 || Math.abs(e.sounds.length - own[0].length) > 3) continue;
    // Common words, and words this recording uses elsewhere, are likelier than rare ones.
    const v = own.reduce((n, x) => n + soundGap(x, e.sounds), 0) / own.length + e.rank * 0.003 - (usual(e.word) ? 0.04 : 0);
    if (!first || v < first.v) { if (first && root(first.w) !== root(e.word)) second = Math.min(second, first.v); first = { w: e.word, v }; } else if (root(first.w) !== root(e.word)) second = Math.min(second, v);
  }
  return first && first.v < 0.2 && second - first.v > 0.03 ? first.w : null;
}
