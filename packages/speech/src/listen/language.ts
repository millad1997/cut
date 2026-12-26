/** The recogniser does not say which language it heard. Common words give it away; when they do not, the answer is “und”. */
const COMMON: Record<string, string> = {
  en: 'the and you that is to of it in was for this have with not are but what we they so just when until about be been your my can could would there here like out how then because',
  de: 'der die und das ist nicht ich es ein eine zu auf mit sie wir den dass auch aber wie haben war',
  fr: 'le la les et est pas je que une un des vous pour dans ce il elle nous qui sur avec mais',
  es: 'el la los que de y es en un una por con para no se lo como pero más esto está las',
  it: 'il che di è la non un una per sono con mi si ma come gli questo anche del della ho',
  pt: 'o que de e não uma um para com é os as mas por isso você eu está muito como do da',
  nl: 'de het een en is dat niet ik je van op te zijn met voor maar wat ook we er',
  pl: 'nie to się i w na jest że z do jak co ale tak czy tym już mnie jest po',
  sv: 'och att det är som en på för inte jag vi med har den till om men så av',
  da: 'og at det er ikke en jeg på for der til med vi har den som så men af',
  fi: 'ja on ei se että niin mutta minä kun tämä olen oli mitä nyt hän',
  cs: 'a je to se na že v ale jsem tak jak co si by už pro jsou tady',
  sk: 'a je to sa na že v ale som tak ako čo si by už pre sú tu',
  hu: 'a az és hogy nem is egy ez van de meg volt csak ha mert már',
  ro: 'și este nu că în să cu pe mai ce la o un am dar pentru care',
  hr: 'je i da se na u to ne za što ali sam su kako od samo ovo',
  sl: 'je in da se na v to ne za kaj ampak sem so kako od samo tudi',
  et: 'ja on ei see et ma kui aga oli mis ta siis ka nüüd',
  lt: 'ir yra kad ne tai aš į su bet kaip jis buvo čia labai',
  lv: 'un ir ka ne tas es ar bet kā viņš bija šeit ļoti par',
  mt: 'u li ma hija huwa fil dan din għal biex kien minn',
};
const SETS = Object.entries(COMMON).map(([lang, w]) => [lang, new Set(w.split(' '))] as const);

export function guessLanguage(words: string[]): string {
  const text = words.join(' ').toLowerCase(), letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return 'und';
  const share = (re: RegExp) => (text.match(re)?.length ?? 0) / letters;
  if (share(/\p{Script=Greek}/gu) > 0.5) return 'el';
  if (share(/\p{Script=Cyrillic}/gu) > 0.5) return /[іїєґ]/.test(text) ? 'uk' : /[ыэё]/.test(text) ? 'ru' : 'bg';
  const plainWords = words.map((w) => w.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''));
  const ranked = SETS.map(([lang, set]) => ({ lang, hits: plainWords.filter((w) => set.has(w)).length })).sort((a, b) => b.hits - a.hits);
  return ranked[0].hits >= 2 && ranked[0].hits / words.length >= 0.1 && ranked[0].hits > ranked[1].hits * 1.2 ? ranked[0].lang : 'und';
}
