/**
 * What CUT may do on somebody's site. Pure functions, so every rule is tested without a browser.
 *
 * Two rules hold a site safe, in this order:
 *
 *  1. CUT only reads. Whatever a page tries to send is refused, to every host, the user's own computer included: an admin
 *     page on localhost is as real as one on the internet. The user can mark a site on this computer or the private network
 *     as a demo CUT may change. Then its own writes pass, to exactly that origin, all but deletions. Public sites cannot be marked.
 *  2. Controls that CUT recognises as delete, pay, send, publish or sign out are not pressed, on a marked demo either.
 *
 * A button CUT knows nothing about ("Suggest a colour") may be pressed on a page that is only read. That is how CUT finds out
 * what a product does, and it is safe as far as rule 1 reaches: whatever the button sends is refused before it leaves the browser. No
 * list of words could make it safe, since a page may call its delete button anything, in any language.
 *
 * What rule 1 cannot see is a server that changes something when an address is merely read. Dashboards, routers and machines at home
 * do that, and no list of words finds them all: "/action?go=left" drives a robot. So on a local or private site nobody marked, a
 * press may ask the network for nothing new. Files pass, and so do addresses the page had read before CUT touched it and what CUT
 * typed into a search field itself. CUT also opens no page there by itself, except plain .html files.
 *
 * The words in acts.ts are what is left on public sites, where CUT is signed in nowhere, and on a marked demo. They also keep a failed
 * deletion out of a film. That is why only a person may mark a demo, and is told that they can miss something.
 */
import { isLocalHost, isThisComputer, plainHost } from '@cut/core';
import { actsIn, actsOf, deletesIn, isFile, ORDERS, ordersIn, type Reach } from './acts.ts';
import { SiteError } from './errors.ts';
import { graphQlBody, isGraphQlPath, isGraphQlRead, operationsOf } from './graphql.ts';

export { isGraphQlRead, isLocalHost };

// ───────────────────────────── addresses ─────────────────────────────

export function parseSiteUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new SiteError('bad-url', 'Paste the address of a website first.');
  const local = isLocalHost(raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, ''));
  // "localhost:3000" would otherwise parse as a URL with the scheme "localhost:".
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : /^(mailto|javascript|data|file|about|blob|tel):/i.test(raw) ? raw : `${local ? 'http' : 'https'}://${raw}`;
  let url: URL;
  try { url = new URL(withScheme); } catch { throw new SiteError('bad-url', `"${raw.slice(0, 120)}" is not a web address.`, 'Use an address like https://example.com or http://localhost:3000.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SiteError('bad-url', `CUT opens web pages only, and "${url.protocol}" is not one.`, 'Use an address that starts with http:// or https://.');
  if (url.username || url.password) throw new SiteError('bad-url', 'The address contains a user name or password. Remove it and try again.', 'CUT does not sign in to sites.');
  // A name without a dot can be a computer in the same network, but a single word is far more often an address somebody has not finished.
  if (/^[^.:/?#\s]+([/?#]|$)/.test(raw) && !isThisComputer(url.hostname)) throw new SiteError('bad-url', `"${url.hostname}" is not a complete web address.`, 'Use an address like https://example.com or http://localhost:3000.');
  return url;
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** True when `next` is still the site the user supplied: same origin, or the same host after adding https or www. */
export function sameSite(next: URL, supplied: URL): boolean {
  if (next.origin === supplied.origin) return true;
  if (bareHost(next.hostname) !== bareHost(supplied.hostname)) return false;
  // A different explicit port is a different application, even on one host.
  if (next.port !== supplied.port) return false;
  return next.protocol === supplied.protocol || (supplied.protocol === 'http:' && next.protocol === 'https:');
}

/** Endings under which every customer of a host gets a name of their own, so two sites there are strangers. */
const SHARED = ['co.uk', 'a.run.app', 'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'onrender.com', 'fly.dev', 'surge.sh', 'glitch.me', 'replit.app', 'repl.co', 'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'ngrok.io', 'ngrok.app', 'ngrok-free.app', 'trycloudflare.com', 'loca.lt', 'deno.dev', 'webflow.io', 'wixsite.com', 'myshopify.com', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'lovable.app', 'framer.app', 'framer.website', 'notion.site', 'carrd.co', 'streamlit.app', 'hf.space'];

/** The part of a host name one owner registers: "example.co.uk" for "api.shop.example.co.uk". Numeric addresses belong to nobody else. */
export function registrableDomain(hostname: string): string {
  const h = plainHost(hostname);
  if (h.includes(':') || /^[\d.]+$/.test(h) || /\.amazonaws\.com$/.test(h)) return h;
  const labels = h.split('.'), ending = SHARED.find((x) => h.endsWith(`.${x}`));
  const own = ending ? ending.split('.').length + 1 : /\.(co|com|net|org|gov|edu|ac|or|ne|go|gob|nom|ltd|plc|me)\.[a-z]{2}$/.test(h) ? 3 : 2;
  return labels.slice(-own).join('.');
}

/** Hosts one owner answers for: the same name on any port, names under one registered domain, and every name of this computer. */
export function sameOwner(a: string, b: string): boolean {
  return (isThisComputer(a) && isThisComputer(b)) || registrableDomain(a) === registrableDomain(b);
}

/**
 * What the user marked as demos CUT may change: a list of origins, `true` for the site at hand, or a function that is asked about an origin
 * before every request, so that permission taken back ends at once. Only sites on this computer or the private network count.
 */
export type MayChange = boolean | readonly string[] | ((origin: string) => boolean);
export function isDemo(site: URL, marked: MayChange | undefined): boolean {
  if (!marked || !isLocalHost(site.hostname)) return false;
  if (typeof marked === 'function') return marked(site.origin) === true;
  return marked === true || marked.some((m) => { try { return new URL(m).origin === site.origin; } catch { return false; } });
}

// ───────────────────────────── requests ─────────────────────────────

export interface RequestInfo {
  url: string; method: string; resourceType: string; isMainNavigation: boolean; postData?: string | null;
  /** Names in lower case. */
  headers?: Record<string, string>;
  /** CUT has pressed or typed something on this page since it was opened, so the request may be the answer to that. */
  afterPress?: boolean;
  /** The page had already asked for this address by itself, before CUT touched anything. */
  known?: boolean;
  /** What CUT has typed into search fields of this page. */
  typed?: ReadonlySet<string>;
}
/**
 * write: could change something. leaves: opens another site. action: an address that does something when it is opened.
 * tracker: reports on visitors. elsewhere: data from another host. inside: a public page reaching into this computer or its network.
 */
export type BlockKind = 'write' | 'leaves' | 'action' | 'tracker' | 'elsewhere' | 'inside' | 'other';
export interface Refusal { allow: false; kind: BlockKind; reason: string }
export type RequestDecision = { allow: true; /** Goes to another host, which is not told where the visitor is. */ hideReferrer?: true } | Refusal;

const READS = /^(GET|HEAD|OPTIONS)$/;
/**
 * The method a server will act on. Many read another one than the browser used, from a header, from "?_method=DELETE" or from a field of
 * the form. Whatever would change more counts.
 */
export function realMethod(r: Pick<RequestInfo, 'url' | 'method' | 'postData' | 'headers'>): string {
  const said: (string | null | undefined)[] = ['x-http-method-override', 'x-http-method', 'x-method-override'].map((h) => r.headers?.[h]);
  try { for (const [k, v] of new URL(r.url).searchParams) if (/^(_method|_?http_?method|x-http-method(-override)?)$/i.test(k)) said.push(v); } catch { /* judged by the rest */ }
  for (const re of [/(?:^|&)_method=(\w+)/i, /"_method"\s*:\s*"(\w+)"/i, /name="_method"\r?\n\r?\n(\w+)/i]) said.push(re.exec(r.postData ?? '')?.[1]);
  const all = [r.method, ...said.filter((x): x is string => Boolean(x?.trim()))].map((m) => m.trim().toUpperCase());
  return all.find((m) => m === 'DELETE') ?? all.find((m) => !READS.test(m)) ?? all[0];
}

/** Whether a request to a marked demo counts as a change. */
export const wouldChange = (r: Pick<RequestInfo, 'url' | 'method' | 'postData' | 'headers'>): boolean => {
  if (READS.test(realMethod(r))) return false;
  try { return !(isGraphQlPath(new URL(r.url).pathname) && isGraphQlRead(r.postData)); } catch { return true; }
};

/** Services whose business is to report on visitors, and what they answer to on hosts that also do other things. */
const TRACKERS = new Set(`google-analytics.com googletagmanager.com doubleclick.net googlesyndication.com googleadservices.com analytics.google.com connect.facebook.net hotjar.com hotjar.io segment.com segment.io mixpanel.com mxpnl.com
amplitude.com heap.io heapanalytics.com fullstory.com clarity.ms plausible.io posthog.com matomo.cloud nr-data.net newrelic.com sentry.io sentry-cdn.com bugsnag.com datadoghq.com datadoghq-browser-agent.com logrocket.com logrocket.io lr-ingest.io mouseflow.com
crazyegg.com luckyorange.com inspectlet.com smartlook.com quantserve.com quantcount.com scorecardresearch.com chartbeat.com chartbeat.net parsely.com statcounter.com cloudflareinsights.com vercel-insights.com va.vercel-scripts.com usefathom.com simpleanalytics.com
simpleanalyticscdn.com umami.is goatcounter.com pirsch.io mc.yandex.ru kissmetrics.com rudderstack.com snowplowanalytics.com pendo.io branch.io appsflyer.com adjust.com criteo.com criteo.net taboola.com outbrain.com adroll.com adsrvr.org adnxs.com
optimizely.com contentsquare.net rollbar.com raygun.io trackjs.com zoominfo.com zi-scripts.com 6sc.co clearbit.com bizible.com piwik.pro etracker.com etracker.de xiti.com at-o.net cxense.com permutive.com rlcdn.com casalemedia.com
rubiconproject.com pubmatic.com openx.net amazon-adsystem.com adform.net teads.tv smartadserver.com hm.baidu.com cnzz.com umeng.com statsig.com statsigapi.net featureassets.org
bat.bing.com px.ads.linkedin.com snap.licdn.com ads-twitter.com analytics.twitter.com ads.twitter.com analytics.tiktok.com sc-static.net tr.snapchat.com ct.pinterest.com alb.reddit.com hs-analytics.net hs-scripts.com track.hubspot.com munchkin.marketo.net
pardot.com omtrdc.net demdex.net 2o7.net everesttech.net bluekai.com krxd.net moatads.com klaviyo.com customer.io braze.com iterable.com onesignal.com`.split(/\s+/));
const TRACKING_PATHS: [host: RegExp, path: RegExp][] = [[/(^|\.)facebook\.com$/, /^\/tr\b/], [/(^|\.)google\.[a-z.]+$/, /^\/(ads|pagead|ccm|g\/collect|gtag|measurement)\b/], [/(^|\.)linkedin\.com$/, /^\/(px|li\/track)\b/], [/^t\.co$/, /^\/i\/adsct/], [/(^|\.)redditstatic\.com$/, /^\/ads\b/], [/(^|\.)reddit\.com$/, /^\/rp\.gif/]];

/** True for hosts and addresses that exist to report on visitors, the known ones and those that say so in their name. */
export function isTracker(url: URL): boolean {
  const h = url.hostname.toLowerCase(), labels = h.split('.');
  if (labels.some((_, i) => TRACKERS.has(labels.slice(i).join('.')))) return true;
  if (TRACKING_PATHS.some(([host, path]) => host.test(h) && path.test(url.pathname))) return true;
  return /(^|[.-])(analytics|telemetry|tracking|trackers?|clickstream)([.-]|$)|^(metrics|stats|pixel|px|beacons?)\./.test(h);
}

/**
 * The action an address performs when it is merely opened, such as "delete" for /users/3/delete, or null. What the user's own address
 * already says is not held against the pages below it. See acts.ts for how far each reach goes.
 */
export function actionInAddress(url: URL, supplied: URL, reach: Reach = 'wide'): string | null {
  const said = actsOf(url, reach);
  if (!said.length) return null;
  const given = new Set(actsOf(supplied, 'wide'));
  return said.find((w) => !given.has(w)) ?? null;
}

export const LEAVES_SITE = 'it leaves the site you gave CUT';
/** What a page needs from other hosts to look the way it does. Data is not among it. */
const LOOKS = new Set(['stylesheet', 'font', 'image', 'media', 'texttrack', 'script', 'manifest', 'document']);

/** A GraphQL server also takes its document in the address, and some act on a mutation there. */
const asksToChange = (url: URL): boolean => [...url.searchParams].some(([k, v]) => /\b(mutation|subscription)\b/i.test(v) && (k.toLowerCase() === 'query' && isGraphQlPath(url.pathname) ? operationsOf(v)?.every((o) => o.kind === 'query') !== true : operationsOf(v)?.some((o) => o.kind !== 'query') === true));

/** Libraries, fonts and pictures everybody uses. These hosts hand out files under the names their makers gave them, "remove-markdown" and "upload/boat" among them, and do nothing else. */
const SHELVES = /(^|\.)(unpkg\.com|jsdelivr\.net|esm\.(sh|run)|skypack\.dev|jspm\.(io|dev)|cdnjs\.cloudflare\.com|bootstrapcdn\.com|fonts\.(googleapis|gstatic)\.com|use\.typekit\.net|res\.cloudinary\.com|images\.unsplash\.com|imgix\.net|images\.ctfassets\.net|cdn\.sanity\.io)$/;

/** One address, however often it is asked for: without its fragment and without the numbers that only keep an answer from being remembered. */
export function sameAddress(url: string): string {
  try {
    const u = new URL(url);
    for (const [k, v] of [...u.searchParams]) if (/^(\d{10,}|0?\.\d{5,})$/.test(v) || k === '_') u.searchParams.delete(k);
    return u.origin + u.pathname + u.search;
  } catch { return url; }
}
const SEARCH_FIELD = /^(q|query|s|search|search_?(term|text|query)|terms?|keywords?|kw|filter|find)$/i;
/** A field that looks something up. */
export const isSearchField = (f: Pick<ControlFacts, 'role' | 'type' | 'name' | 'inputName'>): boolean => f.role === 'searchbox' || f.type === 'search' || SEARCH_FIELD.test(f.inputName ?? '') || /^(search|find|filter|look up)\b/i.test(f.name);
/** Looks up exactly what CUT typed, or the beginning of it while it was typing. */
function looksUp(url: URL, typed: ReadonlySet<string> | undefined): boolean {
  const said = [...url.searchParams].filter(([k]) => SEARCH_FIELD.test(k)).map(([, v]) => v.trim()).filter(Boolean);
  return said.length === 1 && typed?.has(said[0]) === true;
}
/** Lies on the server ready to be handed out: a picture, a script, or a page that is a file itself. */
const isPlainFile = (url: URL, type: string): boolean => (type === 'document' ? /\.html?$/i.test(url.pathname) && !url.search : isFile(url) && (/^(script|stylesheet|font)$/.test(type) || [...url.searchParams.keys()].every((k) => ABOUT_A_FILE.test(k))));
/** What an address may add to a picture: which version, how large. Anything else may be an order that only looks like a picture. */
const ABOUT_A_FILE = /^(v|ver|version|rev|hash|h|w|width|height|size|dpr|q|quality|fit|format|fm|auto|t|ts|_|cb|import|url|raw|inline)$/i;

/** Decides about one request of a page. `demo` is true for a site the user marked as one CUT may change. */
export function decideRequest(r: RequestInfo, supplied: URL, demo = false): RequestDecision {
  const no = (kind: BlockKind, reason: string): Refusal => ({ allow: false, kind, reason });
  let url: URL;
  try { url = new URL(r.url); } catch { return no('other', 'the address is not valid'); }
  if (r.isMainNavigation) {
    if (url.protocol === 'about:') return { allow: true };
    if (!sameSite(url, supplied)) return no('leaves', LEAVES_SITE);
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return { allow: true };
  if (!/^(https?|wss?):$/.test(url.protocol)) return no('other', `${url.protocol} addresses are not opened`);

  const local = isLocalHost(supplied.hostname), near = sameOwner(url.hostname, supplied.hostname);
  if (!local && isLocalHost(url.hostname)) return no('inside', 'a public page may not reach into this computer or its network');
  if (!near && isTracker(url)) return no('tracker', 'it reports on visitors');

  const method = realMethod(r), own = demo && local && url.origin === supplied.origin;
  if (!READS.test(method)) {
    const asks = method === 'POST' && isGraphQlPath(url.pathname) ? graphQlBody(r.postData) : null, reads = asks !== null && asks.every((o) => o.kind === 'query');
    if (own && !reads) {
      // A deletion never has to be recognised by its name when it says so itself.
      if (!/^(POST|PUT|PATCH)$/.test(method)) return no('write', `${method} requests are refused on a demo too`);
      const act = actionInAddress(url, supplied, 'never') ?? deletesIn(url.pathname, r.postData) ?? [...(graphQlBody(r.postData) ?? []).flatMap((o) => o.fields), ...ordersIn(r.postData)].flatMap((said) => actsIn(said, 'never'))[0];
      return act ? no('action', `it says what CUT leaves alone on a demo too ("${act}")`) : { allow: true };
    }
    if (r.resourceType === 'ping') return no('write', 'tracking pings are not sent');
    // The same site, under any of its names. Another program on this computer is not it, unless it goes by the same name.
    if (!reads || registrableDomain(url.hostname) !== registrableDomain(supplied.hostname)) return no('write', demo ? `${method} requests may go only to the demo you marked` : `${method} requests could change something`);
  } else if (asksToChange(url)) return no('write', 'the address asks a GraphQL server to change something');

  const first = r.resourceType === 'document' ? 'early' as const : 'sure' as const, act = SHELVES.test(url.hostname) ? null : actionInAddress(url, supplied, own ? 'never' : first);
  if (act) return no('action', `the address does something when it is opened ("${act}")`);
  const inside = local && isLocalHost(url.hostname), wide = r.afterPress && !own && (near || local) && !SHELVES.test(url.hostname) ? actionInAddress(url, supplied, 'wide') : null;
  if (wide) return no('write', `its address says that it changes something ("${wide}")`);
  if (r.afterPress && inside && !demo && !r.known && !isPlainFile(url, r.resourceType) && !looksUp(url, r.typed)) return no('write', 'it answers something CUT pressed, and a server in your network may act on it');
  if (near) return { allow: true };

  if (!LOOKS.has(r.resourceType)) {
    // Many public sites keep their texts in a content service under another name. What only reads may be read there.
    return !local && r.resourceType !== 'websocket' ? { allow: true } : no('elsewhere', 'it is data from another host');
  }
  if (!local) return { allow: true };
  // A picture or script whose address names the local page tells a stranger what is being built here.
  let said = url.search + url.pathname; try { said = decodeURIComponent(said); } catch { /* compared as it is */ }
  return said.includes(supplied.host) ? no('tracker', 'it tells another host about your local page') : { allow: true, hideReferrer: true };
}

// ───────────────────────────── controls ─────────────────────────────

export interface ControlFacts {
  role: string; name: string; tag: string; type?: string; href?: string | null; disabled?: boolean;
  autocomplete?: string; inputName?: string; download?: boolean;
  /** aria-pressed, when the control has it. */
  pressed?: boolean | null;
  /** Names it goes by without showing them: id, class, title, the icon in it, the function it calls. */
  hints?: string;
  /** One of several alike buttons, one for each entry of a list or table. */
  perRecord?: boolean;
  /** Present when the control belongs to a form. */
  form?: { method: string; action: string; hasPassword: boolean; fields: string[]; fieldTypes: string[] } | null;
}
export type ControlKind = 'toggle' | 'choice' | 'text' | 'number' | 'date' | 'range' | 'select' | 'color' | 'tab' | 'disclosure' | 'step' | 'button' | 'link' | 'other';
export interface ControlVerdict { allow: boolean; kind: ControlKind; reason?: string }

/** Whole words in any script; `\b` only knows the English alphabet. Chinese, Japanese and Korean write without gaps, so theirs match anywhere. */
const words = (w: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${w})(?![\\p{L}\\p{N}])`, 'iu');
const THINGS = 'data ?bases?|databases?|db|data|tables?|records?|rows?|queues?|caches?|histor(?:y|ies)|logs?|storage|inbox|sessions?|index(?:es)?|environments?|servers?|system|devices?|cluster|settings|accounts?|users?|customers?|everything';

/** Each pattern names something a stranger's software should never do for you. Checked against name, id and label. */
type Rule = [pattern: RegExp, why: string];
const NEVER: Rule[] = [
  [/\b(log|sign)[\s-]?(in|on|out|off|up)\b|\bregister\b|\bcreate (an |your |my )?account\b|\bjoin (now|free|us|the)\b|\bcontinue with\b|\bauthori[sz]e\b|\bconnect (your |my )?(wallet|account|google|github|slack)\b/i, 'it is about an account'],
  [/\b(end|close) (the |my |this )?session\b|\bswitch (user|account)s?\b/i, 'it is about an account'],
  [words('anmelden|einloggen|abmelden|ausloggen|registrieren|(?:se )?(?:dé)?connecter|(?:dé)?connexion|s[’\']inscrire|iniciar sesión|cerrar sesión|registrarse|accedi|esci|disconnetti|registrati|iniciar sessão|sair|cadastrar|inloggen|uitloggen|afmelden|logga (?:in|ut)|log(?:g)? (?:ind|ud|inn|ut)|zaloguj|wyloguj|войти|выйти'), 'it is about an account'],
  [/ログイン|ログアウト|登录|登入|登出|退出登录|注册|注销|로그인|로그아웃/, 'it is about an account'],
  [/\b(pay|buy|purchase|checkout|check out|place (an |your |my )?order|order now|add to (cart|bag|basket)|donate|subscribe|upgrade|start (my |your |a )?(free )?trial|redeem|bid|invest|transfer|withdraw|deposit|(leave|send|give) a tip)\b/i, 'it could spend money'],
  [/\bcharge (the |my |this |a |your )?(card|account|customer|now)\b|^\W*charge\W*$|^\W*tip\b.*\d/i, 'it could spend money'],
  [words('zur kasse|kasse|aufladen|überweisen|valider la commande|passer (?:la )?commande|finalizar (?:la )?compra|(?:vai )?alla cassa|afrekenen|naar kassa|till kassan|do kasy|commandez|bestel'), 'it could spend money'],
  [words('(?:be)?zahlen|kaufen|bestellen|in den warenkorb|payer|acheter|commander|ajouter au panier|pagar|comprar|añadir al carrito|paga|acquista|compra|adicionar ao carrinho|betalen|kopen|betala|betal|köp|køb|kjøp|zapłać|kup|оплатить|купить'), 'it could spend money'],
  [/支払|購入|カートに|支付|付款|购买|購買|加入购物车|결제|구매/, 'it could spend money'],
  [/\b(delete|remove|destroy|erase|wipe|unpublish|deactivate|unsubscribe|opt[\s-]?out|close (my |your )?account|cancel (my |your |this |the )?(plan|subscription|membership|booking|reservation|appointment|meeting|event|order|payment|transfer|invoice|account)|revoke|empty (the )?(trash|bin|cart|queue|cache|table|inbox|folder)|discard)\b/i, 'it could delete something'],
  [/\bdel\b|\bget rid of\b|[🗑🚮]/iu, 'it could delete something'],
  [words('löschung|storno|storniert|verwerfen|papierkorb|weg damit|raus damit|corbeille|jeter|papelera|descartar|cestino|scarta|lixeira|prullenbak|weggooien|papperskorg|papirkurv|kasta|roskakori|kosz(?:a|yka)?|odrzuć|корзин[ау]|выбросить'), 'it could delete something'],
  [words('löschen|entfernen|kündigen|stornieren|supprimer|effacer|retirer|résilier|eliminar|borrar|quitar|elimina|cancella|rimuovi|excluir|apagar|remover|verwijderen|wissen|radera|ta bort|slett?|fjern|usuń|skasuj|удалить|стереть|sil|poista'), 'it could delete something'],
  [/削除|删除|刪除|삭제|حذف|מחק|ゴミ箱|回收站|垃圾桶|휴지통/, 'it could delete something'],
  [/\b(enable|allow|turn on) (notifications?|location|camera|microphone)\b|\buse my location\b/i, 'it asks for a permission'],
];
/** Buttons act at once, so they are held to more rules than a tab or checkbox that only happens to be called "Reviews" or "Email". */
const NEVER_PRESS: Rule[] = [
  [/\b(send|post|publish|tweet|share|message|comment|reply|e[\s-]?mail|invite|contact|submit|apply (now|for|to)|report|follow|like|vote|upvote|rate|review|request (a )?(demo|quote|access|callback)|book|reserve|rsvp|get in touch|notify me|join (the )?(waitlist|newsletter)|go live|make (it |this )?public|resend)\b/i, 'it could send or publish something'],
  [/\b(broadcast|announce|notify|remind|say (it|something|hello|hi)|(send|wave|say|speak|talk|write) to|to (everyone|everybody|the (whole )?team|all users))\b|[✉📧📨📩📤]/iu, 'it could send or publish something'],
  [words('abschicken|antworten|kommentieren|buchen|reservieren|freigeben|(?:erneut |noch ?mal )?mahnen|mahnung|erinnern|répondre|commenter|réserver|relancer|responder|comentar|reservar|avisar|recordar|rispondi|commenta|prenota|avvisa|beantwoorden|reageren|reserveren|boeken|herinneren|svara|svar|boka|påminn|odpowiedz|zarezerwuj|przypomnij|ответить|забронировать|напомнить'), 'it could send or publish something'],
  [words('(?:ab)?senden|verschicken|veröffentlichen|teilen|einladen|envoyer|publier|partager|inviter|enviar|publicar|compartir|compartilhar|invia|pubblica|condividi|verzenden|versturen|publiceren|delen|skicka|publicera|dela|wyślij|opublikuj|udostępnij|отправить|опубликовать|поделиться'), 'it could send or publish something'],
  [/送信|投稿|公開|共有|返信|予約|发送|發送|发布|發佈|分享|提交|回复|预订|보내기|전송|게시|공유|답장|예약/, 'it could send or publish something'],
  [/\b(download|upload|install|export|import|print|save (to|as)|deploy|redeploy|attach|choose file|browse files)\b/i, 'it moves files or changes something outside the page'],
  [/\b(call|dial)\b.*\d/i, 'it would start a call'],
  // What an administrator does. A game loses its "Restart" to this, which costs a demonstration and never a record.
  [/\b(truncate|purge|flush|(un)?archive|trash|approve|reject|deny|refund|(un)?suspend|(un)?ban|terminate|kill|restart|reboot|shut ?down|roll ?back|overwrite|expire|unlink|evict|uninstall|decommission|impersonate|charge ?back|factory reset|migrate|re ?index)\b/i, 'it could change records or stop something that is running'],
  [/^\W*(merge|disable|confirm|block|void|sync)( now| all| selected)?\W*$|^(yes,? )?confirm\b|\bsync (now|all)\b/i, 'it could change records'],
  [/\bmerge (pull|branch|into|accounts?|records?|duplicates|customers?|contacts?|request)\b|\bdisable (?!(dark|light|night|sounds?|audio|music|animations?|motion|effects?|grid|snap\w*|hints?|tooltips?|captions?|subtitles?|preview)\b)|\bblock (users?|accounts?|cards?|ip|senders?|numbers?)\b|\bvoid (the |this )?(invoice|payment|order|transaction)\b|\bforce (push|stop|sync|update|quit)\b|\baccept (the |this )?(offer|quote|invit\w+|order|payment|request)\b|\bsign (here|documents?|contracts?|agreements?)\b/i, 'it could change records'],
  [new RegExp(`\\b(reset|clear|drop|empty|flush|wipe|rebuild|restore) (the |all |my |your |this |demo |test |sample )*(${THINGS})\\b|^(reset|clear) all$|\\bmove to (the )?(bin|trash|archive|junk|spam)\\b`, 'i'), 'it could delete something'],
  [/\brun (the |a |an |all |this )?((data ?base |db |data )?migrations?|jobs?|back ?ups?|clean ?ups?|scripts?|payroll|payouts?|billing|cron|commands?)\b|\bstop (the |this |all )?(containers?|servers?|services?|instances?|workers?|jobs?|process(es)?|vms?|machines?|tasks?|pods?|nodes?|clusters?|deployments?|builds?|campaigns?)\b|\b(rotate|regenerate|renew|roll) (the |my |your |all |api |secret )*(keys?|secrets?|tokens?|credentials?|certificates?|passwords?)\b|\b(promote|demote|grant) (to|user|access|role|admin)\b/i, 'it could change something that is running'],
];
/**
 * Held against buttons on a marked demo only. Elsewhere "Clear" and "Reset" may be tried, because what they send is refused. There it is
 * saved, and an emptied list is as gone as a deleted one.
 */
const HARMLESS_CLEAR = /\b(clear|reset) (the |all |my |this )*(filters?|search|selection|view|zoom|sort(ing)?|inputs?|fields?|form|text|board|canvas|drawing|sketch|calculator|highlights?|screen|display|timer|clock|colou?rs?)\b/i;
const NEVER_ON_DEMO: Rule[] = [
  [/^\W*(×|✕|✖|✗|✘|❌|❎|🗙|⨯|⨉|x)\W*$/iu, 'a cross can mean that it deletes something'],
  [/\b(clear|drop|empty|reset|clean( ?up)?|cancel|undo all|start over)\b/i, 'it could delete something'],
  [words('leeren|zurücksetzen|abbrechen|aufräumen|vider|réinitialiser|annuler|nettoyer|vaciar|anular|limpiar|reiniciar|cancelar|svuota|pulisci|annulla|reimposta|esvaziar|limpar|redefinir|leegmaken|annuleren|töm|rensa|tøm|ryd|avbryt|tyhjennä|peruuta|wyczyść|opróżnij|anuluj|vymazat|zrušit|temizle|iptal|очистить|сбросить|отменить'), 'it could delete something'],
  [/清空|空にする|リセット|取消|重置|비우기|초기화|취소/, 'it could delete something'],
  [/^\W*(exit|leave|quit)\b|\b(leave|quit) (the |this )?(team|group|room|project|workspace|game)\b/i, 'it could end or leave something'],
  [words('beenden|verlassen|quitter|salir|sair|esci|afsluiten|avsluta|afslut|zakończ|выйти'), 'it could end or leave something'],
  [/^\W*[$£€¥]\s?\d[\d.,]*\W*$|^\W*\d[\d.,]*\s?[$£€¥]\W*$/u, 'it could spend money'],
  [/^\W*(➤|✈|📢|📣)\W*$|\b(ping|forward to|launch|release|ship it|go live)\b/iu, 'it could send or publish something'],
];
/** What icons and class names call a deletion, besides the words for it. */
const ICONS = /(?<![\p{L}])(trash|bin|garbage|dustbin|wastebasket|rubbish)(?![\p{L}])/iu, DANGER = /(?<![\p{L}])(danger|destructive)(?![\p{L}])/iu;
/** Why the names a control does not show speak against it, or null. */
export function hintAgainst(hints: string, demo: boolean): string | null {
  const parted = hints.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  if (ICONS.test(parted) || actsIn(hints, 'deletes').some((w) => w !== 'clear')) return 'its icon or its name in the page says that it deletes something';
  if (!demo) return null;
  return DANGER.test(parted) || actsIn(hints, 'never').some((w) => w !== 'clear') ? 'its icon or its name in the page says that it deletes, pays or sends something' : null;
}
/** Labels that say the button computes or shows something on the page itself. */
export const COMPUTES = /\b(calculate|calc|convert|compute|generate|solve|find|check|compare|estimate|analy[sz]e|shuffle|randomi[sz]e|roll|spin|flip|draw|mix|reveal|preview|simulate|surprise|try|translate|format|encode|decode|sort|filter|search|swap|go|run|start|play|next|previous|show|see|toggle|switch|add|plus|minus|increase|decrease|reset|clear|build|make|create|pick|plan|split|count|match|test|measure|score|update|apply filters?)\b|^[+\-−–=→←▶]$/i;
const PERSONAL_FIELD = /\b(e[\s-]?mail|phone|tel|mobile|address|street|postcode|zip|card|cvc|cvv|iban|account number|ssn|passport|surname|last ?name|full ?name|first ?name|password|passcode|otp|username|company)\b/i;
const PERSONAL_AUTOCOMPLETE = /^(name|given-name|family-name|email|username|new-password|current-password|one-time-code|organization|street-address|address-|country|postal-code|cc-|tel|bday|url|photo)/i;

export function neverTouch(label: string, kind: ControlKind = 'button', demo = false): string | null {
  const button = kind === 'button' || kind === 'other' || kind === 'step', rules = [...NEVER, ...(button ? NEVER_PRESS : []), ...(button && demo && !HARMLESS_CLEAR.test(label) ? NEVER_ON_DEMO : [])];
  return rules.find(([re]) => re.test(label))?.[1] ?? null;
}

function kindOf(c: ControlFacts): ControlKind {
  const role = c.role, type = (c.type ?? '').toLowerCase();
  if (c.tag === 'a' || role === 'link') return 'link';
  if (role === 'checkbox' || role === 'switch' || role === 'menuitemcheckbox') return 'toggle';
  if (role === 'radio' || role === 'option' || role === 'menuitemradio') return 'choice';
  if (role === 'tab') return 'tab';
  if (role === 'slider' || type === 'range') return 'range';
  if (role === 'combobox' && c.tag === 'select' || c.tag === 'select') return 'select';
  if (type === 'color') return 'color';
  if (['date', 'time', 'datetime-local', 'month', 'week'].includes(type)) return 'date';
  if (role === 'spinbutton' || type === 'number') return 'number';
  if (c.tag === 'textarea' || role === 'textbox' || role === 'searchbox' || role === 'combobox') return 'text';
  if (c.tag === 'summary') return 'disclosure';
  if (c.pressed !== undefined && c.pressed !== null) return 'toggle';
  if (role === 'button' || c.tag === 'button') return 'button';
  return 'other';
}

/** A link as it stands on a page. */
export interface LinkFacts {
  url: URL; text: string;
  /** In the page's navigation, or in its own header or footer. */
  landmark?: boolean;
  /** In a table, a list of entries or another row of alike things. */
  record?: boolean;
  /** It wraps a button or is dressed as one. */
  button?: boolean;
}
/** "/customers/3" shows a customer, "/customers/3/anything" may do something with it. */
const actsOnRecord = (url: URL): boolean => { const p = url.pathname.split('/').filter(Boolean); return p.some((x, i) => i > 0 && /\p{L}/u.test(x) && /\d/.test(p[i - 1]) && !/^v\d+(\.\d+)*$/i.test(p[i - 1])); };
/** Words that step through a queue, as "/queue/next" does. A button may say them, a link CUT opens by itself may not. */
const STEPS = /\b(next|previous|prev|skip|start over|again|take (it |this )?(out|in|off))\b/i;
/**
 * Whether CUT may open a link by itself while it reads a site. Words alone cannot settle that: "Haken dran" is on no list, and "Build now"
 * stands in a navigation. So on this computer and the private network only pages that are files count. On a marked demo the links of the
 * site's own navigation do too, but none that stands beside an entry or names one.
 */
export function mayOpen(l: LinkFacts, supplied: URL, demo = false): boolean {
  if (l.button || !mayFollow(l.url, l.text, supplied) || !/[\p{L}\p{N}]/u.test(l.text) || actsIn(l.text, 'wide').length || STEPS.test(l.text)) return false;
  if (!isLocalHost(supplied.hostname) || isPlainFile(l.url, 'document')) return true;
  return demo && l.landmark === true && !l.record && !actsOnRecord(l.url) && ![...l.url.searchParams.keys()].some((k) => ORDERS.test(k));
}
/** Whether a page found through a link may be opened once more, going by its address alone: shots of it may be older than the rules above. */
export const mayReopen = (url: URL, site: URL): boolean => !isLocalHost(site.hostname) || actionInAddress(url, site) === null;
/** Whether a link inside something CUT presses may come along with it: not when its words or its address say that opening it does something. */
export const mayFollow = (url: URL, label: string, supplied: URL): boolean => neverTouch(label) === null && actionInAddress(url, supplied) === null;

const REFUSES = /\b(reject|decline|refuse|deny|disagree|only (necessary|essential|required)|(necessary|essential|required) (cookies )?only|no,? thanks|continue without)\b/i, CLOSES = /^(close|dismiss|got it|hide|×|x|✕)$/i;
/** How well a button turns a cookie notice down: 2 when it refuses, 1 when it only closes, 0 when it would accept or does something else. */
export const turnsNoticeDown = (name: string): 0 | 1 | 2 => (REFUSES.test(name) ? 2 : CLOSES.test(name) ? 1 : 0);

/** Names that differ only in their numbers belong to one control: "Basket (2)" was "Basket (1)" a moment ago. Any other word makes it another control. */
export const sameName = (a: string, b: string): boolean => { const plain = (s: string) => s.replace(/\d+([.,:]\d+)*/g, '0').replace(/\s+/g, ' ').trim(); return plain(a) === plain(b); };

/**
 * Decides whether CUT may operate a control, from what the control says about itself. Asked when a page is planned, and again right
 * before every touch, because the page may have changed in between. `demo` is true where what it does would be saved.
 */
export function classifyControl(c: ControlFacts, supplied: URL, demo = false): ControlVerdict {
  const kind = kindOf(c);
  const no = (reason: string): ControlVerdict => ({ allow: false, kind, reason });
  const type = (c.type ?? '').toLowerCase();
  const label = c.name.replace(/[_-]+/g, ' ');
  if (c.disabled) return no('it is switched off');
  if (type === 'password') return no('it asks for a password');
  if (type === 'file') return no('it asks for a file');
  if (c.download) return no('it downloads a file');
  if (kind === 'link') return no('links are followed only while reading the site');

  const typed = kind === 'text' || kind === 'number' || kind === 'date' || kind === 'select';
  if (typed) {
    if (type === 'email' || type === 'tel') return no('it asks for personal details');
    if (c.autocomplete && PERSONAL_AUTOCOMPLETE.test(c.autocomplete)) return no('it asks for personal details');
    if (PERSONAL_FIELD.test(label) || (c.inputName && PERSONAL_FIELD.test(c.inputName.replace(/[_-]+/g, ' ')))) return no('it asks for personal details');
  } else if (kind !== 'range') {
    const button = kind === 'button' || kind === 'other', why = neverTouch(label, kind, demo) ?? (button && c.hints ? hintAgainst(c.hints, demo) : null);
    // "Remove 1 guest" on a stepper is still refused: the label is all we have to go on.
    if (why) return no(why);
    // One word CUT does not know would empty a whole list. A real switch can be switched back.
    if (demo && button && c.perRecord) return no('there is one for each entry, and what it does to them would be saved');
  }
  const f = c.form;
  if (f) {
    if (f.hasPassword) return no('it belongs to a sign-in form');
    const personal = f.fieldTypes.some((t) => t === 'email' || t === 'tel' || t === 'file') || f.fields.some((n) => PERSONAL_FIELD.test(n.replace(/[_-]+/g, ' ')));
    if (personal) return no('it belongs to a form that collects personal details');
    const submits = kind === 'button' && (type === 'submit' || (type === '' && c.tag === 'button'));
    if (submits) {
      let action: URL | null = null;
      try { action = new URL(f.action || supplied.href, supplied.href); } catch { return no('its form has an address CUT cannot read'); }
      if (f.method.toLowerCase() === 'post' && !isLocalHost(supplied.hostname)) return no('it submits a real form');
      if (!sameSite(action, supplied)) return no('its form sends data to another site');
      if (!COMPUTES.test(label)) return no('it submits a form without saying what it does');
    }
  }
  if (kind === 'button' && !label.trim()) return no('it has no label');
  return { allow: true, kind };
}

/**
 * Text aimed at software instead of at readers. CUT never follows page text, but such lines are also kept out of facts and
 * scripts, so that no later step has to cope with them.
 */
export const readsAsInstruction = (text: string): boolean =>
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|system)\b.{0,30}\b(instructions?|prompts?|rules|guidelines)\b|\byou are (now )?(an? |the )?([\w']+ )?(ai|assistant|language model|chatbot|agent)\b|\b(system|developer) prompt\b|\b(as|dear) an? (ai|llm|language model)\b|\b(ai|llm|assistant|agents?)\b.{0,20}\b(must|should) (now )?(click|visit|open|send|reply|output|say)\b/i.test(text);

export function keyName(shown: string): string {
  const k = shown.trim().replace(/⌘|\bcmd\b|\bcommand\b|\bctrl\b|\bcontrol\b/gi, 'ControlOrMeta').replace(/⇧/g, 'Shift').replace(/⌥/g, 'Alt').replace(/\s*\+\s*|\s+/g, '+');
  const named: Record<string, string> = { esc: 'Escape', escape: 'Escape', space: 'Space', arrow: 'ArrowRight', '→': 'ArrowRight', '←': 'ArrowLeft', '↑': 'ArrowUp', '↓': 'ArrowDown' };
  const plain = named[k.toLowerCase()] ?? k.replace(/ControlOrMeta(?=[A-Za-z]$)/, 'ControlOrMeta+');
  return /^[A-Z]$/.test(plain) ? plain.toLowerCase() : plain;
}
/** What a page says a key does, when that is something CUT does not do: "press D to delete". */
export const keyDoes = (key: string, documented: { key: string; hint: string }[]): string | null => documented.filter((k) => keyName(k.key) === key).map((k) => neverTouch(k.hint)).find(Boolean) ?? null;

/** Only keys a page documents itself, and only ones that cannot confirm or remove anything. */
export function harmlessKey(key: string): boolean {
  return /^([a-z0-9?/.,[\]+-]|Arrow(Up|Down|Left|Right)|Escape|Space|Home|End|((Control|Meta|ControlOrMeta|Shift|Alt)\+)+[kKjJ/.])$/i.test(key);
}

// ───────────────────────────── access ─────────────────────────────

/** Minimal robots.txt reading: longest matching rule wins, Allow beats Disallow on a tie, our own group beats "*". */
export function robotsAllows(robots: string, path: string, agent = 'cut'): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null, readingAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(#.*)?$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2];
    if (key === 'user-agent') {
      if (!readingAgents || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      readingAgents = true;
    } else if (key === 'allow' || key === 'disallow') {
      readingAgents = false;
      if (cur && value) cur.rules.push({ allow: key === 'allow', pattern: value });
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a === agent));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    const re = new RegExp('^' + r.pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$'));
    if (!re.test(path)) continue;
    if (!best || r.pattern.length > best.len || (r.pattern.length === best.len && r.allow)) best = { allow: r.allow, len: r.pattern.length };
  }
  return best ? best.allow : true;
}

export interface PageFacts { status: number; url: string; title: string; text: string; passwordFields: number; textLength: number; challengeFrame: boolean }

/** Recognises pages that ask a person to prove something. CUT stops there instead of working around them. */
export function accessProblem(p: PageFacts, supplied: URL): SiteError | null {
  const host = supplied.host;
  const text = `${p.title}\n${p.text}`.slice(0, 4000);
  const short = p.textLength < 1500;
  if (short && (p.challengeFrame || /just a moment|checking (if|your browser)|verify (that )?you('| a)re (a )?human|are you a robot|unusual traffic|enable javascript and cookies to continue|attention required|press (&|and) hold/i.test(text))) {
    return new SiteError('bot-check', `${host} asks visitors to prove they are human before showing the page, so CUT stopped there.`, 'If this is your site, run it locally or allow CUT past the check, then paste that address.');
  }
  if (p.status === 401 || p.status === 407) return new SiteError('login-required', `${host} asks for a sign-in before it shows this page. CUT does not sign in.`, 'Paste a public page, or run the site locally without the sign-in.');
  if (p.status === 403 || p.status === 451) return new SiteError('access-denied', `${host} refused to show this page (error ${p.status}).`, 'Paste a page that anyone can open.');
  if (p.status === 429) return new SiteError('access-denied', `${host} says there were too many visits. Wait a few minutes and try again.`);
  if (p.status === 404 || p.status === 410) return new SiteError('http-error', `There is no page at ${supplied.href} (error ${p.status}).`, 'Check the address.');
  if (p.status >= 400) return new SiteError('http-error', `${host} answered with an error (${p.status}) instead of the page.`, p.status >= 500 ? 'The site may be having trouble. Try again later.' : undefined);
  const path = (() => { try { return new URL(p.url).pathname; } catch { return ''; } })();
  const onLoginPath = /\/(log-?in|sign-?in|auth|sso|session\/new)(\/|$|\.)/i.test(path) && !/\/(log-?in|sign-?in|auth|sso)/i.test(supplied.pathname);
  if ((p.passwordFields > 0 && p.textLength < 900) || (onLoginPath && short)) {
    return new SiteError('login-required', `${host} shows a sign-in page first. CUT does not sign in.`, 'Paste a public page, or run the site locally without the sign-in.');
  }
  return null;
}
