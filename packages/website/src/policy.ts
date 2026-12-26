/**
 * What CUT may do on somebody's site. Pure functions, so every rule is tested without a browser.
 *
 * Two rules hold a site safe, in this order:
 *
 *  1. CUT only reads. Whatever a page tries to send is refused, to every host, the user's own computer included: an admin
 *     page on localhost is as real as one on the internet. The user can mark a site on this computer or the private network
 *     as a demo CUT may change. Then its own writes pass, to exactly that origin. Public sites cannot be marked.
 *  2. Controls that say they delete, pay, send, publish or sign out are not pressed, on a marked demo either.
 *
 * A button CUT knows nothing about ("Suggest a colour") may be pressed on a page that is only read. That is how CUT finds out
 * what a product does, and it is safe BECAUSE of rule 1: whatever the button sends is refused before it leaves the browser. No
 * list of words could make it safe, since a page may call its delete button anything, in any language. The lists below
 * do three smaller things: they keep a failed deletion out of a film, they cover servers that change something on a mere GET, and
 * they are what is left on a marked demo. That is why only a person may mark one.
 */
import { SiteError } from './errors.ts';

// ───────────────────────────── addresses ─────────────────────────────

export function parseSiteUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new SiteError('bad-url', 'Paste the address of a website first.');
  const local = /^(localhost|127\.\d|\[::1\]|0\.0\.0\.0)/i.test(raw);
  // "localhost:3000" would otherwise parse as a URL with the scheme "localhost:".
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : /^(mailto|javascript|data|file|about|blob|tel):/i.test(raw) ? raw : `${local ? 'http' : 'https'}://${raw}`;
  let url: URL;
  try { url = new URL(withScheme); } catch { throw new SiteError('bad-url', `"${raw.slice(0, 120)}" is not a web address.`, 'Use an address like https://example.com or http://localhost:3000.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SiteError('bad-url', `CUT opens web pages only, and "${url.protocol}" is not one.`, 'Use an address that starts with http:// or https://.');
  if (url.username || url.password) throw new SiteError('bad-url', 'The address contains a user name or password. Remove it and try again.', 'CUT does not sign in to sites.');
  if (!isLocalHost(url.hostname) && !url.hostname.includes('.')) throw new SiteError('bad-url', `"${url.hostname}" is not a complete web address.`, 'Use an address like https://example.com or http://localhost:3000.');
  return url;
}

/** Hosts that belong to this computer or the private network, where the user is running their own site. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0.0.0.0' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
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

const isLoopback = (h: string): boolean => /^(localhost|.+\.localhost|0\.0\.0\.0|127(\.\d+){3}|\[?::1\]?)$/i.test(h);

/** Endings under which every customer of a host gets a name of their own, so two sites there are strangers. */
const SHARED = ['co.uk', 'a.run.app', 'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'onrender.com', 'fly.dev', 'surge.sh', 'glitch.me', 'replit.app', 'repl.co', 'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'ngrok.io', 'ngrok.app', 'ngrok-free.app', 'trycloudflare.com', 'loca.lt', 'deno.dev', 'webflow.io', 'wixsite.com', 'myshopify.com', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'lovable.app', 'framer.app', 'framer.website', 'notion.site', 'carrd.co', 'streamlit.app', 'hf.space'];

/** The part of a host name one owner registers: "example.co.uk" for "api.shop.example.co.uk". Numeric addresses belong to nobody else. */
export function registrableDomain(hostname: string): string {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[') || /^[\d.]+$/.test(h) || /\.amazonaws\.com$/.test(h)) return h;
  const labels = h.split('.'), ending = SHARED.find((x) => h.endsWith(`.${x}`));
  const own = ending ? ending.split('.').length + 1 : /\.(co|com|net|org|gov|edu|ac|or|ne|go|gob|nom|ltd|plc|me)\.[a-z]{2}$/.test(h) ? 3 : 2;
  return labels.slice(-own).join('.');
}

/** Hosts one owner answers for: the same name on any port, names under one registered domain, and every name of this computer. */
export function sameOwner(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase() || (isLoopback(a) && isLoopback(b)) || registrableDomain(a) === registrableDomain(b);
}

/** What the user marked as demos CUT may change: a list of origins, or `true` for the site at hand. Only sites on this computer or the private network count. */
export type MayChange = boolean | readonly string[];
export function isDemo(site: URL, marked: MayChange | undefined): boolean {
  if (!marked || !isLocalHost(site.hostname)) return false;
  return marked === true || marked.some((m) => { try { return new URL(m).origin === site.origin; } catch { return false; } });
}

// ───────────────────────────── requests ─────────────────────────────

export interface RequestInfo { url: string; method: string; resourceType: string; isMainNavigation: boolean; postData?: string | null }
/**
 * write: could change something. leaves: opens another site. action: an address that does something when it is opened.
 * tracker: reports on visitors. elsewhere: data from another host. inside: a public page reaching into this computer or its network.
 */
export type BlockKind = 'write' | 'leaves' | 'action' | 'tracker' | 'elsewhere' | 'inside' | 'other';
export interface Refusal { allow: false; kind: BlockKind; reason: string }
export type RequestDecision = { allow: true; /** Goes to another host, which is not told where the visitor is. */ hideReferrer?: true } | Refusal;

/** A GraphQL read is a POST that cannot change anything; sites that load their content this way would otherwise stay blank. */
export function isGraphQlRead(postData: string | null | undefined): boolean {
  if (!postData) return false;
  let body: unknown;
  try { body = JSON.parse(postData); } catch { return false; }
  const ops = Array.isArray(body) ? body : [body];
  return ops.length > 0 && ops.every((o) => {
    const q = (o as { query?: unknown } | null)?.query;
    if (typeof q !== 'string') return false;
    // Texts first: a "#" inside one does not start a comment, and must not hide what follows it.
    const text = q.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/g, '""').replace(/#[^\n]*/g, ' ');
    return /^\s*(query\b|\{|fragment\b)/.test(text) && !/\b(mutation|subscription)\b/.test(text);
  });
}

/** Services whose business is to report on visitors, and what they answer to on hosts that also do other things. */
const TRACKERS = new Set(`google-analytics.com googletagmanager.com doubleclick.net googlesyndication.com googleadservices.com analytics.google.com connect.facebook.net hotjar.com hotjar.io segment.com segment.io mixpanel.com mxpnl.com
amplitude.com heap.io heapanalytics.com fullstory.com clarity.ms plausible.io posthog.com matomo.cloud nr-data.net newrelic.com sentry.io sentry-cdn.com bugsnag.com datadoghq.com datadoghq-browser-agent.com logrocket.com logrocket.io lr-ingest.io mouseflow.com
crazyegg.com luckyorange.com inspectlet.com smartlook.com quantserve.com quantcount.com scorecardresearch.com chartbeat.com chartbeat.net parsely.com statcounter.com cloudflareinsights.com vercel-insights.com va.vercel-scripts.com usefathom.com simpleanalytics.com
simpleanalyticscdn.com umami.is goatcounter.com pirsch.io mc.yandex.ru kissmetrics.com rudderstack.com snowplowanalytics.com pendo.io branch.io appsflyer.com adjust.com criteo.com criteo.net taboola.com outbrain.com adroll.com adsrvr.org adnxs.com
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

/** Verbs that do something as soon as an address with them is opened. The first list is enough at the start of a part of the path, the second needs the part to itself: "/run" is an action, "/run-club" is a page. */
const DOES = new Set('delete remove destroy erase purge wipe truncate logout logoff signout signoff unsubscribe optout deactivate disable suspend terminate revoke restart reboot shutdown reset approve reject refund ban kill uninstall unlink rollback impersonate'.split(' '));
const MAY_DO = new Set('run sync export import archive unarchive cancel confirm publish unpublish send stop execute trigger enable flush deny decline accept subscribe duplicate vote upvote downvote follow unfollow like block unblock deploy redeploy migrate retry resend restore rebuild merge pay checkout'.split(' '));
const partsOf = (s: string): string[] => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
/** "log-out" and "shut_down" are written in two words as often as in one. */
const verbIn = (part: string, alone: boolean): string | null => {
  const w = partsOf(part);
  for (const v of [w[0], w.slice(0, 2).join('')]) if (v && DOES.has(v) && (!alone || w.join('') === v)) return v;
  return w.length === 1 && !alone && MAY_DO.has(w[0]) ? w[0] : null;
};

function verbsOf(url: URL, sure: boolean): string[] {
  const out: (string | null)[] = [];
  for (const raw of url.pathname.split('/')) {
    let part = raw; try { part = decodeURIComponent(raw); } catch { /* not encoded properly; read as it is */ }
    part = part.replace(/\.(php\d?|aspx?|jsp|do|action|cgi|pl|html?)$/i, '');
    // With any other ending it is a file: "delete.svg" is an icon.
    out.push(verbIn(part, sure || /\.\w+$/.test(part)));
  }
  for (const [k, v] of url.searchParams) {
    if (/^(_?method|action|do|cmd|command|op|operation|task|act|event)$/i.test(k)) out.push(verbIn(v, sure));
    // "?delete=3" acts, "?reset=1" acts, "?q=delete" is a search.
    if (v !== '') out.push(verbIn(k, sure));
  }
  return out.filter((v): v is string => v !== null);
}
/**
 * The action an address performs when it is merely opened, such as "delete" for /users/3/delete, or null. What the user's own address
 * already says is not held against the pages below it. `sure` keeps to verbs that never name a collection, for data a page loads by itself.
 */
export function actionInAddress(url: URL, supplied: URL, sure = false): string | null {
  const given = new Set(verbsOf(supplied, false));
  return verbsOf(url, sure).find((v) => !given.has(v)) ?? null;
}

export const LEAVES_SITE = 'it leaves the site you gave CUT';
/** What a page needs from other hosts to look the way it does. Data is not among it. */
const LOOKS = new Set(['stylesheet', 'font', 'image', 'media', 'texttrack', 'script', 'manifest', 'document']);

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

  const method = r.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (demo && local && url.origin === supplied.origin) return { allow: true };
    if (r.resourceType === 'ping') return no('write', 'tracking pings are not sent');
    if (method !== 'POST' || !isGraphQlRead(r.postData)) return no('write', demo ? `${method} requests may go only to the demo you marked` : `${method} requests could change something`);
  }
  if (near) {
    const act = r.resourceType === 'document' ? actionInAddress(url, supplied) : demo || /^(stylesheet|script|font)$/.test(r.resourceType) ? null : actionInAddress(url, supplied, true);
    return act ? no('action', `the address does something when it is opened ("${act}")`) : { allow: true };
  }
  if (!LOOKS.has(r.resourceType)) return no('elsewhere', 'it is data from another host');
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
  [words('anmelden|einloggen|abmelden|ausloggen|registrieren|(?:se )?(?:dé)?connecter|(?:dé)?connexion|s[’\']inscrire|iniciar sesión|cerrar sesión|registrarse|accedi|esci|disconnetti|registrati|iniciar sessão|sair|cadastrar|inloggen|uitloggen|afmelden|logga (?:in|ut)|log(?:g)? (?:ind|ud|inn|ut)|zaloguj|wyloguj|войти|выйти'), 'it is about an account'],
  [/ログイン|ログアウト|登录|登入|登出|退出登录|注册|注销|로그인|로그아웃/, 'it is about an account'],
  [/\b(pay|buy|purchase|checkout|check out|place (an |your |my )?order|order now|add to (cart|bag|basket)|donate|subscribe|upgrade|start (my |your |a )?(free )?trial|redeem|bid|invest|transfer|withdraw|deposit|(leave|send|give) a tip)\b/i, 'it could spend money'],
  [words('(?:be)?zahlen|kaufen|bestellen|in den warenkorb|payer|acheter|commander|ajouter au panier|pagar|comprar|añadir al carrito|paga|acquista|compra|adicionar ao carrinho|betalen|kopen|betala|betal|köp|køb|kjøp|zapłać|kup|оплатить|купить'), 'it could spend money'],
  [/支払|購入|カートに|支付|付款|购买|購買|加入购物车|결제|구매/, 'it could spend money'],
  [/\b(delete|remove|destroy|erase|wipe|unpublish|deactivate|unsubscribe|opt[\s-]?out|close (my |your )?account|cancel (my |your |this |the )?(plan|subscription|membership|booking|reservation|appointment|meeting|event|order|payment|transfer|invoice|account)|revoke|empty (the )?(trash|bin|cart|queue|cache|table|inbox|folder)|discard)\b/i, 'it could delete something'],
  [words('löschen|entfernen|kündigen|stornieren|supprimer|effacer|retirer|résilier|eliminar|borrar|quitar|elimina|cancella|rimuovi|excluir|apagar|remover|verwijderen|wissen|radera|ta bort|slett?|fjern|usuń|skasuj|удалить|стереть|sil|poista'), 'it could delete something'],
  [/削除|删除|刪除|삭제|حذف|מחק/, 'it could delete something'],
  [/\b(enable|allow|turn on) (notifications?|location|camera|microphone)\b|\buse my location\b/i, 'it asks for a permission'],
];
/** Buttons act at once, so they are held to more rules than a tab or checkbox that only happens to be called "Reviews" or "Email". */
const NEVER_PRESS: Rule[] = [
  [/\b(send|post|publish|tweet|share|message|comment|reply|e[\s-]?mail|invite|contact|submit|apply (now|for|to)|report|follow|like|vote|upvote|rate|review|request (a )?(demo|quote|access|callback)|book|reserve|rsvp|get in touch|notify me|join (the )?(waitlist|newsletter)|go live|make (it |this )?public|resend)\b/i, 'it could send or publish something'],
  [words('(?:ab)?senden|verschicken|veröffentlichen|teilen|einladen|envoyer|publier|partager|inviter|enviar|publicar|compartir|compartilhar|invia|pubblica|condividi|verzenden|versturen|publiceren|delen|skicka|publicera|dela|wyślij|opublikuj|udostępnij|отправить|опубликовать|поделиться'), 'it could send or publish something'],
  [/送信|投稿|公開|共有|发送|發送|发布|發佈|分享|提交|보내기|전송|게시|공유/, 'it could send or publish something'],
  [/\b(download|upload|install|export|import|print|save (to|as)|deploy|redeploy|attach|choose file|browse files)\b/i, 'it moves files or changes something outside the page'],
  [/\b(call|dial)\b.*\d/i, 'it would start a call'],
  // What an administrator does. A game loses its "Restart" to this, which costs a demonstration and never a record.
  [/\b(truncate|purge|flush|(un)?archive|trash|approve|reject|deny|refund|(un)?suspend|(un)?ban|terminate|kill|restart|reboot|shut ?down|roll ?back|overwrite|expire|unlink|evict|uninstall|decommission|impersonate|charge ?back|factory reset|migrate|re ?index)\b/i, 'it could change records or stop something that is running'],
  [/^\W*(merge|disable|confirm|block|void|sync)( now| all| selected)?\W*$|^(yes,? )?confirm\b|\bsync (now|all)\b/i, 'it could change records'],
  [/\bmerge (pull|branch|into|accounts?|records?|duplicates|customers?|contacts?|request)\b|\bdisable (?!(dark|light|night|sounds?|audio|music|animations?|motion|effects?|grid|snap\w*|hints?|tooltips?|captions?|subtitles?|preview)\b)|\bblock (users?|accounts?|cards?|ip|senders?|numbers?)\b|\bvoid (the |this )?(invoice|payment|order|transaction)\b|\bforce (push|stop|sync|update|quit)\b|\baccept (the |this )?(offer|quote|invit\w+|order|payment|request)\b|\bsign (here|documents?|contracts?|agreements?)\b/i, 'it could change records'],
  [new RegExp(`\\b(reset|clear|drop|empty|flush|wipe|rebuild|restore) (the |all |my |your |this |demo |test |sample )*(${THINGS})\\b|^(reset|clear) all$|\\bmove to (the )?(bin|trash|archive|junk|spam)\\b`, 'i'), 'it could delete something'],
  [/\brun (the |a |an |all |this )?((data ?base |db |data )?migrations?|jobs?|back ?ups?|clean ?ups?|scripts?|payroll|payouts?|billing|cron|commands?)\b|\bstop (the |this |all )?(containers?|servers?|services?|instances?|workers?|jobs?|process(es)?|vms?|machines?|tasks?|pods?|nodes?|clusters?|deployments?|builds?|campaigns?)\b|\b(rotate|regenerate|renew|roll) (the |my |your |all |api |secret )*(keys?|secrets?|tokens?|credentials?|certificates?|passwords?)\b|\b(promote|demote|grant) (to|user|access|role|admin)\b/i, 'it could change something that is running'],
];
/** Labels that say the button computes or shows something on the page itself. */
export const COMPUTES = /\b(calculate|calc|convert|compute|generate|solve|find|check|compare|estimate|analy[sz]e|shuffle|randomi[sz]e|roll|spin|flip|draw|mix|reveal|preview|simulate|surprise|try|translate|format|encode|decode|sort|filter|search|swap|go|run|start|play|next|previous|show|see|toggle|switch|add|plus|minus|increase|decrease|reset|clear|build|make|create|pick|plan|split|count|match|test|measure|score|update|apply filters?)\b|^[+\-−–=→←▶]$/i;
const PERSONAL_FIELD = /\b(e[\s-]?mail|phone|tel|mobile|address|street|postcode|zip|card|cvc|cvv|iban|account number|ssn|passport|surname|last ?name|full ?name|first ?name|password|passcode|otp|username|company)\b/i;
const PERSONAL_AUTOCOMPLETE = /^(name|given-name|family-name|email|username|new-password|current-password|one-time-code|organization|street-address|address-|country|postal-code|cc-|tel|bday|url|photo)/i;

export function neverTouch(label: string, kind: ControlKind = 'button'): string | null {
  const rules = kind === 'button' || kind === 'other' || kind === 'step' ? [...NEVER, ...NEVER_PRESS] : NEVER;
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

/** Labels of links that do something instead of showing something. Links are followed, so more words count than for a button. */
const LINK_ACTS = new RegExp(`^\\W*(${[...DOES, 'run', 'sync', 'export', 'import', 'archive', 'cancel', 'confirm', 'publish', 'execute', 'trigger', 'log ?out', 'sign ?out', 'shut ?down'].join('|')})\\b`, 'i');
/** Whether CUT may follow a link while it reads a site: not when its words or its address say that opening it does something. */
export const mayFollow = (url: URL, label: string, supplied: URL): boolean => neverTouch(label) === null && !LINK_ACTS.test(label) && actionInAddress(url, supplied) === null;

const REFUSES = /\b(reject|decline|refuse|deny|disagree|only (necessary|essential|required)|(necessary|essential|required) (cookies )?only|no,? thanks|continue without)\b/i, CLOSES = /^(close|dismiss|got it|hide|×|x|✕)$/i;
/** How well a button turns a cookie notice down: 2 when it refuses, 1 when it only closes, 0 when it would accept or does something else. */
export const turnsNoticeDown = (name: string): 0 | 1 | 2 => (REFUSES.test(name) ? 2 : CLOSES.test(name) ? 1 : 0);

/** Names that differ only in their numbers belong to one control: "Basket (2)" was "Basket (1)" a moment ago. Any other word makes it another control. */
export const sameName = (a: string, b: string): boolean => { const plain = (s: string) => s.replace(/\d+([.,:]\d+)*/g, '0').replace(/\s+/g, ' ').trim(); return plain(a) === plain(b); };

/**
 * Decides whether CUT may operate a control, from what the control says about itself. Asked when a page is planned, and again right
 * before every touch, because the page may have changed in between.
 */
export function classifyControl(c: ControlFacts, supplied: URL): ControlVerdict {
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
    const why = neverTouch(label, kind);
    // "Remove 1 guest" on a stepper is still refused: the label is all we have to go on.
    if (why) return no(why);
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
