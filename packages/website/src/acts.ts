/**
 * Words that say something happens when an address is opened or a control is used, in the languages people name them in. No list can
 * be complete, so nothing rests on these words alone: CUT refuses writes whatever they are called, opens by itself only links from a
 * site's navigation, and looks at the start page again after each one. See policy.ts and analyze.ts.
 */

/** Something goes away, or somebody is signed out. */
const DELETES = `
delete deletes remove destroy erase purge wipe truncate trash discard unlink uninstall unsubscribe optout logout logoff signout signoff clear
löschen lösche löschung gelöscht entfernen entferne verwerfen storno stornieren papierkorb leeren abmelden ausloggen kündigen
supprimer supprime effacer retirer corbeille vider déconnexion déconnecter résilier
eliminar elimina borrar borrado quitar papelera vaciar salir
eliminare cancella cancellare rimuovi rimuovere cestino svuota svuotare disconnetti
excluir apagar remover lixeira esvaziar sair
verwijder verwijderen wissen prullenbak leegmaken uitloggen afmelden
radera slett slet slette fjern fjerne papperskorg papirkurv
poista tyhjennä
usuń skasuj kosz wyczyść wyloguj
smazat odstranit vymazat odhlásit
kaldır temizle çıkış
удалить удали стереть очистить корзина выйти видалити udalit udalenie steret ochistit korzina
hapus`, DELETE_PAIRS = 'log out, log off, sign out, sign off, opt out, drop table, drop database, end session, session end, close account, account close, get rid, ta bort, logga ut, log ud, logg ut';
/** Something reaches other people. */
const SENDS = `
send resend publish unpublish
senden absenden abschicken verschicken versenden veröffentlichen
envoyer publier
enviar publicar
invia inviare pubblica pubblicare
verzenden verstuur versturen publiceren
skicka publicera lähetä wyślij opublikuj odeslat gönder отправить опубликовать otpravit kirim`;
/** Money moves. */
const PAYS = `
pay buy purchase checkout donate charge withdraw redeem
bezahlen zahlen kaufen bestellen payer acheter commander pagar comprar paga acquista betalen kopen betala betal köp køb kjøp zapłać zaplatit koupit satinal оплатить купить bayar beli`, PAY_PAIRS = 'check out, place order, zur kasse';
/** Clear enough as well: something is switched, restarted, decided or shut off. */
const SWITCHES = `
deactivate disable suspend terminate revoke restart reboot shutdown reset approve reject refund ban kill rollback impersonate toggle trigger execute unlock
deaktivieren sperren freigeben genehmigen ablehnen zurücksetzen neustarten herunterfahren umschalten
annuler désactiver réinitialiser approuver redémarrer anular cancelar desactivar reiniciar aprobar rechazar annulla disattiva disattivare reimposta approva rifiuta riavvia desativar redefinir aprovar rejeitar
annuleren uitschakelen goedkeuren avbryt avsluta peruuta anuluj zrušit iptal отменить`, SWITCH_PAIRS = 'shut down, power off, power cycle, turn off, factory reset, roll back, run job, run jobs, job run, jobs run, open gate, gate open, open door, door open';

/** Say that something is changed, made, paid, answered or switched. Too common for what a page loads by itself, so they count for what follows a press, and for links. */
const WIDE = `
add create new insert append save update change modify set unset mark unmark complete done finish finished tick open close on off start stop pause resume run sync import export backup restore seed migrate rebuild deploy redeploy
merge move duplicate clone rename assign unassign lock enable activate accept decline deny confirm cancel submit post reply answer comment share invite like unlike vote upvote downvote follow unfollow subscribe
order reorder book reserve transfer deposit bid tip claim archive unarchive empty drop clean cleanup flush undo redo retry increment decrement plus minus increase decrease up down raise lower
turn switch power arm disarm dispense ring call dial notify remind broadcast announce forward launch release install upgrade upload join leave exit quit end expire block unblock mute flag pin
hinzufügen neu neue anlegen speichern sichern ändern fertig erledigt erledigen abhaken haken abschließen öffnen schließen einschalten ausschalten starten stoppen weg raus antworten kommentieren teilen einladen buchen reservieren überweisen mahnen mahnung gemahnt erinnern bestätigen annehmen umbenennen verschieben duplizieren wiederherstellen importieren exportieren drucken beenden
ajouter nouveau nouvelle créer enregistrer sauvegarder modifier terminer terminé ouvrir ouvre fermer allumer éteindre démarrer arrêter répondre commenter partager inviter réserver confirmer valider accepter renommer dupliquer restaurer importer exporter
agregar añadir nuevo nueva crear guardar modificar actualizar terminar hecho completar abrir cerrar encender iniciar detener responder comentar compartir invitar pedir reservar confirmar aceptar duplicar restaurar importar exportar marcar
aggiungi aggiungere nuovo nuova crea creare salva salvare modifica aggiorna completa fatto apri aprire chiudi chiudere accendi spegni avvia ferma rispondi commenta condividi invita ordina prenota conferma accetta duplica ripristina importa esporta
adicionar novo nova criar salvar gravar alterar atualizar concluir feito fechar ligar desligar parar compartilhar convidar aceitar
toevoegen nieuw nieuwe aanmaken opslaan wijzigen klaar openen sluiten aanzetten uitzetten beantwoorden reageren delen uitnodigen reserveren boeken bevestigen accepteren herstellen
lägg tilføj opret opprett skapa spara lagre ändra klar färdig öppna åbn åpne stäng lukk boka bestill svara svar dela bekräfta lisää tallenna valmis avaa sulje maksa vahvista
dodaj nowy nowa utwórz zapisz zmień gotowe zakończ otwórz zamknij włącz wyłącz odpowiedz udostępnij zaproś zamów rezerwuj potwierdź
přidat uložit změnit hotovo otevřít zavřít zapnout vypnout objednat potvrdit
ekle oluştur kaydet değiştir güncelle tamamla kapat başlat durdur öde sipariş onayla
добавить создать сохранить изменить обновить готово завершить открыть закрыть включить выключить ответить поделиться заказать подтвердить dobavit sozdat sohranit otkryt zakryt
tambah simpan ubah selesai buka tutup pesan`;
const WIDE_PAIRS = 'lägg till';

/** Chinese, Japanese and Korean write without gaps, so these count anywhere in a text. */
const CJK = {
  deletes: '削除 消去 ゴミ箱 空にする ログアウト 删除 刪除 清空 退出登录 登出 注销 삭제 비우기 로그아웃 탈퇴', sends: '送信 公開 发送 發送 发布 發佈 전송 보내기', pays: '支払 購入 支付 付款 购买 購買 결제 구매',
  wide: '追加 作成 保存 変更 更新 完了 開く 閉じる 返信 共有 注文 予約 確認 承認 却下 添加 新建 创建 修改 完成 打开 关闭 回复 分享 下单 预订 确认 提交 审批 추가 생성 저장 변경 수정 완료 열기 닫기 답장 공유 주문 예약 확인 취소',
};

/** Too short or too common to look for inside a longer name, so they count only where they stand alone: "/licht/an", "/tasks/3/rm". */
const ALONE = 'an aus ein auf zu aan uit ac aç kup luk gem ny nytt', SURE_ALONE = 'del rm';
/** What counts, alone, in a document that a page opens before CUT has pressed anything. */
const ALONE_EARLY = 'run sync export import archive unarchive cancel confirm stop enable flush deny decline accept subscribe duplicate vote upvote downvote follow unfollow like block unblock deploy redeploy migrate retry restore rebuild merge pay checkout';
/** Names of parameters that say something happens. Most wide words are ordinary there: "order=asc", "post=12", "open=faq". */
const PARAMS = 'add create save update set unset enable activate start stop done complete confirm submit on off';

/** "löschen" also stands in addresses as "loschen" and "loeschen". */
const German: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', å: 'aa', ø: 'oe', æ: 'ae' }, Plain: Record<string, string> = { ß: 'ss', ø: 'o', æ: 'ae', ł: 'l', đ: 'd', ı: 'i' };
const spellings = (w: string): string[] => { const by = (m: Record<string, string>) => [...w].map((c) => m[c] ?? c).join(''), bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC'); return [...new Set([w, bare(by(Plain)), ...(/[äöüßåøæ]/.test(w) ? [bare(by(German))] : [])])]; };
const list = (s: string): string[] => s.split(/\s+/).filter(Boolean).flatMap(spellings), pairs = (s: string): string[] => s.split(', ').filter(Boolean).flatMap(spellings);

/**
 * A pattern that finds words where they stand as words, also inside "deleteUser", "delete_user" and "DELETE-USER". It has to tell capitals
 * apart to see where a word begins, so every letter is given in both sizes.
 */
function pattern(words: string[], anywhere = ''): string {
  const either = (w: string) => [...w].map((c) => (c === ' ' ? '[^\\p{L}]{0,3}' : c.toLowerCase() === c.toUpperCase() ? c : `[${c.toLowerCase()}${c.toUpperCase().length === 1 ? c.toUpperCase() : ''}]`)).join('');
  const begins = '(?:(?<!\\p{L})|(?<=\\p{Ll})(?=\\p{Lu})|(?<=\\p{Lu})(?=\\p{Lu}\\p{Ll}))', ends = '(?:(?!\\p{L})|(?<=\\p{Ll})(?=\\p{Lu}))';
  return [`${begins}(?:${[...new Set(words)].sort((a, b) => b.length - a.length).map(either).join('|')})${ends}`, ...anywhere.split(' ').filter(Boolean)].join('|');
}
const part = (words: string, two = '', cjk = '') => ({ words: [...pairs(two), ...list(words)], cjk });
const LISTS = { deletes: part(DELETES, DELETE_PAIRS, CJK.deletes), sends: part(SENDS, '', CJK.sends), pays: part(PAYS, PAY_PAIRS, CJK.pays), switches: part(SWITCHES, SWITCH_PAIRS), wide: part(WIDE, WIDE_PAIRS, CJK.wide) };
const joined = (...names: (keyof typeof LISTS)[]) => ({ words: names.flatMap((n) => LISTS[n].words), cjk: names.map((n) => LISTS[n].cjk).join(' ') });
const SURE = joined('deletes', 'sends', 'switches');
const finder = (l: { words: string[]; cjk: string }) => new RegExp(pattern(l.words, l.cjk), 'gu');
/**
 * How far to go. deletes: only what makes something go away. sure: for whatever a page loads by itself. early: for documents it opens by
 * itself. wide: for what follows a press, and for links CUT would open by itself. never: what CUT stays away from on a demo it may change.
 */
export type Reach = 'deletes' | 'sure' | 'early' | 'wide' | 'never';
const FIND: Record<Reach, RegExp> = { deletes: finder(LISTS.deletes), sure: finder(SURE), early: finder(SURE), wide: finder(joined('deletes', 'sends', 'pays', 'switches', 'wide')), never: finder(joined('deletes', 'sends', 'pays')) };
const del = list(SURE_ALONE), early = [...del, ...list(ALONE_EARLY)];
const alone: Record<Reach, Set<string>> = { deletes: new Set(del), sure: new Set(del), early: new Set(early), wide: new Set([...early, ...list(ALONE)]), never: new Set(del) }, params = new Set(list(PARAMS));
const tidy = (w: string) => w.toLowerCase().replace(/[^\p{L}]+/gu, ' ');
/** The words in a text that say something happens, in lower case. */
export function actsIn(text: string, reach: Reach): string[] {
  const whole = text.normalize('NFKC').trim(), out = [...whole.matchAll(FIND[reach])].map((m) => tidy(m[0]));
  return alone[reach].has(whole.toLowerCase()) ? [...out, whole.toLowerCase()] : out;
}

/** Endings of files that lie on a server ready to be handed out: "delete.svg" is an icon. JSON is not among them, because servers also make it: "/users/3/delete.json". */
const FILE = /\.(m?[jt]sx?|cjs|cts|vue|svelte|astro|css|s[ac]ss|less|styl|pcss|map|wasm|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|bmp|mp4|m4v|webm|mov|ogv|mp3|ogg|oga|wav|m4a|aac|flac|pdf|txt|md|vtt|srt|webmanifest|glb|gltf|hdr|ktx2|lottie)$/i;
/** Modules a dev server makes up. Their names come from the source folder. */
const MODULE = /^\/@(vite|id|fs|react-refresh|solid-refresh)(\/|$)/;
/** Parameters whose value is an order: "?action=delete", "?cmnd=Power%20TOGGLE". */
export const ORDERS = /^(_?method|action|do|cmd|cmnd|command|op|oper|operation|task|act|event|verb|func|function|fn|mode|exec)$/i;
/** Parameters that hold what a visitor looks for or wrote. "?q=delete" is a search. */
const SEARCHES = /^(q|query|search|s|term|terms|keywords?|kw|text|txt|find|filter|phrase|words?|input|question|prompt|name|title|label|family)$/i;
/** Read the way a server might: some decode what was already decoded. */
const decoded = (s: string): string => { let t = s.replace(/\+/g, ' '); for (let i = 0; i < 3 && t.includes('%'); i++) try { t = decodeURIComponent(t); } catch { break; } return t; };

/** A file that lies on the server ready to be handed out, or a module a dev server makes from one. */
export const isFile = (url: URL): boolean => FILE.test(url.pathname) || MODULE.test(url.pathname);

/** What a posted body orders by name: "action=delete_post" in a form, {"method":"removeTask"} in JSON. */
export function ordersIn(postData: string | null | undefined): string[] {
  if (!postData || postData.length > 1_000_000) return [];
  let list: [string, unknown][];
  try { const o: unknown = JSON.parse(postData); list = (Array.isArray(o) ? o : [o]).flatMap((x) => (typeof x === 'object' && x !== null ? Object.entries(x) : [])); } catch { list = [...new URLSearchParams(postData)]; }
  return list.flatMap(([k, v]) => (ORDERS.test(k) && typeof v === 'string' ? [v] : []));
}
const JOINED = /^(?:delete|remove|destroy|erase|purge|wipe|truncate|clear|reset)(?=\p{Ll}{2,}$)(?!d$|r$|rs$|ing$)/u;
const GONE = /^_?(?:is_?)?(?:deleted|removed|trashed|purged|destroyed)(?:_?at|_?on|_?date)?$|^_?delete$/i;
const SQL = /\b(?:delete\s+from|drop\s+(?:table|database|schema|index|view|collection)|truncate\s+(?:table\s+)?\w)/i;
const KIND = /^(_?type|kind|name|status|state)$/i;
/**
 * What says that something is thrown away, at any depth of a posted body or in words written together in the path: "/deleteuser",
 * {"type":"REMOVE_ALL"}, {"deletedAt":"2026-01-01"}, "sql=DELETE FROM users". For demos, where every other write passes. It finds what is
 * said in words, never what is not.
 */
export function deletesIn(path: string, postData: string | null | undefined): string | null {
  const joined = decoded(path).split('/').map((p) => p.trim().toLowerCase()).find((p) => JOINED.test(p));
  if (joined) return joined;
  if (!postData || postData.length > 1_000_000) return null;
  let body: unknown;
  try { body = JSON.parse(postData); } catch { body = Object.fromEntries(new URLSearchParams(postData)); }
  let left = 20_000;
  const look = (x: unknown, key: string): string | null => {
    if (left-- <= 0) return null;
    if (typeof x === 'string') {
      if (SQL.test(x)) return 'delete';
      if (GONE.test(key) && x !== '' && !/^(false|0|no|null)$/i.test(x)) return key;
      // The value of "type" names an order when it is short and starts with the word. "Delete the old boxes" is something to write down.
      if ((ORDERS.test(key) || KIND.test(key)) && x.length <= 60 && (key.toLowerCase() !== 'name' || !/\s/.test(x.trim()))) { const t = tidy(x).trim(); return actsIn(x, 'deletes')[0] ?? (JOINED.test(t) ? t : null); }
      return null;
    }
    if (typeof x === 'boolean' || typeof x === 'number') return x && GONE.test(key) ? key : null;
    if (Array.isArray(x)) { for (const y of x) { const r = look(y, key); if (r) return r; } return null; }
    if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { const r = look(v, k); if (r) return r; }
    return null;
  };
  return look(body, '');
}
/** Everything in an address that says something happens when it is opened. */
export function actsOf(url: URL, reach: Reach): string[] {
  const out: string[] = [], file = isFile(url);
  if (!file) {
    // The whole path at once, so that "/gate/open" is found as the pair it is, then each part for the words that have to stand alone.
    const path = decoded(url.pathname);
    out.push(...actsIn(path, reach), ...path.split('/').map((p) => p.trim().toLowerCase().replace(/\.(php\d?|aspx?|jsp|do|action|cgi|pl|html?|json|xml)$/, '')).filter((p) => alone[reach].has(p)));
  }
  for (const [k, v] of url.searchParams) {
    if (ORDERS.test(k)) { out.push(...actsIn(v, reach === 'never' ? reach : 'wide')); continue; }
    if (file || SEARCHES.test(k)) continue;
    // A wide word counts in a short value: "state=on" is an order, a sentence with "on" in it is not.
    if (!FILE.test(v)) out.push(...actsIn(v, reach === 'wide' && v.trim().split(/[^\p{L}\p{N}]+/u).length > 3 ? 'sure' : reach));
    out.push(...actsIn(k, reach === 'never' ? reach : 'sure'), ...(reach === 'wide' && params.has(k.toLowerCase()) ? [k.toLowerCase()] : []));
  }
  return out;
}
/** The clear words as a pattern for the guard, which runs where nothing can be imported. Words in the address the user gave are left out: they say nothing about the pages below it. */
export function surePattern(given: string[]): string {
  const known = new Set(given), keep = (w: string) => !known.has(tidy(w));
  return pattern(SURE.words.filter(keep), SURE.cjk.split(' ').filter(keep).join(' '));
}
