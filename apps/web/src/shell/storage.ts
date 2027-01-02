// BSD-153: was die Web-Shell im Browser behält (nicht im Workspace): Gerätekennung, Sync-Server, zuletzt geöffnete
// Seiten, aufgeklappte Seiten in der Seitenleiste. Alles über localStorage; scheitert das (privater Modus), gilt es
// nur für diese Sitzung. Ausnahme: Sync-Server und Token liegen verschlüsselt in IndexedDB (secrets.ts).
import { activeSlot, workspaceKey } from "./localWorkspace.js";
import { WELCOME_TITLE } from "./names.js";
import type { SyncConfig } from "../worker/protocol.js";
import { indexedDBKV, memoryKV, SecretStore } from "./secrets.js";
import { familyNavPrefs } from "./sidebarNav.js";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = storage()?.getItem(workspaceKey(key));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === undefined) storage()?.removeItem(workspaceKey(key));
    else storage()?.setItem(workspaceKey(key), JSON.stringify(value));
  } catch {
    // nur für diese Sitzung
  }
}

/** DeviceNodeStore-Gegenstück im Hauptthread (der Worker hat kein localStorage). */
export const deviceNode = {
  get: (): string | undefined => read<string | undefined>("based.device", undefined),
  set: (node: string) => write("based.device", node),
};

/**
 * BSD-30 (ADR 0014): Dieses Gerät führt Properties als eigene Records. Einmal eingeschaltet, stellt der Worker die
 * Datei beim nächsten Start um; die Datei bleibt danach umgestellt, auch wenn der Eintrag fehlt.
 */
export const propertyRecordsSetting = {
  get: (): boolean => read<unknown>("based.propertyRecords", false) === true,
  /** BSD-569: ausdrücklich `false` hält eine neue Datei im alten Format (Tests der Umstellung); ohne Eintrag entscheidet die Datei. */
  pinnedOld: (): boolean => read<unknown>("based.propertyRecords", undefined) === false,
  set: (on: boolean) => write("based.propertyRecords", on),
};

/**
 * ADR 0017 Stufe B (Versuch): beim Start nur das Gerüst laden, Seiteninhalt beim Öffnen. Gilt ab dem nächsten Start.
 * Aus = wie bisher alles laden; die Datei bleibt dieselbe (zwei Indizes mehr).
 */
export const lazyStoreSetting = {
  get: (): boolean => read<unknown>("based.lazyStore", false) === true,
  set: (on: boolean) => write("based.lazyStore", on),
};

let secrets: SecretStore | undefined;
const secretStore = () => (secrets ??= new SecretStore(typeof indexedDB === "undefined" ? memoryKV() : indexedDBKV(workspaceKey("based-secrets"), { mayBeMissing: () => read<unknown>(SYNC_SAVED, false) !== true })));
/** Die verschlüsselte Ablage (IndexedDB; ohne IndexedDB nur für diese Sitzung im Speicher – nie Klartext im localStorage). */
export const secretVault = (): SecretStore => secretStore();
let syncCache: SyncConfig | undefined;
/** BSD-235: im Gast-Tab nie den Klartext-Eintrag des Besitzers aus localStorage übernehmen (und dort löschen). */
let noMigrate = false;
let syncWrite: Promise<void> = Promise.resolve();
/** Zählt jede Änderung: Ein Lesen, das davor begann, gilt danach nicht mehr (Astra, E16-007). */
let syncRev = 0;
const syncListeners = new Set<() => void>();
/**
 * Merkzettel (kein Geheimnis, nur ja/nein): In der verschlüsselten Ablage liegt ein Sync-Server. Lässt sie sich beim
 * Start nicht lesen, sieht das sonst genauso aus wie „kein Server eingestellt“.
 */
const SYNC_SAVED = "based.syncSaved";
let syncUnread = false;
function noteSync(c: SyncConfig | undefined) {
  if (noMigrate) return; // Gast: gehört nicht dem Besitzer dieses Browsers
  const saved = !!c?.url;
  if ((read<unknown>(SYNC_SAVED, false) === true) !== saved) write(SYNC_SAVED, saved || undefined);
}

/**
 * Sync-Server und Token. Gespeichert verschlüsselt in IndexedDB (asynchron); `get`/`set` arbeiten auf einer Kopie im
 * Speicher, die `load()` beim Start füllt (und dabei den alten Klartext-Eintrag aus localStorage übernimmt).
 */
export const syncConfig = {
  get: (): SyncConfig | undefined => syncCache,
  subscribe: (fn: () => void) => { syncListeners.add(fn); return () => { syncListeners.delete(fn); }; },
  /** Erst nach dem Speichern im Tresor gilt die Wahl und erfahren es die Abonnenten (beide Stände, 12.12.2026). */
  save: (c: SyncConfig | undefined): Promise<void> => {
    const value = c ? { ...c } : undefined;
    syncRev += 1;
    const write = syncWrite.then(async () => {
      await secretStore().setSync(value);
      noteSync(value);
      syncUnread = false;
      syncCache = value;
      for (const fn of syncListeners) fn();
    });
    syncWrite = write.catch(() => undefined);
    return write;
  },
  set: (c: SyncConfig | undefined) => {
    const value: SyncConfig | undefined = c?.url ? { url: c.url, token: c.token, ...(c.collab === undefined ? {} : { collab: c.collab }) } : undefined;
    syncCache = value;
    syncRev += 1;
    syncWrite = syncWrite.then(async () => { await secretStore().setSync(value); noteSync(value); syncUnread = false; }).catch(() => undefined);
  },
  /** Wartet, bis die letzte Änderung verschlüsselt in IndexedDB liegt (vor dem Verbinden: sonst kann ein schnelles
   *  Neuladen sie verlieren). */
  flush: (): Promise<void> => syncWrite,
  /** Aus IndexedDB lesen (beim Start und wenn dieser Tab den Store übernimmt – ein anderer Tab kann ihn geändert haben). */
  async load(): Promise<SyncConfig | undefined> {
    await syncWrite;
    const rev = syncRev;
    try {
      const s = secretStore();
      if (!noMigrate && activeSlot === 1) await s.migrate(storage());
      const read = await s.getSync();
      if (rev !== syncRev) return this.load();
      syncCache = read;
      syncUnread = false;
      noteSync(syncCache);
    } catch {
      if (rev !== syncRev) return this.load();
      // IndexedDB nicht nutzbar (manche privaten Fenster): alter Eintrag gilt für diese Sitzung
      const v = read<Partial<SyncConfig> | undefined>("based.sync", undefined);
      syncCache = v?.url ? { url: v.url, token: v.token ?? "" } : syncCache;
      syncUnread = !syncCache && !noMigrate && read<unknown>(SYNC_SAVED, false) === true;
    }
    return syncCache;
  },
  /** Hier ist ein Server gespeichert, das letzte `load` konnte ihn aber nicht lesen (nicht dasselbe wie „keiner“). */
  unread: (): boolean => syncUnread,
  /** Hier ist ein Server gespeichert, ob schon gelesen oder nicht. Gleich nach dem Start ist `get` noch leer. */
  saved: (): boolean => !!syncCache?.url || (!noMigrate && read<unknown>(SYNC_SAVED, false) === true),
  /** Nach einem späten `load`: wer die Einstellung schon gezeichnet hat, zeichnet neu. */
  announce: () => { for (const fn of syncListeners) fn(); },
  /** Für Tests: anderen Speicher verwenden. */
  _use(store: SecretStore, opts: { noMigrate?: boolean } = {}) {
    secrets = store;
    syncCache = undefined;
    noMigrate = opts.noMigrate === true;
    syncUnread = false;
  },
};

export interface RecentEntry {
  id: string;
  /** ms seit 1970. */
  at: number;
  /** Last acknowledged edit on this device. Opening a page leaves it untouched. */
  editedAt?: number;
}

/** Only Home promotes edited pages. For older entries keep the original visit order. */
export function resumePages(entries: readonly RecentEntry[]): RecentEntry[] {
  const stamp = (e: RecentEntry) => typeof e.editedAt === "number" && Number.isFinite(e.editedAt) && e.editedAt > 0 ? e.editedAt : 0;
  return [...entries].sort((a, b) => stamp(b) - stamp(a));
}

const RECENT_MAX = 20;
const recentListeners = new Set<(r: RecentEntry[]) => void>();

/** Zuletzt geöffnete Seiten, neueste zuerst. */
export const recentPages = {
  get: (): RecentEntry[] => {
    const list = read<RecentEntry[]>("based.recent", []);
    return Array.isArray(list) ? list.filter((e) => typeof e?.id === "string") : [];
  },
  edited(id: string, now = Date.now()) {
    const entries = recentPages.get();
    const item = entries.find(e => e.id === id);
    if (!item) return;
    item.editedAt = now;
    write("based.recent", entries);
    for (const fn of recentListeners) fn(entries);
  },
  touch(id: string, now = Date.now()): RecentEntry[] {
    const entries = recentPages.get();
    const editedAt = entries.find(e => e.id === id)?.editedAt;
    const next = [{ id, at: now, ...(editedAt ? { editedAt } : {}) }, ...entries.filter((e) => e.id !== id)].slice(0, RECENT_MAX);
    write("based.recent", next);
    for (const fn of recentListeners) fn(next);
    return next;
  },
  subscribe(fn: (r: RecentEntry[]) => void): () => void {
    recentListeners.add(fn);
    return () => recentListeners.delete(fn);
  },
};

/**
 * Selbst gewähltes Home (Einstellungen → My settings, oder Rechtsklick auf eine Seite → „Set as Home“): eine Seiten-ID
 * oder `undefined` für das Dashboard. „Home“ in der Seitenleiste, neue Tabs und der App-Start führen dorthin.
 */
const startPageListeners = new Set<() => void>();
const START_PAGE_FALLBACK = "based.startPage.fallback";
const START_PAGE_AUTO = "based.startPage.auto";
const START_PAGE_DECIDED = "based.startPage.decided";
const START_PAGE_TRASHED = "based.startPage.trashed";
const storedPage = (key: string): string | undefined => {
  const v = read<unknown>(key, undefined);
  return typeof v === "string" && v ? v : undefined;
};
export const startPage = {
  /** Wohin Home ohne AI führt: die gewählte Seite, sonst die automatisch besetzte. */
  get: (): string | undefined => startPage.withAgents() ?? startPage.auto(),
  // An automatic start page for notes mode should never hide the agent dashboard.
  // Existing choices without a marker remain explicit, even on older devices.
  /** Die selbst gewählte Seite (nie eine automatisch besetzte). */
  withAgents: (): string | undefined => {
    const id = storedPage("based.startPage");
    return id && read<unknown>(START_PAGE_FALLBACK, undefined) !== id ? id : undefined;
  },
  /**
   * Die Seite, die die Shell ohne AI von sich aus als Home besetzt hat. Sie steht seit 24.12.2026 unter einem eigenen
   * Schlüssel: bis dahin überschrieb sie die Wahl des Nutzers, sobald dessen Seite im Workspace (noch) fehlte, und galt
   * vor dem 21.12. danach selbst als gewählt. Ältere Einträge (Wahl mit Markierung) werden weiter gelesen.
   */
  auto: (): string | undefined => {
    const id = storedPage("based.startPage");
    return storedPage(START_PAGE_AUTO) ?? (id && read<unknown>(START_PAGE_FALLBACK, undefined) === id ? id : undefined);
  },
  set: (id: string | undefined, source: "user" | "fallback" = "user") => {
    if (source === "fallback") {
      // Eine alte automatische Besetzung räumt ihren Platz; eine echte Wahl bleibt unberührt.
      if (!startPage.withAgents()) { write("based.startPage", undefined); write(START_PAGE_FALLBACK, undefined); }
      write(START_PAGE_AUTO, id);
    } else {
      write("based.startPage", id);
      write(START_PAGE_FALLBACK, undefined);
      write(START_PAGE_AUTO, undefined);
      write(START_PAGE_DECIDED, true);
      write(START_PAGE_TRASHED, undefined);
    }
    startPageListeners.forEach((f) => f());
  },
  /**
   * Feedback 20. 11.: Home wurde nach Löschen oder „Remove as Home“ sofort mit der nächsten Seite neu besetzt. Die
   * Shell besetzt Home nur noch, wenn auf diesem Gerät nie etwas gewählt wurde oder die gewählte Seite in diesem
   * Workspace nie vorkam (anderer oder neuer Workspace) – siehe `homeStaysEmpty`.
   */
  cleared: (): boolean => read<unknown>(START_PAGE_DECIDED, false) === true && read<unknown>("based.startPage", undefined) === undefined,
  /** Die Home-Seite liegt im Papierkorb: merken, damit sie auch nach endgültigem Löschen nicht ersetzt wird. */
  noteTrashed: (id: string) => {
    if (read<unknown>(START_PAGE_TRASHED, undefined) !== id) write(START_PAGE_TRASHED, id);
  },
  trashed: (): string | undefined => {
    const v = read<unknown>(START_PAGE_TRASHED, undefined);
    return typeof v === "string" ? v : undefined;
  },
  subscribe: (f: () => void) => {
    startPageListeners.add(f);
    return () => void startPageListeners.delete(f);
  },
};

/**
 * Wohin „Home“ führt: die gewählte Seite, solange es sie gibt (nicht gelöscht, nicht im Papierkorb), sonst das
 * Dashboard. `live` = IDs der vorhandenen Seiten; fehlt es (Workspace lädt noch), gilt die Wahl.
 */
export function homeTarget(chosen: string | undefined, live?: { has(id: string): boolean }): { name: "page"; id: string } | { name: "home" } {
  return chosen && (!live || live.has(chosen)) ? { name: "page", id: chosen } : { name: "home" };
}

/**
 * Welche Seite ohne AI als Home gilt: die gewählte, solange der Workspace sie kennt (auch im Papierkorb) oder noch
 * lädt; kennt er sie nicht, die automatisch besetzte. Die Wahl selbst wird dabei nie überschrieben.
 */
export function homeChoiceFor(
  chosen: string | undefined,
  auto: string | undefined,
  outline: { nodes: Readonly<Record<string, unknown>>; trash: readonly { id: string }[] } | undefined,
): string | undefined {
  if (!chosen) return auto;
  if (!outline || outline.nodes[chosen] || outline.trash.some((t) => t.id === chosen)) return chosen;
  return auto ?? chosen;
}

/**
 * Feedback 20. 11.: Bleibt Home leer (statt eine andere Seite nachrücken zu lassen)? Ja, wenn man Home selbst entfernt
 * hat (`cleared`), die gewählte Seite im Papierkorb liegt oder dort lag (`trashedID`, auch nach endgültigem Löschen).
 * Kennt der Workspace die gewählte Seite gar nicht (anderer oder frischer Workspace), darf die Shell eine wählen.
 */
export function homeStaysEmpty(
  chosen: string | undefined,
  o: { cleared: boolean; trashedID?: string | undefined },
  outline: { nodes: Readonly<Record<string, unknown>>; trash: readonly { id: string }[] } | undefined,
): boolean {
  if (!chosen) return o.cleared;
  if (!outline) return false;
  if (outline.trash.some((t) => t.id === chosen)) return true;
  return !outline.nodes[chosen] && o.trashedID === chosen;
}

export { WELCOME_TITLE };

/**
 * BSD-461: Home ohne AI und ohne gewählte Home-Seite. Statt eine leere Seite „Home“ anzulegen, wird eine vorhandene
 * Seite Home: „Welcome to Based“ oben unter Private, sonst die erste Seite unter Private, sonst die erste Seite
 * irgendwo oben in der Seitenleiste. Nur Seiten (keine Datenbanken), nichts aus dem Papierkorb. `undefined` = der
 * Workspace hat keine Seite – dann (und nur dann) legt die Shell eine an.
 */
export function fallbackHomePage(
  outline: { sections: readonly { id: string }[]; children: Readonly<Record<string, readonly string[]>>; nodes: Readonly<Record<string, { kind: string }>>; trash: readonly { id: string }[] },
  titles: ReadonlyMap<string, string>,
): string | undefined {
  const trashed = new Set(outline.trash.map((t) => t.id));
  const pages = (key: string) => (outline.children[key] ?? []).filter((id) => outline.nodes[id]?.kind === "page" && !trashed.has(id));
  const priv = pages("section:private");
  const welcome = priv.find((id) => titles.get(id) === WELCOME_TITLE);
  if (welcome) return welcome;
  if (priv[0]) return priv[0];
  for (const s of outline.sections) {
    const first = pages("section:" + s.id)[0];
    if (first) return first;
  }
  return undefined;
}

// Von Hand aufgeklappte Seiten der Seitenleiste. Bis 25.11.2026 stand unter „based.expanded“ auch alles, was die App
// selbst aufgeklappt hatte (der Weg zu jeder je besuchten Seite) – das lässt sich nicht mehr trennen, deshalb beginnt
// die Liste unter einem neuen Schlüssel einmal zugeklappt. Der alte Eintrag bleibt liegen.
export const expandedPages = {
  get: (): Set<string> => new Set(read<string[]>("based.expandedByHand", [])),
  set: (s: ReadonlySet<string>) => write("based.expandedByHand", [...s]),
};

export const collapsedSections = {
  get: (): Set<string> => new Set(read<string[]>("based.collapsed", [])),
  set: (s: ReadonlySet<string>) => write("based.collapsed", [...s]),
};

// BSD-205: Wochenbeginn (Einstellungen → Language & region), pro Gerät; `undefined` = aus der Sprache des Systems.
const weekStartListeners = new Set<() => void>();
export const weekStartPref = {
  get: (): number | undefined => {
    const v = read<unknown>("based.weekStart", undefined);
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6 ? v : undefined;
  },
  set: (day: number | undefined) => {
    write("based.weekStart", day);
    weekStartListeners.forEach((fn) => fn());
  },
  subscribe: (fn: () => void) => {
    weekStartListeners.add(fn);
    return () => weekStartListeners.delete(fn);
  },
};

// Ein anderes Fenster hat eine Einstellung geändert: neu lesen und zeichnen, sonst überschriebe die nächste Änderung
// hier die von dort (Astra, E16-015: zwei ausgeblendete Kalender).
const devicePrefs = new Map<string, () => void>();
globalThis.window?.addEventListener?.("storage", (e) => {
  if (e.key === null) devicePrefs.forEach((again) => again());
  else devicePrefs.get(e.key)?.();
});

/** Was gerade wirklich im Speicher steht, ungelesen: zum Vergleich, ob ein anderes Fenster geschrieben hat. */
function rawValue(key: string): string | null {
  try { return storage()?.getItem(workspaceKey(key)) ?? null; } catch { return null; }
}

/** Einfache Einstellung pro Gerät mit Benachrichtigung (für useSyncExternalStore). */
function devicePref<T>(key: string, fallback: T, valid: (v: unknown) => v is T) {
  const listeners = new Set<() => void>();
  let cache: { v: T } | undefined;
  let seen: string | null = null;
  devicePrefs.set(workspaceKey(key), () => { cache = undefined; listeners.forEach((fn) => fn()); });
  const get = (): T => {
    if (!cache) {
      const v = read<unknown>(key, undefined);
      cache = { v: valid(v) ? v : fallback };
      seen = rawValue(key);
    }
    return cache.v;
  };
  return {
    get,
    /**
     * Vor dem Ändern einer Liste: auch das, was ein anderes Fenster eben geschrieben hat und dessen „storage“-Ereignis noch
     * unterwegs ist. Was sich hier nicht speichern ließ (voller Speicher), bleibt für diese Sitzung stehen.
     */
    latest: (): T => {
      if (cache && rawValue(key) !== seen) { cache = undefined; listeners.forEach((fn) => fn()); }
      return get();
    },
    set: (v: T) => {
      cache = { v };
      write(key, v);
      seen = rawValue(key);
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

/**
 * Eine benannte Ansicht der Projektübersicht. `hidden` nennt ausgeblendete Angaben außer People (#825). Ältere Ansichten haben
 * das Feld nicht und zeigen alles; gelesen wird es mit `hiddenIn` (home/projectOverview.ts), das Unbekanntes verträgt.
 */
export type SavedProjectView = { name: string; filter: string; search: string; layout: string; sort: string; secondary: string; people: boolean; hidden?: string[] };
export const savedProjectViews = devicePref<SavedProjectView[]>("based.projects.views", [], (v): v is SavedProjectView[] =>
  Array.isArray(v) && v.every(view => view && typeof view.people === "boolean" &&
    ["name", "filter", "search", "layout", "sort", "secondary"].every(key => typeof view[key] === "string")));
export const personalIssueIDs = devicePref<string[]>("based.tasks.personalIssues", [], (v): v is string[] => Array.isArray(v) && v.every(id => typeof id === "string"));
export const projectHomePins = devicePref<string[]>("based.projects.pins", [], (v): v is string[] => Array.isArray(v) && v.every(id => typeof id === "string"));
export const projectHomeHidden = devicePref<string[]>("based.projects.hidden", [], (v): v is string[] => Array.isArray(v) && v.every(id => typeof id === "string"));

/** Coding: worin man zuletzt begonnen hat, „based“ oder ein anderes Programm (brain acp/hosts.ts). */
export const codingPlacePref = devicePref<string>("based.coding.runsIn", "based", (v): v is string => typeof v === "string");

export interface NewPageFormat { font: "default" | "serif" | "mono"; smallText: boolean; fullWidth: boolean }
const isNewPageFormat = (v: unknown): v is NewPageFormat => {
  const o = v as Partial<NewPageFormat> | undefined;
  return !!o && typeof o === "object" && (o.font === "default" || o.font === "serif" || o.font === "mono") && typeof o.smallText === "boolean" && typeof o.fullWidth === "boolean";
};
/** BSD-168: Schrift, Small text und Full width für neue Seiten (Einstellungen → My settings → New pages). */
export const newPageFormat = devicePref<NewPageFormat>("based.newPageFormat", { font: "default", smallText: false, fullWidth: false }, isNewPageFormat);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
/** BSD-168: Rechtschreibprüfung beim Schreiben (Standard an, wie Swift). */
export const spellCheckPref = devicePref<boolean>("based.spellCheck", true, isBool);
/** BSD-373: Breite des Side Peek in px (pro Gerät); `undefined` = Standardbreite. */
export const peekWidthPref = devicePref<number | undefined>("based.peekWidth", undefined, (v): v is number | undefined => v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0));
/** BSD-168: Desktop-App sucht beim Start nach Updates (Standard an). */
export const autoUpdatePref = devicePref<boolean>("based.autoUpdateCheck", true, isBool);
/**
 * Feedback 14. 11.: Wann Meeting-Aufnahmen transkribiert werden (pro Gerät). „plugged-in“: auf Akku nur aufnehmen,
 * transkribieren, sobald das Gerät am Strom hängt (oder von Hand mit „Transcribe now“).
 */
export type MeetingTranscribeWhen = "now" | "plugged-in";
export const meetingTranscribePref = devicePref<MeetingTranscribeWhen>("based.meeting.transcribe", "now", (v): v is MeetingTranscribeWhen => v === "now" || v === "plugged-in");
/** Feedback 18. 11.: Mac-App fragt, ob transkribiert werden soll, wenn eine Meeting-App das Mikrofon einschaltet (pro Gerät). */
export const meetingDetectPref = devicePref<boolean>("based.meeting.detect", true, isBool);
/** Aufnahme beenden, sobald die Call-App das Mikrofon freigibt (nur bei Start über „Meeting detected“). */
export const meetingAutoStopPref = devicePref<boolean>("based.meeting.autostop", true, isBool);
/** Meetings, deren Transkript auf später wartet (Seite + Block), damit es auch nach einem Neustart nachgeholt wird. */
export const pendingTranscripts = {
  get: (): { page: string; meeting: string }[] => {
    const v = read<unknown>("based.meeting.pending", []);
    return Array.isArray(v) ? v.filter((x): x is { page: string; meeting: string } => typeof x?.page === "string" && typeof x?.meeting === "string") : [];
  },
  set: (list: { page: string; meeting: string }[]) => write("based.meeting.pending", list.length ? list : undefined),
};

/** Meetings, an denen dieses Gerät gerade aufnimmt oder deren Datei es verarbeitet (meeting/interrupted.ts). */
export const activeMeetings = {
  get: (): { page: string; meeting: string }[] => {
    const v = read<unknown>("based.meeting.active", []);
    return Array.isArray(v) ? v.filter((x): x is { page: string; meeting: string } => typeof x?.page === "string" && typeof x?.meeting === "string") : [];
  },
  set: (list: { page: string; meeting: string }[]) => write("based.meeting.active", list.length ? list : undefined),
};

/** Apple Watch (apps/mobile): Kennungen der Notizen von der Uhr, die schon eine Seite haben (keine zweite nach Abbruch). */
export const watchInboxLedger = {
  get: (): string[] => {
    const v = read<unknown>("based.watch.imported", []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  },
  set: (ids: string[]) => write("based.watch.imported", ids.length ? ids : undefined),
};

/**
 * BSD-281: angepinnte und ausgeblendete Einträge der Seitenleiste (pro Gerät). Seit 14.12.2026 mit `subscribe`: die
 * Schalter je Bereich (Settings → Appearance → Areas) und das Kontextmenü der Leiste ändern dieselbe Wahl.
 */
const navPrefListeners = new Set<() => void>();
export const sidebarNavPrefs = {
  // Seit sieben Bereichen (24.12.2026) unter neuem Schlüssel; der alte Stand wird beim Lesen einmal übernommen
  // (familyNavPrefs: was jetzt zu einem Bereich gehört, ist nicht mehr oben angeheftet) und bleibt unverändert liegen.
  get: (): unknown => read<unknown>("based.sidebar.nav.v2", undefined) ?? familyNavPrefs(read<unknown>("based.sidebar.nav", undefined)),
  set: (v: unknown) => {
    write("based.sidebar.nav.v2", v);
    navPrefListeners.forEach((f) => f());
  },
  subscribe: (f: () => void) => {
    navPrefListeners.add(f);
    return () => void navPrefListeners.delete(f);
  },
};

/** BSD-235: eigene Gerätekennung je Gast-Zugang (nie die des Besitzers: gleiche Kennung = gleiche Stempel). */
export const guestDeviceNode = (id: string) => ({
  get: (): string | undefined => read<string | undefined>(`based.guest.${id}.device`, undefined),
  set: (node: string) => write(`based.guest.${id}.device`, node),
});

/**
 * BSD-407: Der Block-Editor (ADR 0016) ist der einzige Editor. Frühere Schalter: `based.newEditor` (bis Teil 2,
 * `true` = neuer Editor) und `based.legacyEditor` (Teil 3, Notausgang „Old editor (BlockNote)“). Beide gelten nicht
 * mehr; `migrateEditorPref` entfernt sie einmalig beim Start.
 */
export const OLD_EDITOR_KEYS = ["based.newEditor", "based.legacyEditor"] as const;
export function migrateEditorPref() {
  try {
    for (const key of OLD_EDITOR_KEYS) storage()?.removeItem(workspaceKey(key));
  } catch {
    // ohne Speicher gilt ohnehin der Standard
  }
}

/** BSD-319: Entwickler-Ansicht (Blockgrenzen, Ebenen, Fokus, letzte Ereignisse) – pro Gerät, Settings → Diagnostics. */
const devViewListeners = new Set<() => void>();
export const devViewPref = {
  get: (): boolean => read<unknown>("based.devView", false) === true,
  set: (on: boolean) => {
    write("based.devView", on ? true : undefined);
    devViewListeners.forEach((f) => f());
  },
  subscribe: (f: () => void) => {
    devViewListeners.add(f);
    return () => void devViewListeners.delete(f);
  },
};

/** Only opaque ids here. Feed URLs and account settings remain in the credential vault. */
export const hiddenCalendarIDs = devicePref<string[]>("based.calendar.hidden", [],
  (v): v is string[] => Array.isArray(v) && v.every((id) => typeof id === "string"));

/** Verbundene Kalender mit Schreibrecht, wie sie zuletzt da waren: fehlt einer, sagt „New event“ es, statt still einen anderen zu nehmen. */
export const knownCalendars = devicePref<{ id: string; name: string }[]>("based.calendar.known", [],
  (v): v is { id: string; name: string }[] => Array.isArray(v) && v.every((c) => typeof (c as { id?: unknown } | null)?.id === "string" && typeof (c as { name?: unknown }).name === "string"));

export const calendarViewPref = devicePref<string>("based.calendar.view", "", (v): v is string =>
  typeof v === "string" && ["day","week","month","year","list"].includes(v));
export const calendarRolling = devicePref<boolean>("based.calendar.rolling", true, isBool);
/** Wie BusyCal: Tage in der Wochenansicht (0 = eine Woche, sonst 2 bis 14) und Wochen in der Monatsansicht (0 = ein Monat, sonst 1 bis 12). */
const isCount = (max: number) => (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && (v === 0 || (v >= 1 && v <= max));
export const calendarDays = devicePref<number>("based.calendar.days", 0, (v): v is number => isCount(14)(v) && v !== 1);
export const calendarWeeks = devicePref<number>("based.calendar.weeks", 0, isCount(12));
/** Wie BusyCal („Show Weekends“): aus blendet Samstag und Sonntag in der Wochenansicht aus. */
export const calendarWeekends = devicePref<boolean>("based.calendar.weekends", true, isBool);
/** Wie BusyCal („Day starts at / ends at“): Arbeitszeit in vollen Stunden; davor und danach ist das Raster getönt. `null` = aus. */
export interface WorkHours { from: number; to: number }
export const calendarWorkHours = devicePref<WorkHours | null>("based.calendar.workHours", { from: 9, to: 18 }, (v): v is WorkHours | null => {
  if (v === null) return true;
  const { from, to } = (v ?? {}) as Partial<WorkHours>;
  return Number.isInteger(from) && Number.isInteger(to) && from! >= 0 && to! <= 24 && from! < to!;
});
/** Höhe einer Stunde in Tag und Woche, 1 = normal. */
export const ZOOM_MIN = 0.5, ZOOM_MAX = 3;
export const calendarZoom = devicePref<number>("based.calendar.zoom", 1, (v): v is number => typeof v === "number" && v >= ZOOM_MIN && v <= ZOOM_MAX);
/** Datenbanken, deren Seiten mit Datum im Kalender stehen (Kennungen; je Gerät, Standard: keine). */
export const calendarPageSources = devicePref<string[]>("based.calendar.pages", [], (v): v is string[] => Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === "string" && x.length <= 80));
/** Wie BusyCal: fällige Aufgaben stehen an ihrem Tag im Kalender, Überfälliges wandert auf heute. */
export const calendarDueTasks = devicePref<boolean>("based.calendar.dueTasks", true, isBool);
/** Gespeicherte Sets von Kalendern (BusyCal: Smart Filter). `hidden` sind dieselben abgeleiteten Schlüssel wie in `hiddenCalendarIDs`. */
export interface CalendarSet { name: string; hidden: string[] }
export const calendarSets = devicePref<CalendarSet[]>("based.calendar.sets", [], (v): v is CalendarSet[] => Array.isArray(v) && v.length <= 9 &&
  v.every((x) => !!x && typeof (x as CalendarSet).name === "string" && Array.isArray((x as CalendarSet).hidden) && (x as CalendarSet).hidden.every((h) => typeof h === "string")));
/** Erinnerung vor Terminen auf diesem Gerät: Minuten vor dem Beginn, -1 = aus. */
export const calendarRemind = devicePref<number>("based.calendar.remind", -1, (v): v is number => typeof v === "number" && [-1, 0, 5, 10, 15, 30, 60].includes(v));
export const calendarExtraZone = devicePref<string>("based.calendar.extraZone", "", (v): v is string => {
  if (typeof v !== "string") return false;
  try { if (v) new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; }
});

/** Auf diesem Gerät, wie die Liste der zuletzt geöffneten Seiten. Keine Inhalte oder IDs speichern. */
export const homeVisit = {
  previous(now: number) {
    const at = read<number>("based.homeVisit", 0);
    return Number.isFinite(at) && at > 0 && at <= now ? at : undefined;
  },
  record(now: number) { write("based.homeVisit", now); },
};

/** Agents in der Spalte des Bereichs: steht „More“ (Plans, Analytics, Runtimes) offen? */
export const teamMoreOpen = {
  get: (): boolean => read<unknown>("based.team.more", false) === true,
  set: (on: boolean) => write("based.team.more", on || undefined),
};

const stringList = (v: unknown): v is string[] => Array.isArray(v) && v.every(id => typeof id === "string");
export const hiddenSidebarApps = devicePref<string[]>("based.sidebar.hiddenApps", [], stringList);
export function showSidebarApp(id: string, show: boolean) {
  const others = hiddenSidebarApps.get().filter(other => other !== id);
  hiddenSidebarApps.set(show ? others : [...others, id]);
}
