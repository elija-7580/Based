// BSD-235 Teil 2: Gast-Modus im Web-Client. Ein Bearbeiten-/Ansehen-Link des Servers öffnet die App über
// `<web>/#/share/<Share-URL>` (das Geheimnis steht nur im Fragment, geht also an keinen Server). Die App legt die
// Gast-Konfiguration verschlüsselt ab (SecretStore, wie das Sync-Token), leitet auf `?guest=<id>` um und startet dann
// einen eigenen, vom Besitzer getrennten Store: eigener Lock-/Kanal-Name, nur im Speicher (der OPFS-Pool gehört dem
// Store-Tab des Besitzers), Sync mit dem Link-Geheimnis als Token. Der Server filtert, was der Gast sieht und ändern darf.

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

/** Was der Gast-Start braucht: verschlüsselter Speicher für benannte Geheimnisse. */
export interface GuestVault {
  getSecret(name: string): Promise<string | undefined>;
  setSecret(name: string, value: string | undefined): Promise<void>;
}

const secretName = (id: string) => `guest:${id}`;

export async function rememberGuest(vault: GuestVault, cfg: GuestConfig): Promise<string> {
  const id = await guestID(cfg);
  await vault.setSecret(secretName(id), JSON.stringify(cfg));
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

/** Antwort von GET /share/v1/me. `workspace`: Name des Workspace, aus dem geteilt wird (neuere Server). */
export interface GuestMe { kind: string; name: string; pages: { id: string; title: string; role: string }[]; workspace?: string }

/** Wer bin ich auf dem Server? `undefined` bei 401/403 (Link widerrufen oder abgelaufen) oder Netzfehler. */
export async function fetchGuestMe(cfg: GuestConfig, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<GuestMe | "revoked" | undefined> {
  try {
    const r = await fetcher(`${cfg.server.replace(/\/+$/, "")}/share/v1/me`, { headers: { Authorization: `Bearer ${cfg.secret}` } });
    if (r.status === 401 || r.status === 403 || r.status === 404) return "revoked";
    if (!r.ok) return undefined;
    return (await r.json()) as GuestMe;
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
let guestMode = false;

let guestStart: string | undefined;
let guestWorkspace: string | undefined;

/**
 * BSD-235: Läuft dieser Tab als Gast (geteilter Link)? Die eine Abfrage für alles, was ein Gast nicht sieht; was er
 * sehen und tun darf, steht in shell/guestScope.ts (Hülle, Seitenleiste, ⌘K und Kürzel fragen dort).
 */
export const isGuest = (): boolean => guestMode;

/** Nur im Gast-Modus aufrufen. Unbekannte Rolle (Server nicht erreichbar) zählt als „Can edit“. */
export function setGuestAccess(me: Pick<GuestMe, "pages" | "workspace"> | undefined, start?: string) {
  guestMode = true;
  deleteForeverAllowed = me !== undefined && me.pages.some((p) => p.role === "full");
  guestRoles = me ? new Map(me.pages.map((p) => [p.id, p.role])) : undefined;
  guestStart = start;
  guestWorkspace = me?.workspace?.trim() || undefined;
}

/**
 * Der Weg hinaus: der eigene Workspace dieses Browsers ohne `?guest=` (wer keinen hat, bekommt den Startbildschirm).
 * Die Gast-Sitzung liegt nur im Speicher; der Link öffnet sie wieder.
 */
export function leaveGuest(loc: Pick<Location, "replace" | "pathname"> = location) {
  loc.replace(loc.pathname);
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
  if (!guestRoles) return undefined;
  let cur: string | undefined = pageID;
  for (let n = 0; cur && n < 1000; n++) {
    const role = guestRoles.get(cur);
    if (role !== undefined) return role;
    cur = parentOf(cur);
  }
  return undefined;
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
 * unbekannt oder keine geteilte Seite gefunden → bearbeiten (der Server entscheidet ohnehin, BSD-285).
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
export function guestAccessChange(me: Pick<GuestMe, "pages">): string | undefined {
  if (!guestRoles) return undefined;
  const same = me.pages.length === guestRoles.size && me.pages.every((p) => guestRoles?.get(p.id) === p.role);
  if (same) return undefined;
  const roles = new Set(me.pages.map((p) => p.role));
  const label = roles.size === 1 ? ROLE_LABEL[me.pages[0]?.role ?? ""] : undefined;
  return label ? `The owner changed your access to “${label}”.` : "The owner changed what this link can do.";
}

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

/**
 * BSD-235 Teil 3: Widerruf wirkt, während der Gast die Seite offen hat. Prüft `/share/v1/me` alle `intervalMs`, beim
 * Zurückkommen ins Fenster und wenn `poke()` gerufen wird (z. B. bei einem Sync-Fehler); ist der Link widerrufen oder
 * entfernt, wird `onRevoked` genau einmal gerufen. Gibt `{ stop, poke }` zurück. Netzfehler zählen nicht als Widerruf.
 */
export function watchGuestRevocation(cfg: GuestConfig, onRevoked: () => void, o: { intervalMs?: number; fetcher?: typeof fetch; events?: Pick<EventTarget, "addEventListener" | "removeEventListener">; onAccess?: (me: GuestMe) => void } = {}): { stop(): void; poke(): void } {
  let stopped = false;
  let busy = false;
  const check = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      const me = await fetchGuestMe(cfg, o.fetcher);
      if (stopped) return;
      if (me === "revoked") { stop(); onRevoked(); }
      else if (me) o.onAccess?.(me);
    } finally { busy = false; }
  };
  const timer = setInterval(() => void check(), o.intervalMs ?? 15_000);
  const events = o.events ?? globalThis;
  const onEvent = () => void check();
  for (const e of ["focus", "online", "visibilitychange"]) events.addEventListener(e, onEvent);
  function stop() {
    stopped = true;
    clearInterval(timer);
    for (const e of ["focus", "online", "visibilitychange"]) events.removeEventListener(e, onEvent);
  }
  return { stop, poke: () => void check() };
}
