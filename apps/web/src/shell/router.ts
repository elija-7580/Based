// BSD-153: Navigation über schlichte Hash-Namen (#home, #graph, #prefs, #prefs-<seite>, #trash, #page-<id>; die claude.ai-
// Vorschau kennt nur #name, „settings“ ist dort reserviert) mit eigenem Verlauf für Vor/Zurück.

import { workspaceKey } from "./localWorkspace.js";
import { backSteps } from "./backSteps.js";
import { driveRouteFromHash, driveRouteToHash, type DriveRoute } from "../drive/route.js";

export type Route =
  | { name: "home" }
  | { name: "graph" }
  | { name: "library" }
  /** Vorlagen (28.12.2026). `from`: diese Seite wird gerade zur Vorlage („Save as template…“). */
  | { name: "templates"; from?: string }
  /** BSD-281: Reiter „Meetings“ der Library. */
  | { name: "meetings" }
  | { name: "settings"; page?: string }
  | { name: "trash" }
  /** Vollseiten-Chat (BSD-159). */
  | { name: "chat"; id?: string; message?: string; projectID?: string }
  /** Aufträge des Hauptagenten (BSD-195). */
  /** `request`: dieser Auftrag, unter „Requests“ aufgeschlagen (Ziel einer Meldung, 22.12.2026). */
  /** `at` (25.12.2026): Ort im Bereich, der ein eigener Schritt für Vor und Zurück ist (Requests, ein Projekt, ein Postfach); fehlt für den ersten. */
  | { name: "tasks"; request?: string; at?: string }
  /** `plan`: Agents → Plans mit diesem Plan gewählt (Agenten-Graph); `tab`: offener Reiter (#team-runs), fehlt für „Agents“. */
  /** `item`: Agent, Squad oder Routine, die im Reiter gewählt und sichtbar werden (Codex-Review F04–F06). */
  | { name: "team"; plan?: string; tab?: string; item?: string }
  /** Termine aller verbundenen Kalender als eigener Bereich. */
  /** `event`: diesen Termin zeigen; der Kalender öffnet ihn und schreibt die Adresse wieder auf #calendar. */
  | { name: "calendar"; event?: string }
  /** Aufnahmen (Meetings, Sprachnotizen) als eigener Bereich; `call` = eine Aufnahme (ID des Meeting-Blocks). */
  | { name: "calls"; voice?: boolean }
  /** `view`: offener Reiter, fehlt für den ersten; „Zurück“ landet wieder auf ihm (ebenso `tab` einer Person oder Firma). */
  | { name: "call"; id: string; view?: "transcript" }
  /** Firmen, Personen, Pipelines; `view` = people | pipeline-<id>; `customer` = eine Firma oder Person. */
  | { name: "customers"; view?: string }
  /** Codex-Review F14: `kind: "company"` gibt Firmen eine eigene Adresse (`#company-<id>`), Personen bleiben `#customer-<id>`. */
  | { name: "customer"; id: string; kind?: "company"; tab?: CustomerTab }
  /** Eigene Apps (28.12.2026): alle Apps; eine App mit ihrer Seite und dem gewählten Eintrag der Liste. */
  | { name: "apps" }
  | { name: "app"; id: string; page?: string; row?: string }
  | { name: "connections"; setup?: "welcome" | "guided" | `notion/${string}` }
  | { name: "mail"; thread?: string; at?: string }
  /** Eingang (11.12.2026): Vorschläge („For you“) und Benachrichtigungen. */
  | { name: "foryou"; at?: string }
  | { name: "notifications"; request?: string; at?: string }
  /** Drive (11.12.2026): Dateien und Ordner; Adressen in drive/route.ts. */
  | DriveRoute
  /** Coding-Agenten auf dem Server (BSD-223). */
  /** `session`: diese Sitzung öffnen; `task`: neue Sitzung für diese Aufgabe (28.12.2026). */
  | { name: "coding"; session?: string; task?: string }
  /** Agent-Detail (ein Lauf) und Projekt-Detail der Startseite (BSD-133). */
  /** `log` (24.12.2026): das ganze Protokoll des Laufs. Ohne `log` öffnet sich die Seite des Laufs in der Datenbank „Runs“. */
  | { name: "agent"; id: string; log?: true }
  | { name: "project"; id: string }
  /** BSD-101: `block` = Sprungziel auf der Seite („Copy link to block“). */
  | { name: "page"; id: string; block?: string };

/** Reiter einer Person oder Firma, die in der Adresse stehen („overview“ ist der erste und fehlt). */
const CUSTOMER_TABS = ["people", "timeline", "emails", "tasks", "files", "calls", "notes"] as const;
export type CustomerTab = (typeof CUSTOMER_TABS)[number];

/**
 * Codex-Review F01/F03 (13.12.2026): jede Kennung wird für sich kodiert und beim Lesen nachsichtig dekodiert. Eine
 * ID mit „/“, „%“ oder „@“ kommt so unverändert zurück, und eine abgeschnittene Adresse („%E2%8“) bricht den Start
 * nicht mehr ab (URIError), sie gilt dann wörtlich.
 */
export const enc = (s: string) => encodeURIComponent(s);
export function dec(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Weg zu einer Ansicht. `up`: ihre Liste oder ihr Bereich, aus einem „Back“ oder Escape der Ansicht selbst (kein neuer Schritt). */
export type Navigate = (r: Route, opts?: { up?: boolean; then?: () => void }) => void;

/** Ort im Bereich hinter „~“: `#tasks~requests`, `#mail~sent`. Nur diese Bereiche haben welche. */
const PLACE = /^(tasks|mail|foryou|notifications)~(.+)$/;
const withPlace = (name: string, at: string | undefined) => (at ? name + "~" + enc(at).replaceAll("%2F", "/") : name);

export function routeToHash(r: Route): string {
  switch (r.name) {
    case "home": return "home";
    case "graph": return "graph";
    case "library": return "library";
    case "templates": return r.from ? "templates/" + enc(r.from) : "templates";
    case "meetings": return "meetings";
    case "settings": return r.page ? "prefs-" + enc(r.page) : "prefs";
    case "trash": return "trash";
    case "chat": return r.projectID ? "chat-project/" + enc(r.projectID) : r.id ? "chat/" + enc(r.id) + (r.message ? "/" + enc(r.message) : "") : "chat";
    case "tasks": return r.request ? "tasks/" + enc(r.request) : withPlace("tasks", r.at);
    case "team": return r.plan ? "team-plan-" + enc(r.plan) : r.item ? `team-${r.tab ?? "agents"}/${enc(r.item)}` : r.tab && r.tab !== "agents" ? "team-" + r.tab : "team";
    case "calendar": return r.event ? "calendar/" + enc(r.event) : "calendar";
    case "calls": return r.voice ? "voice-notes" : "calls";
    case "call": return "call-" + enc(r.id) + (r.view ? "/" + r.view : "");
    case "customers": return r.view ? "customers-" + enc(r.view) : "customers";
    case "customer": return (r.kind === "company" ? "company-" : "customer-") + enc(r.id) + (r.tab ? "/" + r.tab : "");
    case "apps": return "apps";
    case "app": return "app-" + [r.id, ...(r.page ? [r.page, ...(r.row ? [r.row] : [])] : [])].map(enc).join("/");
    case "connections": return r.setup?.startsWith("notion/") ? r.setup : r.setup === "welcome" ? "connections/welcome" : r.setup ? "connections/setup" : "connections";
    case "mail": return r.thread ? "mail/" + enc(r.thread) : withPlace("mail", r.at);
    case "foryou": return withPlace("foryou", r.at);
    case "notifications": return r.request ? "notifications/" + enc(r.request) : withPlace("notifications", r.at);
    case "drive": return driveRouteToHash(r);
    case "coding": return r.task ? "coding/task/" + enc(r.task) : r.session ? "coding/" + enc(r.session) : "coding";
    case "agent": return (r.log ? "agentlog-" : "agent-") + enc(r.id);
    case "project": return "project-" + enc(r.id);
    case "page": return "page-" + enc(r.id) + (r.block ? "/" + enc(r.block) : "");
  }
}

export function routeFromHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  if (/^notion\/(?:[a-f0-9-]{36}|browse)$/.test(h)) return { name:"connections", setup: h as `notion/${string}` };
  const place = PLACE.exec(h);
  if (place) return { name: place[1] as "tasks" | "mail" | "foryou" | "notifications", at: dec(place[2]!) };
  const projectChat = /^chat-project\/([^/]+)$/.exec(h);
  if (projectChat) return { name: "chat", projectID: dec(projectChat[1]!) };
  const chat = /^chat\/([^/]+)(?:\/([^/]+))?$/.exec(h);
  if (chat) return { name: "chat", id: dec(chat[1]!), ...(chat[2] ? { message: dec(chat[2]) } : {}) };
  if (h.startsWith("app-") && h.length > 4) {
    const [id, page, row] = h.slice(4).split("/").map(dec);
    return { name: "app", id: id!, ...(page ? { page, ...(row ? { row } : {}) } : {}) };
  }
  if (h.startsWith("page-") && h.length > 5) {
    const [id, block] = h.slice(5).split("/");
    return { name: "page", id: dec(id!), ...(block ? { block: dec(block) } : {}) };
  }
  if (h.startsWith("notifications/") && h.length > 14) {
    // Eine Anfrage-ID ist nie „ungefähr“: kaputt heißt Eingang ohne Auswahl (approval.test.ts)
    try { return { name: "notifications", request: decodeURIComponent(h.slice(14)) }; }
    catch { return { name: "notifications" }; }
  }
  if (h.startsWith("agent-") && h.length > 6) return { name: "agent", id: dec(h.slice(6)) };
  if (h.startsWith("agentlog-") && h.length > 9) return { name: "agent", id: dec(h.slice(9)), log: true };
  if (h.startsWith("team-plan-") && h.length > 10) return { name: "team", plan: dec(h.slice(10)) };
  if (/^team-[a-z]+$/.test(h)) return { name: "team", tab: h.slice(5) };
  const teamItem = /^team-([a-z]+)\/(.+)$/.exec(h);
  if (teamItem) return { name: "team", tab: teamItem[1]!, item: dec(teamItem[2]!) };
  if (h.startsWith("project-") && h.length > 8) return { name: "project", id: dec(h.slice(8)) };
  if (h.startsWith("tasks/") && h.length > 6) return { name: "tasks", request: dec(h.slice(6)) };
  if (h.startsWith("templates/") && h.length > 10) return { name: "templates", from: dec(h.slice(10)) };
  if (h.startsWith("calendar/") && h.length > 9) return { name: "calendar", event: dec(h.slice(9)) };
  // Nur bekannte Reiter am Ende zählen; sonst gehört ein „/“ wie bisher zur Kennung.
  const transcript = /^call-(.+)\/transcript$/.exec(h);
  if (transcript) return { name: "call", id: dec(transcript[1]!), view: "transcript" };
  const record = /^(customer|company)-(.+)\/([a-z]+)$/.exec(h);
  const tab = CUSTOMER_TABS.find((t) => t === record?.[3]);
  if (record && tab) return { name: "customer", id: dec(record[2]!), ...(record[1] === "company" ? { kind: "company" as const } : {}), tab };
  if (h.startsWith("call-") && h.length > 5) return { name: "call", id: dec(h.slice(5)) };
  if (h.startsWith("customers-") && h.length > 10) return { name: "customers", view: dec(h.slice(10)) };
  if (h.startsWith("customer-") && h.length > 9) return { name: "customer", id: dec(h.slice(9)) };
  if (h.startsWith("company-") && h.length > 8) return { name: "customer", id: dec(h.slice(8)), kind: "company" };
  if (h.startsWith("mail/") && h.length > 5) return { name: "mail", thread: dec(h.slice(5)) };
  if (h.startsWith("prefs-") && h.length > 6) return { name: "settings", page: dec(h.slice(6)) };
  const codingTask = /^coding\/task\/([^/]+)$/.exec(h), codingSession = /^coding\/([^/]+)$/.exec(h);
  if (codingTask) return { name: "coding", task: dec(codingTask[1]!) };
  if (codingSession) return { name: "coding", session: dec(codingSession[1]!) };
  const drive = driveRouteFromHash(h);
  if (drive) return drive;
  switch (h) {
    case "graph": return { name: "graph" };
    case "library": return { name: "library" };
    case "templates": return { name: "templates" };
    case "meetings": return { name: "meetings" };
    case "prefs": case "settings": return { name: "settings" };
    // Bis 24.12.2026 die Adresse der Einstellungen ohne Seite; dort stand „Appearance“.
    case "appearance": return { name: "settings", page: "appearance" };
    case "trash": return { name: "trash" };
    case "chat": return { name: "chat" };
    case "tasks": return { name: "tasks" };
    case "team": return { name: "team" };
    case "calendar": return { name: "calendar" };
    case "voice-notes": return { name: "calls", voice: true };
    case "calls": return { name: "calls" };
    case "customers": return { name: "customers" };
    case "apps": return { name: "apps" };
    case "connections/setup": return { name: "connections", setup: "guided" };
    case "connections/welcome": return { name: "connections", setup: "welcome" };
    case "connections": return { name: "connections" };
    case "mail": return { name: "mail" };
    case "foryou": return { name: "foryou" };
    case "notifications": return { name: "notifications" };
    case "coding": return { name: "coding" };
    default: return { name: "home" };
  }
}

export const sameRoute = (a: Route, b: Route) => routeToHash(a) === routeToHash(b);

/**
 * Die Einstellungen sind im Verlauf ein einziger Halt (Elijá 25.11.2026: „Zurück“ aus den Einstellungen öffnete
 * scheinbar zufällige Seiten – es lief durch jede angeklickte Einstellungs-Seite). Der Wechsel zwischen ihren Seiten
 * ersetzt den Eintrag; „Zurück“ führt dorthin, wo man vor den Einstellungen war.
 */
const sameStop = (a: Route, b: Route) => (a.name === "settings" && b.name === "settings")
  // Ein Reiter von Agents ist ein Halt (25.12.2026, vorher alle zusammen: Zurück verließ gleich den Bereich). Was in ihm
  // gewählt ist (Agent, Squad, Plan), schreibt nur die Adresse fort.
  || (a.name === "team" && b.name === "team" && teamTab(a) === teamTab(b))
  // Eine Seite einer App ist ein Halt; welche Firma in ihrer Liste gewählt ist, schreibt nur die Adresse fort.
  || (a.name === "app" && b.name === "app" && a.id === b.id && a.page === b.page);
const teamTab = (r: Route & { name: "team" }) => (r.plan ? "plans" : r.tab ?? "agents");

/** Eine einzelne Sache (Seite, Lauf, Anruf, Datei, Mail …) im Unterschied zu einem Bereich mit seiner Liste. */
function isDetail(r: Route): boolean {
  switch (r.name) {
    case "page": case "agent": case "project": case "call": case "customer": case "app": case "settings": return true;
    case "mail": return !!r.thread;
    case "tasks": return !!r.request;
    case "calendar": return !!r.event;
    case "templates": return !!r.from;
    case "chat": return !!(r.id || r.projectID);
    case "notifications": return !!r.request;
    case "drive": return !!r.file;
    default: return false;
  }
}

/** Der Bereich, in dessen Liste eine Sache steht. */
const areaOf = (r: Route): Route["name"] =>
  r.name === "call" ? "calls" : r.name === "customer" ? "customers" : r.name === "agent" ? "team" : r.name === "app" ? "apps" : r.name;

/**
 * Wohin im Verlauf „Back“ oder Escape einer Ansicht gehört (`up`, 22.12.2026): zurück auf ihre Liste, damit man nicht
 * zwischen Liste und Sache pendelt. Home aus einer Seite heraus gilt ebenso als Rückkehr (Elijá 22.12.2026: „zurück mit
 * Wischen geht immer in die zuletzt geöffnete Seite hinein“). Ein Klick auf jeden anderen Bereich ist dagegen immer ein neuer Schritt (Elijá 25.12.2026:
 * „vor und zurück … sollte immer zur letzten Ansicht gehen, manchmal geht das zu weit zurück“). Ergebnis: Platz des Eintrags, auf den der Tab zurückgeht; "replace", wenn man aus einer Sache in
 * ihre Liste geht, ohne von dort gekommen zu sein; sonst `undefined` (ein gewöhnlicher neuer Schritt).
 */
export function returnTo(entries: readonly Route[], index: number, r: Route): number | "replace" | undefined {
  // Ein leerer Chat ist etwas Neues und keine Liste.
  if (isDetail(r) || r.name === "chat") return undefined;
  const here = entries[index]!;
  if (!isDetail(here) && here.name !== r.name) return undefined;
  for (let i = index - 1; i >= 0; i -= 1) {
    const e = entries[i]!;
    if (sameRoute(e, r)) return i;
    if (!isDetail(e) && e.name !== r.name) break;
  }
  return isDetail(here) && areaOf(here) === r.name ? "replace" : undefined;
}

/** Gespeicherte Verläufe aus der Zeit davor: aufeinanderfolgende Einstellungs-Einträge zu einem zusammenziehen. */
function mergeStops(entries: Route[], index: number): { entries: Route[]; index: number } {
  const out: Route[] = [];
  let at = 0;
  entries.forEach((r, i) => {
    const last = out[out.length - 1];
    if (last && sameStop(last, r)) {
      // der Eintrag, auf dem der Tab steht, gewinnt; sonst der zuletzt besuchte
      if (i <= index) out[out.length - 1] = r;
    } else out.push(r);
    if (i === index) at = out.length - 1;
  });
  return { entries: out, index: at };
}

/** Ein Tab der Shell: eigener Verlauf. */
export interface TabInfo {
  id: string;
  route: Route;
  canBack: boolean;
  canForward: boolean;
}

interface TabState {
  id: string;
  entries: Route[];
  index: number;
}

/** Gespeicherte Tabs (Routen als Hash-Namen). */
export interface SavedTabs {
  v: 1;
  tabs: { id: string; entries: string[]; index: number }[];
  active: string;
  /** Zwei Tabs nebeneinander (links, rechts); fehlt ohne geteilte Ansicht. */
  split?: [string, string];
}

/** Geteilte Ansicht: zwei Tabs nebeneinander. Sichtbar, solange einer der beiden der aktive Tab ist. */
export interface SplitView {
  left: TabInfo;
  right: TabInfo;
  /** Welche Hälfte der aktive Tab ist (dorthin gehen Seitenleiste, ⌘K und Zurück/Vor). */
  active: "left" | "right";
}

/** Verlauf einer Hälfte der geteilten Ansicht – für Zurück/Vor in deren Kopf (aktiviert die Hälfte zuerst). */
export interface PaneHistory {
  readonly route?: Route | undefined;
  subscribe(fn: () => void): () => void;
  readonly canBack: boolean;
  readonly canForward: boolean;
  back(): void;
  forward(): void;
}

/** Fragt vor dem Verschwinden der Ansichten in `tabs` nach ungespeicherten Entwürfen (shell/draftGuard.ts). */
export interface LeaveGuard {
  needs(tabs: readonly string[]): boolean;
  ask(tabs: readonly string[]): Promise<boolean>;
}

export interface TabsStorage {
  load(): SavedTabs | undefined;
  save(s: SavedTabs): void;
}

const MAX_ENTRIES = 50;
const TABS_KEY = workspaceKey("based.tabs");

/**
 * Tabs im Browser: sessionStorage gehört zu genau diesem Browser-Tab (überlebt Neuladen, mehrere Browser-Tabs kommen
 * sich nicht in die Quere); localStorage hält den letzten Stand für ein neues Fenster.
 */
export function browserTabsStorage(opts: { shared?: boolean; guestID?: string } = {}): TabsStorage {
  // BSD-202: ein Seitenfenster (`shared: false`) merkt sich seine Tabs nur für sich (sessionStorage), nie fürs nächste Fenster.
  const shared = !opts.guestID && (opts.shared ?? true);
  const key = opts.guestID ? "based.guestTabs." + opts.guestID : TABS_KEY;
  const get = (s: () => Storage | undefined) => {
    try {
      const raw = s()?.getItem(key);
      return raw ? (JSON.parse(raw) as SavedTabs) : undefined;
    } catch {
      return undefined;
    }
  };
  const put = (s: () => Storage | undefined, v: SavedTabs) => {
    try {
      s()?.setItem(key, JSON.stringify(v));
    } catch {
      // nur für diese Sitzung
    }
  };
  const session = () => globalThis.sessionStorage;
  const local = () => globalThis.localStorage;
  return {
    // Neu gestartet (nur der letzte Stand aus localStorage): Tabs und ihre Seite bleiben, der Weg dorthin nicht. Zurück
    // führte sonst nach dem Öffnen der App in Seiten aus der vorigen Sitzung (22.12.2026).
    load: () => get(session) ?? (shared ? startFresh(get(local)) : undefined),
    save(v) {
      put(session, v);
      if (shared) put(local, v);
    },
  };
}

function startFresh(s: SavedTabs | undefined): SavedTabs | undefined {
  if (!validSaved(s)) return undefined;
  return { ...s, tabs: s.tabs.map((t) => ({ id: t.id, entries: [t.entries[Math.min(Math.max(0, t.index | 0), t.entries.length - 1)]!], index: 0 })) };
}

const newTabID = () => Math.random().toString(36).slice(2, 10);

function validSaved(s: SavedTabs | undefined): s is SavedTabs {
  return !!s && s.v === 1 && Array.isArray(s.tabs) && s.tabs.length > 0 && s.tabs.every((t) => typeof t?.id === "string" && Array.isArray(t.entries) && t.entries.length > 0);
}

/** So lange darf der Browser für einen Schritt brauchen, und so lange muss er ruhig sein, wenn mehrere zusammenkamen. */
const RETURN_MS = 500, QUIET_MS = 150;

/**
 * Tabs mit je eigenem Verlauf (wie Notion/Browser). `route`, `navigate`, `back`, `forward` betreffen den aktiven Tab.
 *
 * Browser-Verlauf: Jede Navigation legt einen Eintrag an (`history.state.b` = Position), damit Zurück/Vor des
 * Browsers funktionieren – sie gehen im aktiven Tab zurück bzw. vor. Die Knöpfe der Shell ändern nur den Tab-Verlauf
 * und ersetzen den aktuellen Browser-Eintrag (der Browser-Verlauf ist über mehrere Tabs hinweg ohnehin nur ein Faden).
 * Die Adresse zeigt immer die Route des aktiven Tabs.
 */
export class History {
  private list: TabState[];
  private activeIndex = 0;
  private pos = 0;
  /** Der Eintrag vor unserem ersten ist nur ein Halt (`keepOneBehind`): Dort angekommen geht es gleich weiter hinaus. */
  private stop = false;
  private listeners = new Set<() => void>();
  private snapshot: readonly TabInfo[] = [];
  private pair: [string, string] | undefined;
  private splitSnapshot: SplitView | undefined;

  constructor(
    private readonly win: Pick<Window, "location" | "history" | "addEventListener"> = window,
    private readonly storage: TabsStorage | undefined = browserTabsStorage(),
    /** Startseite für neue Tabs und nach dem Schließen des letzten Tabs (Einstellung „Start page“). */
    private readonly home: () => Route = () => ({ name: "home" }),
  ) {
    const fromHash = routeFromHash(win.location.hash);
    const saved = storage?.load();
    if (validSaved(saved)) {
      this.list = saved.tabs.map((t) => ({ id: t.id, ...mergeStops(t.entries.map((h) => routeFromHash("#" + h)), Math.min(Math.max(0, t.index | 0), t.entries.length - 1)) }));
      this.activeIndex = Math.max(0, this.list.findIndex((t) => t.id === saved.active));
      const sp = saved.split;
      if (Array.isArray(sp) && sp.length === 2 && sp[0] !== sp[1] && sp.every((id) => this.list.some((t) => t.id === id))) this.pair = [sp[0], sp[1]];
    } else {
      this.list = [{ id: newTabID(), entries: [win.location.hash.replace(/^#\/?/, "") ? fromHash : this.home()], index: 0 }];
    }
    const st = win.history.state as { b?: number } | null;
    if (typeof st?.b === "number") this.pos = st.b;
    // Ausdrücklicher Hash (Link, Lesezeichen), der nicht zum gespeicherten Tab passt: dort hin
    if (win.location.hash.replace(/^#\/?/, "") && !sameRoute(fromHash, this.route)) this.push(this.active, fromHash);
    this.syncURL();
    this.refresh();
    win.addEventListener("popstate", () => {
      const s = win.history.state as { b?: number } | null;
      if (typeof s?.b === "number" && this.settling(s.b)) return;
      if (this.returning) { clearTimeout(this.returning.timer); this.returning = undefined; } // eine Adresse von Hand geht vor
      const allowed = this.allowed;
      this.allowed = false;
      const tab = this.active;
      const back = !allowed && typeof s?.b === "number" && s.b < this.pos;
      const over = back ? backSteps.covering() : undefined, layer = back ? over ?? backSteps.top() : undefined;
      if (layer) {
        // Der Browser ist schon einen Eintrag zurück; geschlossen wird nur die Ebene, die Ansicht bleibt.
        // Menü und Blatt fragen selbst nach ungesicherten Eingaben; die der Ansicht dahinter bleiben offen.
        return this.returnFrom(s!.b!, () => (over ? over.close() : this.guarded([this.activeID], () => layer.close())));
      }
      if (this.stop && s?.b === 0 && tab.index === 0) {
        this.pos = 0;
        this.stop = false;
        return this.win.history.back();
      }
      const manual = typeof s?.b !== "number" ? routeFromHash(win.location.hash) : undefined;
      const d = typeof s?.b !== "number" || s.b === this.pos ? 0 : s.b < this.pos ? -1 : 1;
      const to = manual ?? tab.entries[tab.index + d] ?? this.route, lost = this.leaving(to);
      if (!allowed && !sameRoute(to, this.route) && this.leaveGuard?.needs(lost)) {
        // Der Browser ist schon gegangen: erst zur Adresse der offenen Ansicht zurück, dann fragen. Ein neuer Eintrag an
        // ihrer Stelle schnitte ab, was danach kam, und Vor ginge nicht mehr (Astra, E16-016).
        if (!manual) {
          const by = s!.b! - this.pos;
          return this.returnFrom(s!.b!, () => this.guarded(lost, () => { this.allowed = true; this.win.history.go(by); }));
        }
        this.pos += 1;
        this.syncURL();
        return this.guarded(lost, () => {
          this.push(this.active, manual);
          this.syncURL();
          this.changed();
        });
      }
      if (typeof s?.b !== "number") {
        // Hash von Hand geändert: der Browser hat einen neuen Eintrag angelegt
        this.pos += 1;
        this.push(tab, routeFromHash(win.location.hash));
      } else {
        if (s.b < this.pos && tab.index > 0) tab.index -= 1;
        else if (s.b > this.pos && tab.index < tab.entries.length - 1) tab.index += 1;
        this.pos = s.b;
      }
      this.syncURL();
      this.changed();
    });
    backSteps.subscribe(() => {
      this.refresh();
      for (const fn of this.listeners) fn();
    });
  }

  // MARK: Browserverlauf zurückholen

  /** Unterwegs zur Stelle der offenen Ansicht. `straight`: bisher kam nichts dazwischen, die nächste Meldung ist die Ankunft. */
  private returning: { straight: boolean; then: () => void; timer?: ReturnType<typeof setTimeout> } | undefined;
  /** Der nächste Schritt des Browsers ist beantwortet und fragt nicht noch einmal. */
  private allowed = false;

  /** Den Browser von `at` zur offenen Ansicht zurückschicken; `then`, sobald er dort steht (er geht erst nach diesem Ereignis). */
  private returnFrom(at: number, then: () => void) {
    this.returning = { straight: true, then };
    this.win.history.go(this.pos - at);
    this.checkReturn(RETURN_MS);
  }
  /**
   * Gehört das Ereignis noch zum Zurückholen? Drückt jemand dabei noch einmal Zurück, zählt auch das nicht als Schritt.
   * Der Browser lässt dann Schritte aus: Es gilt, wo er steht, sobald er Ruhe gibt.
   */
  private settling(at: number): boolean {
    const r = this.returning;
    if (!r) return false;
    if (r.straight && at === this.pos) this.returned();
    else {
      r.straight = false;
      this.checkReturn(QUIET_MS);
    }
    return true;
  }
  private checkReturn(ms: number) {
    const r = this.returning;
    if (!r) return;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => {
      if (this.returning !== r) return;
      const at = (this.win.history.state as { b?: number } | null)?.b;
      if (typeof at !== "number" || at === this.pos) return this.returned();
      r.straight = false;
      this.win.history.go(this.pos - at);
      this.checkReturn(RETURN_MS);
    }, ms);
  }
  private returned() {
    const r = this.returning;
    this.returning = undefined;
    clearTimeout(r?.timer);
    r?.then();
  }

  // MARK: aktiver Tab

  private get active(): TabState {
    return this.list[this.activeIndex]!;
  }

  get route(): Route {
    const t = this.active;
    return t.entries[t.index]!;
  }

  /** Legt vor die erste Ansicht einen Halt, damit Zurück dort noch etwas schließen kann, statt die App zu verlassen. */
  keepOneBehind() {
    if (this.pos > 0) return;
    this.pos = 1;
    this.stop = true;
    this.win.history.pushState({ b: 1 }, "", "#" + routeToHash(this.route));
  }

  get canBack() {
    return this.active.index > 0 || !!backSteps.top();
  }
  get canForward() {
    const t = this.active;
    return t.index < t.entries.length - 1;
  }

  /**
   * Wo man steht und wie tief, für die Bewegung zwischen Seiten am Telefon (phone/pageSlide.ts). `key` endet auf die
   * Zahl der offenen Ebenen. Ein Abschnitt der Einstellungen und eine Sache, die ihre Liste ersetzt, liegen tiefer.
   */
  get place(): { key: string; depth: number } {
    const { id, index } = this.active, r = this.route, layers = backSteps.count();
    const inner = r.name === "settings" ? r.page !== undefined : isDetail(r);
    const depth = index * 2 + (inner ? 1 : 0);
    return { key: `${id}:${depth}:${layers}`, depth: depth + layers / 100 };
  }

  /**
   * Audit A-R1: Bevor eine sichtbare Ansicht verschwindet, fragt `needs()`, ob dort ein ungespeicherter Entwurf liegt;
   * dann entscheidet `ask()` (Save/Discard/Keep editing). Ohne Entwurf geht alles wie bisher sofort. `tabs`: die Tabs,
   * deren Ansicht verschwindet (nur der aktive Tab und die beiden Hälften sind aufgebaut, andere haben keinen Entwurf).
   */
  setLeaveGuard(guard: LeaveGuard | undefined) {
    this.leaveGuard = guard;
  }
  private leaveGuard: LeaveGuard | undefined;
  private guarded(tabs: readonly string[], go: () => void): void {
    const g = this.leaveGuard;
    if (!tabs.length || !g?.needs(tabs)) return go();
    // Speichern kann dauern: Steht man danach woanders oder zeigt eine der gefragten Ansichten längst etwas anderes, gilt
    // der alte Klick nicht mehr.
    const id = this.activeID;
    const shows = () => [id, ...tabs].map((t) => { const r = this.pane(t).route; return r && routeToHash(r); }).join("\n");
    const before = shows();
    void g.ask(tabs).then((ok) => { if (ok && this.activeID === id && shows() === before) go(); });
  }
  /** Die Tabs, deren Ansicht gerade zu sehen ist. */
  private get shown(): string[] {
    const s = this.split;
    return s ? [s.left.id, s.right.id] : [this.activeID];
  }
  /** Die andere sichtbare Hälfte. */
  private get opposite(): TabInfo | undefined {
    const s = this.split;
    return s && (s.active === "left" ? s.right : s.left);
  }
  /** Was verschwindet, wenn der aktive Tab `to` zeigt: seine Ansicht, und die andere Hälfte, wenn sie dasselbe zeigt. */
  private leaving(to: Route): string[] {
    const other = this.opposite;
    return [this.activeID, ...(other && sameRoute(other.route, to) ? [other.id] : [])];
  }

  /** `then`: sobald gewechselt ist (oder man schon da war), nicht bei „Keep editing“. */
  navigate(r: Route, opts: { replace?: boolean; up?: boolean; then?: () => void } = {}) {
    if (sameRoute(r, this.route) && !opts.replace) return opts.then?.();
    // Ersetzen (dieselbe Ansicht schreibt nur ihre Adresse fort) lässt den Entwurf stehen.
    if (!opts.replace) return this.guarded(this.leaving(r), () => { this.go(r, opts); opts.then?.(); });
    this.go(r, opts);
    opts.then?.();
  }

  private go(r: Route, opts: { replace?: boolean; up?: boolean } = {}) {
    if (sameRoute(r, this.route) && !opts.replace) return;
    const tab = this.active;
    // Aus dem Chat ist Home ein eigener Schritt: Zurück öffnet wieder dasselbe Gespräch.
    // Explizites „up“ (etwa am Telefon) behält den Rückweg zur Liste.
    const up = opts.up || (r.name === "home" && this.route.name !== "chat");
    const at = opts.replace || sameStop(r, this.route) ? "replace" : up ? returnTo(tab.entries, tab.index, r) : undefined;
    if (typeof at === "number") {
      tab.index = at;
      this.syncURL();
    } else if (at === "replace") {
      tab.entries[tab.index] = r;
      this.syncURL();
    } else {
      this.push(tab, r);
      this.pos += 1;
      this.win.history.pushState({ b: this.pos }, "", "#" + routeToHash(r));
    }
    this.changed();
  }

  /** `leave`: den Bereich verlassen, auch wenn in ihm noch eine Ebene offen ist. */
  back(opts: { leave?: boolean } = {}) {
    const layer = opts.leave ? undefined : backSteps.top();
    if (layer) return this.guarded([this.activeID], () => layer.close());
    const { entries, index } = this.active;
    if (index > 0) this.guarded(this.leaving(entries[index - 1]!), () => this.step(-1));
  }
  forward() {
    if (!this.canForward) return;
    this.guarded(this.leaving(this.active.entries[this.active.index + 1]!), () => this.step(1));
  }
  private step(d: -1 | 1) {
    if (d < 0 ? this.active.index === 0 : !this.canForward) return;
    this.active.index += d;
    this.syncURL();
    this.changed();
  }

  /** Einstellungen verlassen: zurück zum letzten Eintrag davor; gibt es keinen (Link direkt in die Einstellungen), zur Startseite. */
  leaveSettings() {
    this.leaveArea("settings");
  }
  /** Ebenso aus dem Chat als Seite („Open as side panel“), auch wenn man darin mehrere Chats geöffnet hat. */
  leaveArea(name: "settings" | "chat") {
    if (this.route.name === name) this.guarded(this.leaving(this.active.entries[this.before(name)] ?? this.home()), () => this.leaveNow(name));
  }
  /** Platz des letzten Eintrags vor dem Bereich `name`; -1, wenn es keinen gibt. */
  private before(name: Route["name"]): number {
    const { entries, index } = this.active;
    let i = index - 1;
    while (i >= 0 && entries[i]!.name === name) i -= 1;
    return i;
  }
  private leaveNow(name: Route["name"]) {
    const tab = this.active;
    if (this.route.name !== name) return;
    const i = this.before(name);
    if (i < 0) return this.go(this.home());
    tab.index = i;
    this.syncURL();
    this.changed();
  }

  // MARK: Tabs

  /** Alle Tabs (neues Array bei jeder Änderung, für useSyncExternalStore). */
  get tabs(): readonly TabInfo[] {
    return this.snapshot;
  }

  get activeID(): string {
    return this.active.id;
  }

  /** Neuer Tab rechts vom aktiven; `background`: der aktive bleibt (⌘-Klick). Mit einem Entwurf erst nach der Antwort. */
  openTab(r: Route = this.home(), opts: { background?: boolean } = {}): string {
    const tab: TabState = { id: newTabID(), entries: [r], index: 0 };
    this.guarded(opts.background ? [] : this.shown, () => {
      this.list.splice(this.activeIndex + 1, 0, tab);
      if (!opts.background) {
        this.activeIndex += 1;
        this.syncURL();
      }
      this.changed();
    });
    return tab.id;
  }

  activate(id: string) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0 || i === this.activeIndex) return;
    // In der geteilten Ansicht bleibt die andere Hälfte offen (nichts geht verloren); sonst verschwindet die Ansicht.
    this.guarded(this.opposite?.id === id ? [] : this.shown, () => this.activateNow(id));
  }
  private activateNow(id: string) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0 || i === this.activeIndex) return;
    this.activeIndex = i;
    this.syncURL();
    this.changed();
  }

  /** Tab schließen; nach dem letzten öffnet ein neuer Tab mit der Startseite – die App bleibt offen. */
  close(id: string = this.activeID) {
    const leaving = () => {
      const i = this.list.findIndex((t) => t.id === id), shown = this.shown;
      // Rückt nach der aktiven Hälfte ein dritter Tab nach, verschwindet auch die andere.
      const next = (this.list[i + 1] ?? this.list[i - 1])?.id;
      return !shown.includes(id) ? [] : id === this.activeID && next !== this.opposite?.id ? shown : [id];
    };
    const asked = leaving();
    // Kam während der Frage ein Tab dazwischen, verschwände auch die andere Hälfte: Dann wird für sie gefragt (Astra, E16-010).
    this.guarded(asked, () => leaving().every((t) => asked.includes(t)) ? this.closeNow(id) : this.close(id));
  }
  private closeNow(id: string) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0) return;
    const wasActive = i === this.activeIndex;
    this.list.splice(i, 1);
    if (this.pair?.includes(id)) this.pair = undefined;
    if (this.list.length === 0) this.list.push({ id: newTabID(), entries: [this.home()], index: 0 });
    if (i < this.activeIndex || (wasActive && this.activeIndex >= this.list.length)) this.activeIndex -= 1;
    this.activeIndex = Math.max(0, Math.min(this.activeIndex, this.list.length - 1));
    this.syncURL();
    this.changed();
  }

  // MARK: geteilte Ansicht (Aufbau wie Macro, 11.12.2026)

  /** Die geteilte Ansicht, wenn der aktive Tab zu ihr gehört und beide Hälften Verschiedenes zeigen. */
  get split(): SplitView | undefined {
    return this.splitSnapshot;
  }

  /**
   * `r` neben dem aktiven Tab öffnen (⌥-Klick, „Open in split view“). Gibt es die geteilte Ansicht schon, ersetzt `r`
   * die andere Hälfte; der Fokus bleibt, wo er ist. Dieselbe Route zweimal nebeneinander gibt es nicht.
   */
  openBeside(r: Route) {
    if (sameRoute(r, this.route)) return;
    const here = this.activeID;
    if (this.pair?.includes(here)) {
      const other = this.list.find((t) => t.id === (this.pair![0] === here ? this.pair![1] : this.pair![0]))!;
      if (sameRoute(r, other.entries[other.index]!)) return;
      return this.guarded(this.opposite ? [other.id] : [], () => {
        if (!this.pair?.includes(other.id)) return;
        this.push(other, r);
        this.changed();
      });
    } else {
      const tab: TabState = { id: newTabID(), entries: [r], index: 0 };
      this.list.splice(this.activeIndex + 1, 0, tab);
      this.pair = [here, tab.id];
    }
    this.changed();
  }

  /** Pair existing tabs without cloning either history. A new destination opens its own tab. */
  dock(target: { tab: string } | { route: Route }, side: "left" | "right") {
    const split = this.split;
    const current = this.activeID;
    const match = "tab" in target
      ? this.tabs.find((t) => t.id === target.tab)
      : this.tabs.find((t) => sameRoute(t.route, target.route));
    if ("tab" in target && !match) return;
    if (!split && "route" in target && sameRoute(target.route, this.route)) return;
    const opposite = split?.[side === "left" ? "right" : "left"];
    if (split && match?.id === split[side].id) return;
    if (split && opposite && match?.id === opposite.id) {
      this.pair = [split.right.id, split.left.id];
      return this.changed();
    }
    const adjacent = !split && match?.id === current
      ? this.tabs.slice(this.activeIndex + 1).concat(this.tabs.slice(0, this.activeIndex)).find((t) => !sameRoute(t.route, this.route))
      : undefined;
    const anchor = opposite ?? adjacent ?? this.tabs[this.activeIndex]!;
    const destination = "route" in target ? target.route : match!.route;
    if (sameRoute(anchor.route, destination)) return;
    // Replacing either pane must respect the same draft guard as changing tabs.
    const place = () => {
      // By ID: answering can rebuild the snapshot (an open layer closes) without changing the panes.
      if (this.activeID !== current || this.split?.left.id !== split?.left.id || this.split?.right.id !== split?.right.id) return;
      if (match && !this.list.some((t) => t.id === match.id)) return;
      const id = match?.id ?? newTabID();
      if (!match) this.list.splice(this.activeIndex + 1, 0, { id, entries: [destination], index: 0 });
      this.pair = side === "left" ? [id, anchor.id] : [anchor.id, id];
      if (split?.active === side) return this.activateNow(id);
      this.changed();
    };
    this.guarded(split ? [split[side].id] : [], place);
  }

  /** Geteilte Ansicht auflösen; beide Tabs bleiben offen, der aktive bleibt aktiv. */
  closeSplit() {
    if (!this.pair) return;
    const other = this.opposite;
    this.guarded(other ? [other.id] : [], () => {
      this.pair = undefined;
      this.changed();
    });
  }

  /**
   * In welche Richtung ein Tab gegangen ist, seit er `from` zeigte: 1 weiter, -1 zurück, 0 weder noch. Maßgeblich ist
   * der Platz des Eintrags selbst, nicht seine Nummer: Am vollen Verlauf rücken die Nummern nach. Hat die neue Ansicht
   * ihren Eintrag ersetzt, liegt eine einzelne Sache tiefer als ihre Liste.
   */
  travel(id: string, from: Route): -1 | 0 | 1 {
    const tab = this.list.find((t) => t.id === id);
    if (!tab) return 0;
    const at = tab.entries.indexOf(from);
    const way = at < 0 ? Number(isDetail(tab.entries[tab.index]!)) - Number(isDetail(from)) : tab.index - at;
    return way > 0 ? 1 : way < 0 ? -1 : 0;
  }

  /** Verlauf eines bestimmten Tabs (für die Kopfzeile seiner Hälfte). */
  pane(id: string): PaneHistory {
    const tab = () => this.list.find((t) => t.id === id);
    const own = () => this.activeID === id;
    return {
      subscribe: this.subscribe,
      get route() { const t = tab(); return t?.entries[t.index]; },
      get canBack() { return (tab()?.index ?? 0) > 0 || (own() && !!backSteps.top()); },
      get canForward() { const t = tab(); return !!t && t.index < t.entries.length - 1; },
      back: () => { this.activate(id); if (this.activeID === id) this.back(); },
      forward: () => { this.activate(id); if (this.activeID === id) this.forward(); },
    };
  }

  /** Tab an Position `to` verschieben (Ziehen). */
  move(id: string, to: number) {
    const from = this.list.findIndex((t) => t.id === id);
    if (from < 0) return;
    const target = Math.max(0, Math.min(to, this.list.length - 1));
    if (target === from) return;
    const activeID = this.activeID;
    const [tab] = this.list.splice(from, 1);
    this.list.splice(target, 0, tab!);
    this.activeIndex = this.list.findIndex((t) => t.id === activeID);
    this.changed();
  }

  /** Nächster/vorheriger Tab (ringsum). */
  cycle(delta: number) {
    const n = this.list.length;
    if (n < 2) return;
    this.activate(this.list[(((this.activeIndex + delta) % n) + n) % n]!.id);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  // MARK: intern

  private push(tab: TabState, r: Route) {
    tab.entries.splice(tab.index + 1);
    tab.entries.push(r);
    tab.index = tab.entries.length - 1;
    if (tab.entries.length > MAX_ENTRIES) {
      tab.entries.shift();
      tab.index -= 1;
    }
  }

  private syncURL() {
    this.win.history.replaceState({ b: this.pos }, "", "#" + routeToHash(this.route));
  }

  private refresh() {
    this.snapshot = this.list.map((t) => ({ id: t.id, route: t.entries[t.index]!, canBack: t.index > 0, canForward: t.index < t.entries.length - 1 }));
    const left = this.pair && this.snapshot.find((t) => t.id === this.pair![0]);
    const right = this.pair && this.snapshot.find((t) => t.id === this.pair![1]);
    const active = this.list[this.activeIndex]?.id;
    this.splitSnapshot = left && right && (active === left.id || active === right.id) && !sameRoute(left.route, right.route)
      ? { left, right, active: active === left.id ? "left" : "right" }
      : undefined;
  }

  private changed() {
    this.refresh();
    this.storage?.save({ v: 1, tabs: this.list.map((t) => ({ id: t.id, entries: t.entries.map(routeToHash), index: t.index })), active: this.activeID, ...(this.pair ? { split: this.pair } : {}) });
    for (const fn of this.listeners) fn();
  }
}
