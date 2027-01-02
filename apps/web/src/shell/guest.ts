// BSD-235 Teil 2: Gast-Modus im Web-Client. Ein Bearbeiten-/Ansehen-Link des Servers öffnet die App über
// `<web>/#/share/<Share-URL>` (das Geheimnis steht nur im Fragment, geht also an keinen Server). Die App legt die
// Gast-Konfiguration verschlüsselt ab (SecretStore, wie das Sync-Token), leitet auf `?guest=<id>` um und startet dann
// einen eigenen, vom Besitzer getrennten Store: eigener Lock-/Kanal-Name, nur im Speicher (der OPFS-Pool gehört dem
// Store-Tab des Besitzers), Sync mit dem Link-Geheimnis als Token. Der Server filtert, was der Gast sieht und ändern darf.

import { activeSlot, workspaceAddress } from "./localWorkspace.js";

export interface GuestConfig {
  /** Server-Basis, z. B. https://based.example.com (ohne /s/…). */
  server: string;
  /** Link-Geheimnis (bdl_…), dient als Bearer-Token. */
  secret: string;
  /** Unterseite aus dem Link (/s/<geheimnis>/<seite>). */
  page?: string;
}

/** `#/share/<Share-URL>` lesen (Share-URL: <Server>/s/<Geheimnis>[/<Seite>]). */
export function parseShareFragment(hash: string): GuestConfig | undefined {
  const m = /^#\/share\/(.+)$/.exec(hash);
  if (!m) return undefined;
  let url: URL;
  try {
    url = new URL(decodeURIComponent(m[1]!));
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const p = /^(.*)\/s\/([^/]+)(?:\/([^/]+))?\/?$/.exec(url.pathname);
  if (!p || !p[2]) return undefined;
  // Codex-Review F02: ein kaputtes Zeichen im inneren Teil wirft sonst vor dem Start; die Einladung gilt dann als ungültig.
  try {
    const cfg: GuestConfig = { server: url.origin + p[1], secret: decodeURIComponent(p[2]) };
    if (p[3]) cfg.page = decodeURIComponent(p[3]);
    return cfg;
  } catch {
    return undefined;
  }
}

/** Kennung eines Gast-Zugangs: die ersten 16 Hex-Zeichen von SHA-256(Server, Geheimnis) – verrät das Geheimnis nicht. */
export async function guestID(cfg: Pick<GuestConfig, "server" | "secret">, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const d = await subtle.digest("SHA-256", new TextEncoder().encode(`${cfg.server}\n${cfg.secret}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/** `?guest=<id>` lesen (nur gültige Kennungen). */
export function guestIDFromSearch(search: string): string | undefined {
  const id = new URLSearchParams(search).get("guest");
  return id && /^[0-9a-f]{16}$/.test(id) ? id : undefined;
}

/**
 * Adresse des Gast-Tabs. Die Seite aus dem Link steht in ihr, nicht beim Zugang: Zwei Links derselben Freigabe teilen
 * sich den Zugang, aber jeder Tab öffnet nach dem Neuladen seine Seite (Astra, E15-011).
 */
export const guestSearch = (id: string, page?: string): string => `?guest=${id}` + (activeSlot === 1 ? "" : `&workspace=${activeSlot}`) + (page ? `&page=${encodeURIComponent(page)}` : "");

/** `&page=<id>` lesen: die Unterseite aus dem Link dieses Tabs. */
export const guestPageFromSearch = (search: string): string | undefined => new URLSearchParams(search).get("page") || undefined;

/** Was der Gast-Start braucht: verschlüsselter Speicher für benannte Geheimnisse. */
export interface GuestVault {
  getSecret(name: string): Promise<string | undefined>;
  setSecret(name: string, value: string | undefined): Promise<void>;
}

const secretName = (id: string) => `guest:${id}`;

export async function rememberGuest(vault: GuestVault, cfg: GuestConfig): Promise<string> {
  const id = await guestID(cfg);
  await vault.setSecret(secretName(id), JSON.stringify({ server: cfg.server, secret: cfg.secret }));
  return id;
}

export async function loadGuest(vault: GuestVault, id: string): Promise<GuestConfig | undefined> {
  const raw = await vault.getSecret(secretName(id));
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as Partial<GuestConfig>;
    if (typeof v.server !== "string" || typeof v.secret !== "string") return undefined;
    return { server: v.server, secret: v.secret, ...(typeof v.page === "string" ? { page: v.page } : {}) };
  } catch {
    return undefined;
  }
}

/**
 * Antwort von GET /share/v1/me. `workspace`: Name des Workspace, aus dem geteilt wird (neuere Server). `ownTrash`: der
 * Server lässt dem Gast, was er selbst in den Papierkorb gelegt hat (Runde 3; fehlt bei älteren Servern).
 */
export interface GuestMe { kind: string; name: string; pages: { id: string; title: string; role: string }[]; workspace?: string; ownTrash?: boolean }

/** So lange darf die Frage „Wer bin ich?“ dauern: Eine Leitung, die annimmt und schweigt, hielte den Start sonst für immer auf. */
const GUEST_ME_LIMIT_MS = 8000;

/**
 * Lehnt der Based-Server selbst ab? Ein Proxy oder Netzfilter davor antwortet auch mit 401, 403 oder 404, etwa während
 * der Server neu startet; über den Link sagt das nichts.
 */
async function refusedByServer(r: Response): Promise<boolean> {
  if (r.status !== 401 && r.status !== 403 && r.status !== 404) return false;
  const error = (await r.json().catch(() => undefined) as { error?: unknown } | null | undefined)?.error;
  return typeof error === "string" && (r.status !== 404 || error === "not found");
}

/** Wer bin ich auf dem Server? „revoked“: Der Link gilt nicht mehr. `undefined`: Der Server ist nicht zu erreichen. */
export async function fetchGuestMe(cfg: GuestConfig, fetcher: typeof fetch = (...a) => fetch(...a), signal?: AbortSignal): Promise<GuestMe | "revoked" | undefined> {
  try {
    const r = await fetcher(`${cfg.server.replace(/\/+$/, "")}/share/v1/me`, { headers: { Authorization: `Bearer ${cfg.secret}` }, signal: signal ?? AbortSignal.timeout(GUEST_ME_LIMIT_MS) });
    if (await refusedByServer(r)) return "revoked";
    if (!r.ok) return undefined;
    const me = (await r.json()) as GuestMe | null;
    return Array.isArray(me?.pages) ? me : undefined;
  } catch {
    return undefined;
  }
}

/** Startseite des Gastes: die Seite aus dem Link, sonst die erste geteilte. */
export function guestStartPage(cfg: GuestConfig, me: GuestMe | undefined): string | undefined {
  return cfg.page ?? me?.pages[0]?.id;
}

/**
 * BSD-282: Endgültig löschen dürfen nur der Besitzer und Gäste mit „Full access“; „Can edit“ legt in den Papierkorb.
 * Der Server lehnt es ohnehin ab, die Oberfläche bietet es dann gar nicht erst an.
 */
let deleteForeverAllowed = true;
/** BSD-235: Rolle je geteilter Seite (nur im Gast-Modus; `undefined` = Besitzer oder Rolle unbekannt). */
let guestRoles: ReadonlyMap<string, string> | undefined;
/** Was gilt, wenn keine geteilte Seite gefunden ist: anfangs offen (der Server entscheidet), nach einem Wechsel nur lesen. */
let guestElse: string | undefined;
let guestMode = false;

let guestStart: string | undefined;
let guestWorkspace: string | undefined;
let guestTrash = false;
let guestPerson = false;
/** Zuletzt gesehene Titel der Seiten dieses Gast-Tabs (nur im Speicher): bleibt stehen, wenn eine Seite verschwindet. */
const guestTitles = new Map<string, string>();
/** Seiten, die dieser Tab schon gezeigt hat (die Titel oben nennt auch der Server beim Start). */
const guestSeen = new Set<string>();

/**
 * BSD-235: Läuft dieser Tab als Gast (geteilter Link)? Die eine Abfrage für alles, was ein Gast nicht sieht; was er
 * sehen und tun darf, steht in shell/guestScope.ts (Hülle, Seitenleiste, ⌘K und Kürzel fragen dort).
 */
export const isGuest = (): boolean => guestMode;

/** Nur im Gast-Modus aufrufen. Unbekannte Rolle (Server nicht erreichbar) zählt als „Can edit“. */
export function setGuestAccess(me: (Pick<GuestMe, "pages"> & Partial<Pick<GuestMe, "workspace" | "ownTrash" | "kind">>) | undefined, start?: string) {
  guestMode = true;
  deleteForeverAllowed = me !== undefined && me.pages.some((p) => p.role === "full");
  guestRoles = me ? new Map(me.pages.map((p) => [p.id, p.role])) : undefined;
  guestElse = undefined;
  guestStart = start;
  guestWorkspace = me?.workspace?.trim() || undefined;
  guestTrash = me?.ownTrash === true;
  guestPerson = me?.kind === "user";
  guestTitles.clear();
  guestSeen.clear();
  for (const p of me?.pages ?? []) if (p.title.trim()) guestTitles.set(p.id, p.title);
}

/**
 * Der Zugang hat sich geändert, und der Gast bleibt auf der Seite: Ab jetzt gelten die neuen Rollen. Was nicht mehr
 * geteilt ist (`[]` = Link widerrufen), lässt sich nur noch lesen. Was der Tab von den Seiten weiß, bleibt stehen.
 */
export function changeGuestRoles(pages: GuestMe["pages"]) {
  deleteForeverAllowed = pages.some((p) => p.role === "full");
  guestRoles = new Map(pages.map((p) => [p.id, p.role]));
  guestElse = "view";
}

/**
 * Hat der Gast einen Papierkorb? Nur an Servern, die ihm lassen, was er selbst gelöscht hat – sonst verschwindet es
 * nach dem nächsten Sync, und eine Zeile „Trash“ blitzte nur kurz auf.
 */
export const guestKeepsTrash = (): boolean => guestMode && guestTrash;

/** Der Satz über dem Papierkorb eines Gastes: was dort liegt und was er damit tun kann. */
export function guestTrashHint(forever: boolean = deleteForeverAllowed, person: boolean = guestPerson): string {
  const what = person ? "Pages you deleted." : "Pages deleted through this link.";
  return forever ? `${what} They stay here until you delete them forever.` : `${what} Restore them here; only the owner can delete them forever.`;
}

/** Titel einer Seite merken, solange der Gast sie sieht (PageView). */
export function noteGuestTitle(id: string, title: string) {
  if (!guestMode) return;
  guestSeen.add(id);
  if (title.trim()) guestTitles.set(id, title);
}

/** Der Titel, den diese Seite zuletzt hatte (aus dem Tab oder vom Server genannt); `undefined`: nie gesehen. */
export const guestKnownTitle = (id: string): string | undefined => (guestMode ? guestTitles.get(id) : undefined);

/**
 * Fehlt die Seite nur, weil der erste Abgleich noch läuft? Nach einem Neuladen ist der Gast-Tab leer, bis der Server
 * geantwortet hat: „gelöscht“ oder „nicht geteilt“ wäre bis dahin geraten. Hat der Tab sie schon gezeigt, ist sie weg.
 */
export const guestStillComing = (id: string, sync: string | undefined): boolean => !guestSeen.has(id) && sync !== "synced" && sync !== "error";

/**
 * Die Seite, die der Gast offen hat, gibt es bei ihm nicht mehr. Was dort steht und wohin es weitergeht:
 *  · `home` gibt es noch (nur eine Unterseite ist weg) → zurück zur geteilten Seite;
 *  · sonst zeigt der Link nichts mehr → hinaus in den eigenen Workspace.
 * `known`: der Tab hat die Seite gesehen (oder der Server nennt sie) – nur dann ist „gelöscht“ die ehrliche Auskunft.
 */
export function guestGone(o: { known: boolean; home?: { title: string } | undefined }): { title: string; description: string; action: "home" | "leave"; label: string } {
  const title = o.known ? "The owner deleted this page" : "This page isn’t shared with you";
  if (o.home) {
    const name = o.home.title.trim() || "the shared page";
    return { title, description: o.known ? `The rest of “${name}” is still shared with you.` : `It may have been moved or deleted. “${name}” is still shared with you.`, action: "home", label: `Back to ${o.home.title.trim() ? `“${name}”` : name}` };
  }
  return { title, description: o.known ? "This link has nothing to show until they restore it." : "It may have been moved or deleted. Ask the owner for a new link.", action: "leave", label: "Open Based" };
}

/**
 * Der Weg hinaus: der eigene Workspace dieses Browsers ohne `?guest=` (wer keinen hat, bekommt den Startbildschirm).
 * Die Gast-Sitzung liegt nur im Speicher; der Link öffnet sie wieder.
 */
export function leaveGuest(loc: Pick<Location, "replace" | "pathname"> = location) {
  loc.replace(workspaceAddress(loc.pathname));
}

/** Seite, auf der der Gast landet (aus dem Link, sonst die erste geteilte); „Home“ des Gast-Tabs. */
export const guestHome = (): string | undefined => guestStart;

/** Name des Workspace, aus dem geteilt wird; `undefined`, wenn der Server ihn nicht nennt. */
export const guestWorkspaceName = (): string | undefined => guestWorkspace;

/** Rollen, wie das Share-Panel sie nennt (components/Share.tsx). */
const ROLE_LABEL: Readonly<Record<string, string>> = { view: "Can view", comment: "Can comment", edit: "Can edit", full: "Full access" };

/**
 * Rolle des Gastes auf dieser Seite: die der nächsten geteilten Seite auf dem Weg nach oben. `undefined`: kein Gast,
 * Rolle unbekannt (Server nicht erreichbar) oder die Seite liegt unter keiner geteilten.
 */
export function guestRole(pageID: string, parentOf: (id: string) => string | undefined): string | undefined {
  if (!guestRoles) return guestElse;
  let cur: string | undefined = pageID;
  for (let n = 0; cur && n < 1000; n++) {
    const role = guestRoles.get(cur);
    if (role !== undefined) return role;
    cur = parentOf(cur);
  }
  return guestElse;
}

/**
 * Der Satz für den Seitenkopf in zwei Teilen: wessen Seite der Gast ansieht (`from`) und was er darf (`may`). In der
 * schmalen Kopfzeile bleibt nur `may` stehen.
 */
export function guestNoticeParts(role: string | undefined, workspace: string | undefined = guestWorkspace): { from: string; may?: string } {
  const from = workspace ? `Shared by ${workspace}` : "Shared with you";
  const may = role === undefined ? undefined : ROLE_LABEL[role];
  return may ? { from, may } : { from };
}

/** Derselbe Satz am Stück („Shared by Acme · Can edit“). */
export function guestNotice(role: string | undefined, workspace: string | undefined = guestWorkspace): string {
  const { from, may } = guestNoticeParts(role, workspace);
  return may ? `${from} · ${may}` : from;
}

/**
 * BSD-235: Darf der Gast diese Seite bearbeiten? Maßgeblich ist die nächste geteilte Seite auf dem Weg nach oben
 * (`parentOf` liefert die Elternseite). „view“/„comment“ → nur lesen; „edit“/„full“ → bearbeiten. Kein Gast, Rolle
 * unbekannt oder keine geteilte Seite gefunden → bearbeiten (der Server entscheidet ohnehin, BSD-285), nach einem
 * Wechsel bei offener Seite nur lesen (changeGuestRoles).
 */
export function guestMayEdit(pageID: string, parentOf: (id: string) => string | undefined): boolean {
  const role = guestRole(pageID, parentOf);
  return role === undefined || role === "edit" || role === "full";
}

export const mayDeleteForever = (): boolean => deleteForeverAllowed;

/**
 * Hat der Besitzer die Rolle geändert, während der Gast die Seite offen hat? Vergleicht die Antwort von `/share/v1/me`
 * mit dem Stand dieses Tabs und liefert den Satz für den Gast („The owner changed your access to “Can view”.“), sonst
 * `undefined`. Der Tab lädt dann neu: ein Gast-Store lebt nur im Speicher, und was der Server nach dem Wechsel nicht
 * mehr annimmt, soll nicht weiter wie gespeichert aussehen.
 */
export function guestAccessChange(me: Pick<GuestMe, "pages"> & Partial<Pick<GuestMe, "kind">>): string | undefined {
  if (!guestRoles) return undefined;
  // Ein gültiger Link hat genau eine Freigabe. Liegt ihre Seite im Papierkorb, meldet der Server keine
  // lesbare Seite. Der Sync entfernt sie und bringt sie beim Wiederherstellen im selben Tab zurück.
  // Widerrufene Links behandelt watchGuestRevocation separat, entzogene Nutzerfreigaben weiter unten.
  if (me.kind === "link" && guestRoles.size === 1 && me.pages.length === 0) return undefined;
  const same = me.pages.length === guestRoles.size && me.pages.every((p) => guestRoles?.get(p.id) === p.role);
  if (same) return undefined;
  const roles = new Set(me.pages.map((p) => p.role));
  const label = roles.size === 1 ? ROLE_LABEL[me.pages[0]?.role ?? ""] : undefined;
  return label ? `The owner changed your access to “${label}”.` : "The owner changed what this link can do.";
}

/**
 * Der Zugang gilt noch, nennt aber keine Seite mehr: einer eingeladenen Person wurde der Zugriff genommen (ihr
 * Geräte-Token bleibt gültig), oder die geteilte Seite gibt es nicht mehr. `undefined` (Server nicht erreichbar) zählt nicht.
 */
export const guestHasNothing = (me: Pick<GuestMe, "pages"> | undefined): boolean => me !== undefined && me.pages.length === 0;

const NOTICE_KEY = "based.guest.notice";

/** Hinweis, der das Neuladen des Gast-Tabs überlebt (nur diese Sitzung); `takeGuestNotice` liest ihn genau einmal. */
export function keepGuestNotice(message: string, kv: Pick<Storage, "setItem"> = sessionStorage) {
  try { kv.setItem(NOTICE_KEY, message); } catch { /* ohne Ablage lädt der Tab eben ohne Hinweis neu */ }
}

export function takeGuestNotice(kv: Pick<Storage, "getItem" | "removeItem"> = sessionStorage): string | undefined {
  try {
    const message = kv.getItem(NOTICE_KEY) ?? undefined;
    if (message) kv.removeItem(NOTICE_KEY);
    return message;
  } catch { return undefined; }
}

/** So lange darf eine Abfrage unterwegs sein, bevor die nächste sie ersetzt. */
const STUCK_MS = 5000;

/**
 * BSD-235 Teil 3: Widerruf wirkt, während der Gast die Seite offen hat. Prüft `/share/v1/me` alle `intervalMs`, beim
 * Zurückkommen ins Fenster und wenn `poke()` gerufen wird (z. B. bei einem Sync-Fehler); ist der Link widerrufen oder
 * entfernt, wird `onRevoked` genau einmal gerufen. Gibt `{ stop, poke }` zurück. Netzfehler zählen nicht als Widerruf,
 * und erst die zweite Absage nach `confirmMs` gilt: Danach lädt der Tab neu, und was noch nicht gesendet ist, wäre weg.
 */
export function watchGuestRevocation(cfg: GuestConfig, onRevoked: () => void, o: { intervalMs?: number; confirmMs?: number; fetcher?: typeof fetch; events?: Pick<EventTarget, "addEventListener" | "removeEventListener">; onAccess?: (me: GuestMe) => void } = {}): { stop(): void; poke(): void } {
  let stopped = false;
  /** Die laufende Anfrage. Hängt sie (Netz weg, Rechner schlief), löst die nächste sie ab (Astra, E15-016). */
  let running: { since: number; abort: AbortController } | undefined;
  const check = async () => {
    if (stopped || (running && Date.now() - running.since < STUCK_MS)) return;
    running?.abort.abort();
    const mine = running = { since: Date.now(), abort: new AbortController() };
    let me = await fetchGuestMe(cfg, o.fetcher, mine.abort.signal);
    if (me === "revoked") {
      await new Promise((r) => setTimeout(r, o.confirmMs ?? 1500));
      if (stopped || running !== mine) return;
      mine.since = Date.now();
      me = await fetchGuestMe(cfg, o.fetcher, mine.abort.signal);
    }
    if (stopped || running !== mine) return;
    running = undefined;
    if (me === "revoked") { stop(); onRevoked(); }
    else if (me) o.onAccess?.(me);
  };
  const timer = setInterval(() => void check(), o.intervalMs ?? 15_000);
  const events = o.events ?? globalThis;
  const onEvent = () => void check();
  for (const e of ["focus", "online", "visibilitychange"]) events.addEventListener(e, onEvent);
  function stop() {
    stopped = true;
    running?.abort.abort();
    clearInterval(timer);
    for (const e of ["focus", "online", "visibilitychange"]) events.removeEventListener(e, onEvent);
  }
  return { stop, poke: () => void check() };
}
