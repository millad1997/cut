/**
 * The generic words CUT is allowed to send to public sources, grouped by subject.
 *
 * An allow-list is used on purpose. A block-list has to recognise every private name; an allow-list only has to
 * contain ordinary words, so a product, person or place CUT has never heard of cannot get through.
 * Words that double as first names or well-known brands are left out.
 */
import { stem, stems } from './text.ts';

export interface Subject {
  id: string; label: string;
  /** Sent when the brief's own words cannot be. */
  term: string;
  words: string;
  /** Headlines about the subject, chosen for few false matches rather than many hits. */
  headline: RegExp; not?: RegExp;
  /** Weaker headline words that count only when GDELT also tagged the article with one of `themes`. */
  hint?: RegExp; themes?: string[];
}

export const SUBJECTS: Subject[] = [
  { id: 'travel', label: 'travel', term: 'travel planning', words: 'travel travelling traveling traveller traveler trip holiday vacation getaway itinerary tourism tourist hotel hostel flight airline airport backpacking backpacker camping campsite hiking cruise beach destination sightseeing passport luggage suitcase packing accommodation abroad resort campervan staycation',
    headline: /\b(travell?ers?|tourism|tourists?|vacations?|getaways?|itinerar(y|ies)|holidaymakers?|city breaks?|bucket list|backpack(ers?|ing)|staycations?|places to (visit|stay)|(group|family|solo|budget|holiday|weekend|christmas|winter|summer) (travel|trips?)|travel (tips|guides?|deals?|plans?|trends?|insurance|hacks|destinations?))\b/i,
    not: /\b(travel ban|crash(es)?|killed|dies|died|arrested|skid(ding)?|nhl|nba|nfl|shares|shareholders)\b/i, hint: /\b(travel|trips?|holidays?|hotels?|resorts?|beach(es)?|destinations?|airlines?)\b/i, themes: ['TOURISM', 'WB_825_TOURISM'] },
  { id: 'audio', label: 'audio gear', term: 'audio equipment', words: 'audio sound speaker headphone earbud microphone amplifier turntable vinyl stereo hifi soundbar subwoofer loudspeaker recording hiss hum crackle static cassette',
    headline: /\b(headphones?|earbuds?|earphones?|soundbars?|turntables?|hi-?fi|audiophiles?|microphones?|(guitar|valve|tube|stereo|audio) amp(lifier)?s?|amplifiers?|(bluetooth|smart|portable|wireless) speakers?|loudspeakers?|subwoofers?|record players?|audio (gear|equipment|quality|repairs?|interface))\b/i, not: /\bjb hi-?fi\b/i },
  { id: 'repair', label: 'home repair and DIY', term: 'home repair', words: 'repair repairing fix fixing restore restoring restoration refurbish refurbishing upcycling diy renovation renovating soldering plumbing wiring woodworking carpentry wallpaper handyman maintenance mending workshop appliance leak drill',
    headline: /\b(diy|do-it-yourself|refurbish(ed|ing)|upcycl\w+|right to repair|repair (shops?|caf[eé]s?|kits?|guides?|tips)|(home|car|phone|appliance|bike|furniture|roof|house) repairs?|how to (fix|repair|restore|mend) (an?|your|the)|handym[ae]n|home improvements?|(home|house|kitchen|bathroom|garden|flat|apartment|diy) renovat(ions?|ing))\b/i, not: /\b(parliament|palace|cathedral|church|stadium|ties|fix it$|fix them$)/i },
  { id: 'food', label: 'cooking and food', term: 'home cooking', words: 'food cooking recipe baking bread sourdough cake kitchen meal dinner lunch breakfast snack dessert grocery supermarket ingredient vegetable vegan vegetarian coffee tea wine cocktail restaurant cafe pizza pasta barbecue grilling chocolate cheese nutrition leftover',
    headline: /\b(recipes?|baking|cook(ing|books?)|sourdough|meal prep|grocer(y|ies)|air fryers?|home cooks?|desserts?|dinner ideas?|leftovers|supermarket (deals?|prices?))\b/i, not: /\brecipe for (disaster|success|trouble|failure|chaos)\b/i },
  { id: 'fitness', label: 'fitness', term: 'home workouts', words: 'fitness workout exercise gym running runner marathon yoga pilates stretching cardio weightlifting training swimming cycling cyclist bike bicycle jogging walking muscle',
    headline: /\b(workouts?|fitness|gyms?|yoga|pilates|strength training|running shoes|marathon training|exercise (routines?|tips|classes)|weightlifting|personal trainers?)\b/i, not: /\bfitness (to stand|for trial|to plead)\b/i },
  { id: 'health', label: 'health and wellbeing', term: 'healthy habits', words: 'health wellness sleep stress anxiety meditation mindfulness therapy diet habit hydration posture medicine doctor nurse clinic dentist recovery pregnancy allergy headache',
    headline: /\b(wellness|sleep (better|tips|quality|habits)|healthy habits|mindfulness|meditation|gut health|mental health (tips|days?)|burnout|better sleep|self-care)\b/i },
  { id: 'beauty', label: 'beauty', term: 'skincare routine', words: 'beauty skincare makeup haircare hair haircut nail perfume fragrance cosmetic lipstick sunscreen grooming beard',
    headline: /\b(skin ?care|makeup|beauty (tips|routines?|products?|trends?)|hair ?care|hairstyles?|haircuts?|perfumes?|fragrances?|cosmetics|lipsticks?|sunscreens?)\b/i },
  { id: 'fashion', label: 'fashion', term: 'outfit ideas', words: 'fashion outfit clothing clothes shoe sneaker jewellery jewelry wardrobe styling tailoring sewing thrift secondhand denim accessory handbag',
    headline: /\b(fashion|outfits?|sneakers?|wardrobes?|thrift(ing|ed)?|streetwear|second-?hand cloth(es|ing)|jewell?ery|handbags?|style tips)\b/i, not: /\bold[- ]fashioned\b/i },
  { id: 'crafts', label: 'crafts', term: 'handmade crafts', words: 'craft crafting knitting crochet embroidery quilting pottery ceramic candle handmade origami scrapbooking calligraphy drawing painting illustration sculpture printmaking art artist',
    headline: /\b(crafting|crafts(people)?|knitt(ing|ers?)|crochet(ing)?|embroidery|quilt(s|ing)|pottery|ceramics|handmade|craft (fairs?|projects?|ideas))\b/i },
  { id: 'home', label: 'home and organising', term: 'home organisation', words: 'house apartment interior decor decorating furniture bedroom bathroom cleaning laundry organising organizing decluttering storage minimalism tidying clutter',
    headline: /\b(declutter(ing)?|interior design(ers?)?|home d[eé]cor|clean(ing)? (hacks?|tips|routines?)|laundry|storage (ideas|hacks|solutions)|furniture|home organi[sz]\w+)\b/i, not: /\bmoney laundry\b/i },
  { id: 'garden', label: 'gardening', term: 'gardening tips', words: 'garden gardening gardener plant houseplant flower lawn compost seed allotment greenhouse soil pruning',
    headline: /\b(garden(ing|ers?)|houseplants?|compost(ing)?|allotments?|lawn care|perennials|vegetable (patch|garden)s?)\b/i, not: /\b(madison square|olive garden|covent garden)\b/i },
  { id: 'pets', label: 'pets', term: 'pet care', words: 'pet dog puppy cat kitten aquarium hamster rabbit vet leash',
    headline: /\b(pets?|dog (owners?|training|walk(ers?|ing))|pupp(y|ies)|kittens?|cat owners?|rescue (dogs?|cats?)|veterinarians?|pet (care|food|owners?))\b/i },
  { id: 'parenting', label: 'parenting', term: 'parenting tips', words: 'parent parenting baby toddler kid child children family newborn teenager playground toy bedtime mum mom dad',
    headline: /\b(parenting|toddlers?|newborns?|new (parents|mums?|moms?|dads?)|bedtime|childcare|screen time|family (activities|days? out))\b/i },
  { id: 'learning', label: 'learning and study', term: 'study tips', words: 'education learning teaching teacher student school college university study studying homework exam lesson course classroom language maths math history revision',
    headline: /\b(stud(y|ying) (tips|habits|skills)|homework|exam (tips|revision|stress)|online courses?|language learn(ing|ers?)|tutor(s|ing)|learn(ing)? (a|to|how))\b/i },
  { id: 'work', label: 'work and productivity', term: 'productivity tips', words: 'work job career office productivity meeting scheduling calendar schedule planner task project team resume freelance freelancer hiring employee manager deadline email spreadsheet automation workflow',
    headline: /\b(productivity (tips|apps?|tools?|hacks?)|remote work(ers|ing)?|work(ing)? from home|hybrid work(ing)?|scheduling|time management|four-day (work ?)?week|job (search|seekers?|interviews?)|side hustles?|freelanc\w+|career (advice|change))\b/i },
  { id: 'business', label: 'small business', term: 'small business marketing', words: 'business startup marketing advertising branding sales ecommerce shop store retail customer entrepreneur founder newsletter invoice accounting packaging',
    headline: /\b(small business(es)?|entrepreneurs?|start-?ups?|e-?commerce|social media marketing|content marketing|founders?|independent (shops?|retailers?))\b/i, not: /\bfounders? (dies|died|jailed|arrested)\b/i },
  { id: 'money', label: 'personal finance', term: 'personal finance', words: 'money finance budget budgeting saving investing investment tax mortgage loan debt pension insurance rent expense',
    headline: /\b(personal finance|budgeting|sav(e|ing) money|money[- ]saving|cost of living|credit cards?|savings accounts?|mortgages?|pensions?|side income|household bills?)\b/i },
  { id: 'tech', label: 'consumer technology', term: 'consumer technology', words: 'technology software app website browser phone smartphone laptop computer tablet keyboard gadget robot robotics coding programming developer database cybersecurity privacy password chatbot ai wearable charger battery',
    headline: /\b(smartphones?|laptops?|gadgets?|wearables?|smart ?watch(es)?|chatbots?|new apps?|app (updates?|launch(es)?)|software updates?|phone (tips|hacks|settings)|tech (tips|gifts?|reviews?))\b/i },
  { id: 'video', label: 'photo and video', term: 'video editing', words: 'photo photography photographer camera lens video filming filmmaking editing editor vlog vlogging vlogger animation drone lighting thumbnail streaming livestream',
    headline: /\b(photograph(y|ers?)|cameras?|filmmak(ing|ers?)|video(graphers?| editing| editors?)|content creators?|vlogg(ing|ers?)|drone footage)\b/i, not: /\b(security|surveillance|speed|cctv|traffic|body|hidden|caught on) ?-?cameras?\b|\bcaught on camera\b/i },
  { id: 'podcast', label: 'podcasting', term: 'podcasting', words: 'podcast podcasting podcaster interview episode narration audiobook radio host guest', headline: /\b(podcast(s|ing|ers?)?|audiobooks?)\b/i },
  { id: 'music', label: 'making music', term: 'learning music', words: 'music song singing singer guitar piano drumming violin concert songwriting choir melody synth',
    headline: /\b(guitar(s|ists?)?|piano|songwrit(ing|ers?)|music (lessons?|teachers?|makers?|production)|synths?|synthesi[sz]ers?|choirs?|home studios?)\b/i },
  { id: 'film', label: 'film and TV', term: 'movie recommendations', words: 'film movie cinema television documentary comedy trailer theatre theater', headline: /\b(movies?|films? to (watch|stream)|documentar(y|ies)|box office|tv shows?|trailers?)\b/i },
  { id: 'games', label: 'games', term: 'video games', words: 'game gaming gamer videogame console puzzle chess esports tabletop', headline: /\b(video ?games?|gam(ing|ers?)|game consoles?|board ?games?|tabletop|chess|puzzles?|esports)\b/i, not: /\bgambl/i },
  { id: 'books', label: 'books and writing', term: 'book recommendations', words: 'book reading novel library poetry writing writer journaling bookshop', headline: /\b(books? (to read|club|recommendations?|review)|book ?shops?|novels?|book clubs?|reading (list|challenge)|librar(y|ies)|journaling)\b/i },
  { id: 'sport', label: 'sport', term: 'sports training', words: 'sport football soccer basketball tennis golf baseball cricket rugby hockey climbing surfing skiing snowboarding skateboarding boxing', headline: /\b(grassroots (sport|football)|youth (sports?|football|soccer)|climbing (gyms?|walls?)|skateboard(ing|ers?)|surf(ing|ers?)|ski(ing|ers?)|snowboard(ing|ers?)|parkrun)\b/i },
  { id: 'cars', label: 'cars and driving', term: 'car maintenance', words: 'car vehicle motorcycle engine tyre tire garage driving motorbike charging truck van', headline: /\b(car (maintenance|repairs?|tips|buyers?|prices)|motorists?|electric (cars?|vehicles?)|used cars?|tyres?|mechanics?|driving (tips|lessons?))\b/i, not: /\bcar (crash|bomb|chase)\b/i },
  { id: 'social', label: 'friends and social plans', term: 'planning with friends', words: 'friend friendship dating relationship wedding marriage party birthday celebration gift gathering reunion social community neighbour neighbor roommate hosting invitation',
    headline: /\b(friendships?|friends? groups?|group chats?|making plans|part(y|ies) (planning|ideas|games)|gift (ideas|guides?)|dating (apps?|advice)|weddings?|hosting (tips|guests)|reunions?|dinner part(y|ies))\b/i },
  { id: 'housing', label: 'housing', term: 'home buying', words: 'property housing landlord tenant renting moving homeowner', headline: /\b(first-time buyers?|renters?|landlords?|tenants?|house prices|home ?buyers?|home ?owners?|moving house)\b/i },
  { id: 'nature', label: 'sustainable living', term: 'sustainable living', words: 'climate environment recycling sustainability sustainable energy solar waste reuse wildlife nature', headline: /\b(recycl(e|ing)|zero[- ]waste|sustainable (living|fashion|travel)|solar panels?|energy (saving|bills?)|reus(e|able)|wildlife)\b/i },
  { id: 'science', label: 'science', term: 'science explained', words: 'science space astronomy physics chemistry biology experiment telescope weather', headline: /\b(astronom(y|ers?)|stargaz(ing|ers?)|science (experiments?|explained|fair)|scientists (find|discover)|telescopes?|meteor showers?)\b/i },
];

/** Ordinary modifiers. They may travel next to a subject word, never on their own. */
const GENERAL = 'group solo small cheap easy quick simple beginner daily weekly weekend summer winter spring autumn indoor outdoor online offline local remote old new vintage modern noisy quiet broken budget healthy planning organising ideas idea tip guide advice mistake challenge comparison review routine checklist setup gear equipment tool date availability choosing booking design designing making building starting home portable electric wireless secondhand interactive visual short long busy shared';
const PEOPLE = 'friend parent student beginner creator owner designer developer engineer teacher founder traveller traveler gamer runner homeowner renter freelancer hobbyist enthusiast professional adult teen teenager people woman women men mum mom dad couple neighbour neighbor viewer listener podcaster musician photographer artist maker team manager worker family organiser organizer planner shopper buyer reader driver cyclist';

/** These describe the project's activity, not its subject, and make a search needlessly narrow. */
const FILLER = 'planning organising choosing booking design designing making building starting idea tip guide advice checklist routine review setup date availability';

const split = (s: string) => s.split(' ');
/** Exact spellings only (the word and its plural), so an unknown name that merely resembles a word is not let through. */
function forms(list: string): string[] { return split(list).flatMap((w) => [w, /(s|x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`]); }
const SUBJECT_OF = new Map<string, string[]>();
for (const s of SUBJECTS) for (const w of forms(s.words)) SUBJECT_OF.set(w, [...(SUBJECT_OF.get(w) ?? []), s.id]);
const GENERAL_SET = new Set(forms(GENERAL)), PEOPLE_SET = new Set(forms(PEOPLE)), FILLER_SET = new Set(forms(FILLER));

export const subjectsOf = (word: string): string[] => SUBJECT_OF.get(word) ?? [];
export const isSubjectWord = (word: string): boolean => SUBJECT_OF.has(word);
export const isFiller = (word: string): boolean => FILLER_SET.has(word);
export const isAudienceWord = (word: string): boolean => PEOPLE_SET.has(word);
export const isGeneric = (word: string): boolean => SUBJECT_OF.has(word) || GENERAL_SET.has(word) || PEOPLE_SET.has(word);
export const subject = (id: string): Subject => SUBJECTS.find((s) => s.id === id)!;

/** Words treated as the same when matching headlines on this computer. */
const SAME = ['travel trip vacation getaway', 'repair fix restore mend refurbish', 'friend group', 'audio stereo headphone earbud turntable amplifier microphone loudspeaker', 'cook recipe bake', 'phone smartphone', 'photo photography camera', 'workout exercise fitness', 'plan planning organise', 'cheap budget'];
const KIN = new Map<string, Set<string>>();
for (const g of SAME) { const set = new Set(split(g).map(stem)); for (const w of set) KIN.set(w, set); }
/** True when a headline names every part of the topic close together. Modifiers such as "home" or "easy" need not be repeated. */
export function headlineHas(term: string, title: string): boolean {
  const all = split(term), core = all.filter((w) => isSubjectWord(w) || w === 'group').map(stem), need = core.length ? core : all.map(stem);
  const words = stems(title), at = need.map((w) => words.flatMap((x, i) => (x === w || KIN.get(w)?.has(x) ? [i] : [])));
  return at.every((a) => a.length) && at[0].some((i) => at.every((a) => a.some((j) => Math.abs(i - j) <= 3)));
}
