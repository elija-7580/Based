// BSD-153: Nachrichten zwischen UI (Hauptthread) und Store-Worker. Der WorkspaceStore liegt im Worker (SQLite-WASM
// auf OPFS braucht einen Dedicated Worker); die UI bekommt Snapshots und Änderungen und schickt Befehle, die der
// Worker als Transaktionen ausführt. Alles hier ist strukturiert klonbar (keine Klassen, keine Funktionen).
import type { Block, DriveSnapshot, DropZone, GraphFilter, HistoryStats, HistoryVersion, HybridPageContent, HybridStructureWire, ImportPlace, Outline, PageGraph, RecordKeyString, RichText, SearchFilters, SearchSort, StarterTemplateID, WireRecord } from "@based/core";
import type { GoneItem, LiveText } from "@based/sync";
import type { ImportPayload, PackedImportPayload } from "./importer.js";
import type { PageExportFormat, HTMLExportChoice, WorkspaceExportFormat } from "./interop.js";
import type { ChatAction } from "./chat.js";
import type { AgentAction } from "./agents.js";
import type { DriveAction } from "./drive.js";
import type { BrainAction } from "./brain.js";
import type { AgentSnapshot, ChatInfo, domain } from "@based/brain";
import type { BootWait } from "./bootSteps.js";
import type { Aside } from "./unsavedEdits.js";

export interface SyncConfig {
  url: string;
  token: string;
  /** BSD-220: Echtzeit-Text – Seitentext über `/collab` (Yjs) abgleichen. Fehlt = an (seit 26.12.2026), `false` = ausgeschaltet. */
  collab?: boolean;
}

/** Echtzeit-Text ist an, solange ihn niemand ausgeschaltet hat (Elijá, 26.12.2026). */
export const liveTextOn = (c: SyncConfig | undefined): boolean => !!c?.url && c.collab !== false;

/** Zustand des Speichers und des Syncs, wie ihn die Seitenleiste zeigt. */
export type SyncState =
  | "starting"
  /** Kein Server eingestellt, Daten bleiben auf diesem Gerät. */
  | "local"
  | "syncing"
  | "synced"
  | "offline"
  | "error"
  /** Speichern gescheitert: Store schreibgeschützt (nie stiller RAM-Fallback). */
  | "readonly"
  /** Kein OPFS (z. B. privates Fenster) oder Datei in einem anderen Tab offen: nur im Speicher. */
  | "memory";

export interface StatusInfo {
  state: SyncState;
  /** Kurzer Text für Tooltip/Einstellungen (Fehlermeldung, letzte Runde …). */
  detail?: string;
  /** Daten liegen dauerhaft im OPFS. */
  persistent: boolean;
  /** Nur im Speicher: Etwas davon hat der Server noch nicht. Schließt das Fenster, ist es weg. */
  unsent?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Dateien (BSD-78): nur gesetzt, wenn etwas aussteht oder gescheitert ist. */
  assets?: AssetsInfo;
  /** BSD-287: Zustand des Syncs selbst (auch wenn `state` „memory“ zeigt). */
  sync?: SyncState;
  /** BSD-30: Der Workspace führt Properties als eigene Records (umgestellte Datei, Protokoll 3). */
  propertyRecords?: boolean;
  changePreview?: { records: number; uploads: number };
  /**
   * Der eingestellte Server ist nicht der, mit dem dieses Gerät zuletzt synchronisiert hat (`address`), oder er kennt
   * weniger als dieses Gerät (`behind`, z. B. aus einer Sicherung zurückgespielt). Der Sync steht, bis der Nutzer
   * zustimmt (`confirmServerChange` mit genau diesem `to`) oder einen anderen Server einstellt; bis dahin geht nichts
   * an diesen Server und kommt nichts von ihm.
   */
  serverChange?: { from?: string; to: string; reason: "address" | "behind" };
  /** Hier geändert, am Server vor so langer Zeit gelöscht, dass er es nicht mehr sagen kann: wartet auf `decideGone`. */
  goneOnServer?: GoneItem[];
  /** BSD-286: Uhr dieses Geräts weicht von der Server-Uhr ab (Sekunden, Server minus Gerät); nur über der Grenze. */
  clockSkew?: number;
  /** BSD-330: Nebendateien, die nur im Speicher liegen, obwohl der Workspace dauerhaft ist (je ein Satz). */
  storageWarnings?: string[];
  /** Der Browser hat die Dateien des Workspaces gelöscht, während er offen war: alles steht nur noch im Speicher. */
  storageGone?: true;
  /** Neues Gerät: Die Seitenleiste ist da, der Text vieler Seiten noch nicht. Die Zahl ändert sich, sobald eine Seite ganz da ist. */
  arriving?: number;
}

/** Stand der Datei-Übertragung für die Sync-Anzeige. */
export interface AssetsInfo {
  /** Noch hochzuladen. */
  uploads: number;
  downloads: number;
  /** Endgültig gescheitert; davon zu groß für den Server und auf diesem Gerät nicht mehr da. */
  failed: number;
  tooLarge?: number;
  missing?: number;
  /** Warum Uploads gerade warten (`offline`, `unauthorized`, `unsupported` …). */
  paused?: string;
}

/** Referenz auf eine gespeicherte Datei (wie `AssetRef`; `id` = SHA-256 der Bytes). */
export interface AssetInfo {
  id: string;
  name: string;
  size: number;
  mime?: string;
}

/** Antwort auf `assetGet`: die Bytes, oder warum sie (noch) nicht da sind. */
export type AssetGetResult =
  | { ok: true; bytes: ArrayBuffer }
  | { ok: false; code: string; message: string };

/** Fertige Vorlage der Sammlung oder eine eigene (Kennung ihres Records). */
export type TemplateSource = { gallery: import("@based/core").GalleryTemplateID } | { saved: string };

export type UndoableCommand = Extract<Command, { op: "deleteTemplate" | "editTemplate" | "rename" | "drop" | "moveToSection" | "moveInto" | "deleteTeamspace" | "crm" | "app" | "call" | "calendar" | "calendarBatch" | "newTask" | "agents" | "completeDue" | "completeDueMany" | "completeTodo" | "todoToTask" }>;

export type Command =
  | { op: "createPage"; parent?: string; section?: string; title?: string; after?: string; format?: { font?: "default" | "serif" | "mono"; smallText?: boolean; fullWidth?: boolean } }
  | { op: "createDatabase"; libraryType?: import("@based/core").LibraryType; parent?: string; title?: string; /** „tasks“: Aufgaben-Tracker mit Status, Priorität, Fälligkeit, Projekt, Zuständigen und fünf Ansichten. */ template?: "tasks"; /** Leere Zeilen zum Start (Standard 0, Tests). */ rows?: number }
  /** Bereich „Tasks“ (11.12.2026): den Aufgaben-Tracker des Workspaces anlegen, falls es ihn noch nicht gibt; Antwort `{ blockID, trashed }`. */
  | { op: "ensureTasks" }
  | { op: "previewRowMatch" | "setRowMatch"; draft: import("@based/core").MatchDraft }
  | { op: "clearRowMatch"; databaseID: string; relationID: string }
  | { op: "setLibraryType"; databaseID: string; value?: import("@based/core").LibraryType | false }
  /** BSD-256: neue Seite „Meeting …“ mit einem Meeting-Block darin (⌘N → Meeting notes). */
  | { op: "createMeetingPage" }
  /**
   * Apple Watch (apps/watch): eine Notiz von der Uhr. Ohne `text` eine Seite mit Meeting-Block für die Aufnahme
   * (Titel „Voice note — …“ mit der Zeit der Uhr), mit `text` eine Seite mit der diktierten Notiz.
   */
  | { op: "createCapture"; at: number; text?: string }
  /** BSD-264: neue Board-Seite (Whiteboard) oben unter Private bzw. unter `parent`. */
  | { op: "createBoard"; parent?: string; title?: string }
  /** BSD-275: Willkommensseiten (Basics, Databases, Keyboard, Your data) unter der Willkommensseite; gibt neue IDs zurück. */
  | { op: "addWelcomeGuides"; parent: string }
  /** BSD-436: Startvorlage (Tasks, Notes, Journal, Wiki) oben unter Private anlegen; Antwort: ID der Seite. */
  | { op: "addStarterTemplate"; template: StarterTemplateID }
  /** Bereich „Templates“ (28.12.2026): eigene Vorlagen, Vorschau, Zeilen in den Datenbanken einer Seite. Nur lesen. */
  | { op: "templates" }
  | { op: "templatePreview"; from: TemplateSource }
  | { op: "templateEntries"; pageID: string }
  /** Vorlage anlegen, oben unter Private bzw. in einem Teamspace; Antwort: ID der neuen Seite. */
  | { op: "useTemplate"; from: TemplateSource; section?: string }
  /** Eine Seite als Vorlage sichern (`entries`: samt Zeilen ihrer Datenbanken); Antwort: ID der Vorlage. */
  | { op: "saveTemplate"; pageID: string; name: string; description: string; entries: boolean }
  | { op: "editTemplate"; id: string; name: string; description: string }
  | { op: "deleteTemplate"; id: string }
  /** BSD-168: Seiten über einer Seite (oberste zuerst), auch für Datenbank-Zeilen – Breadcrumb und ⇧⌘U. */
  | { op: "pageAncestors"; id: string }
  /** Weiß dieses Gerät, dass es die Seite gab und sie gelöscht wurde? Sonst ist sie vielleicht nur noch nicht hier. */
  | { op: "pageDeleted"; id: string }
  /** Text dieses Geräts, den der Server nicht hat oder nicht annahm (Gast, dessen Zugang sich ändert); eine Zeile je Block. */
  | { op: "unsentText" }
  | { op: "linkedTask"; from: string; title: string }
  /** Quick Entry im Kalender: eine Aufgabe im Tracker des Bereichs „Tasks“, fällig am Tag `due` (YYYY-MM-DD) um `dueTime` (HH:MM). */
  | { op: "newTask"; title: string; due?: string; dueTime?: string }
  /** Mehrere Änderungen am Based-Kalender als ein Undo-Schritt. */
  | { op: "calendarBatch"; changes: import("@based/brain/calendar").EventChange[] }
  | { op: "rename"; id: string; title: string; expectedTitle?: string }
  | { op: "trash"; ids: string[] }
  /** Eine eben angelegte Seite wegräumen, wenn niemand etwas an ihr getan hat (untouchedPage.ts). Antwort: `true`, wenn sie jetzt im Papierkorb liegt. */
  | { op: "trashUntouched"; id: string }
  /** Zurückholen, was `trashUntouched` weggeräumt hat; hat inzwischen jemand etwas an der Seite getan, bleibt sie liegen. */
  | { op: "restoreUntouched"; id: string }
  /** Die Seite aus „Turn into page“ geht mit ⌘Z und ⇧⌘Z des Boards mit (core `stepBoardPage`). */
  | { op: "boardPage"; id: string; step: import("@based/core").BoardPageStep }
  | { op: "restore"; ids: string[] }
  /** `trashedOnly`: nur, was noch im Papierkorb liegt; ein anderes Gerät kann die Seite eben zurückgeholt haben. */
  | { op: "deleteForever"; ids: string[]; trashedOnly?: boolean }
  /** `ids`: nur diese (bestätigten) Seiten, soweit sie noch im Papierkorb liegen; ohne: alle. */
  | { op: "emptyTrash"; ids?: string[] }
  | { op: "drop"; ids: string[]; target: string; zone: DropZone }
  | { op: "moveToSection"; ids: string[]; section: string }
  | { op: "favorite"; ids: string[]; on: boolean }
  /** Seiten in eine andere Seite verschieben (ans Ende). */
  | { op: "moveInto"; ids: string[]; parent: string }
  /** Seiten duplizieren (Antwort: IDs der Kopien). */
  | { op: "duplicate"; ids: string[] }
  /** Teamspaces: anlegen (Antwort: ID), umbenennen, Icon (Emoji oder keins), löschen (Seiten wandern nach Private). */
  | { op: "createTeamspace"; name: string; icon?: string }
  | { op: "renameTeamspace"; id: string; name: string }
  | { op: "renameWorkspace"; name: string }
  /** BSD-205: Emoji des Workspaces (ohne = entfernen). */
  | { op: "setWorkspaceIcon"; icon?: string }
  /** BSD-90: eine unverlinkte Erwähnung zur Seiten-Erwähnung machen. */
  | { op: "linkMention"; blockID: string; start: number; length: number; pageID: string }
  | { op: "setTeamspaceIcon"; id: string; icon?: string }
  | { op: "deleteTeamspace"; id: string }
  /** Löschen und Zusammenführen in People bzw. Calls als Befehl, damit `undoable` ihre Schrittkennung mitgeben kann. */
  | { op: "crm"; q: Extract<import("./customers.js").CustomersQuery, { op: "update" | "remove" | "merge" | "unlink" | "importCompanies" | "importContacts" | "transferDeals" | "archiveMany" | "removeMany" | "addEntries" | "mergeMany" }> }
  /** Eigene Apps (28.12.2026): anlegen, umbauen, ordnen, löschen; Antwort `{ id }`. */
  | { op: "app"; change: import("@based/brain/apps").AppChange }
  | { op: "call"; q: Extract<import("./calls.js").CallsQuery, { op: "delete" }> }
  /** Termin des Based-Kalenders löschen oder verschieben (auch eine Serie oder einen Termin daraus) mit Schrittkennung. */
  | { op: "calendar"; change: import("@based/brain/calendar").EventChange }
  /** Löschen von Agenten, Squads, Plänen, Routinen, Kommentaren und Meilensteinen als Befehl, damit ⌘Z es zurückholt (24.12.2026). */
  | { op: "agents"; q: import("./agents.js").AgentRemoval }
  /** Aufgabe oder Kästchen abhaken, Kästchen zur Aufgabe machen: wie die gleichnamigen Anfragen, mit Schrittkennung. */
  | { op: "completeDue"; rowID: string }
  /** Mehrere fällige Zeilen auf einmal abhaken, auch aus verschiedenen Datenbanken: ein Undo-Schritt. Antwort `{ marked }`. */
  | { op: "completeDueMany"; rowIDs: string[] }
  | { op: "completeTodo" | "todoToTask"; blockID: string }
  /** Befehl ausführen und seine Schrittkennung mitgeben; `undoStep` nimmt genau diesen Schritt zurück (shell/pageUndo.ts). */
  | { op: "undoable"; command: UndoableCommand }
  | { op: "undoStep"; step: string }
  | { op: "undo" }
  | { op: "redo" }
  /** Testdaten: `count` Seiten mit je einem Absatz (E2E, Messungen). */
  | { op: "seed"; count: number; prefix?: string }
  /** BSD-215 (Tests): Datenbankseite mit `count` Zeilen. */
  | { op: "seedDatabase"; count: number }
  /** BSD-666 (Messung): Datenbank „Tasks“ mit `count` Zeilen und einer Relation auf die Datenbank der Seite `target`; die erste Zeile verknüpft. */
  | { op: "seedRelated"; target: string; count: number }
  /** BSD-278 (Tests): Datenbank „Due tasks“ (Status + Datum) mit offenen und erledigten Zeilen für heute. */
  | { op: "seedDueTasks"; overdue?: number }
  | { op: "seedDatedPages" }
  /** ADR 0017 Stufe B (Tests, Diagnose): wie viel des Workspaces im Speicher liegt und was alles nachgeladen hat. */
  | { op: "storeInfo" };

export interface StoreInfo {
  /** Lädt der Store noch nach Bedarf? */
  partial: boolean;
  loadedBlocks: number;
  totalBlocks: number;
  /** Auslöser, die doch alles geladen haben (leer = nie). */
  fullLoads: string[];
}

export interface QuickFindHit {
  libraryType?: import("@based/core").LibraryType;
  pageID: string;
  title: string;
  /** Pfad über der Seite („Teamspace / Elternseite“). */
  path: string;
  snippet?: string;
  kind: "page" | "database" | "row";
  /** Die Zeile ist eine Aufgabe (Zeile eines Aufgaben-Trackers): ⌘K nennt sie „Task“ statt „Row“. */
  task?: true;
  /** Der Suchtext steht nicht im Titel, sondern in diesem Block: dort geht die Seite auf. */
  blockID?: string;
  /** Kein genauer Treffer (Tippfehler, andere Wortform, ein Begriff fehlt). */
  approx?: true;
}

/** Was ⌘K auf diesem Gerät gelernt hat (shell/searchHabits.ts), auf Seiten und Zeilen beschränkt. */
export type SearchHabits = Pick<import("@based/core").SearchOptions, "boost" | "first">;

export interface SearchResult {
  query: string;
  hits: QuickFindHit[];
  contentPending?: true;
  /** Rechenzeit im Worker (ms). */
  took: number;
}

/** Records einer offenen Seite (Seite, alles darin, eigene Datenbanken, Ansichten, Workspace). */
export interface PageRecords {
  pageID: string;
  node: string;
  records: WireRecord[];
  /** BSD-30: Der Worker führt Properties als eigene Records; die Replik muss es dann auch. */
  propertyRecords?: boolean;
  /** Die Zeilen kommen ohne ihren Inhalt (`rowContents` holt ihn). */
  flat?: boolean;
  /** Der Text der Seite ist noch unterwegs (neues Gerät); danach gilt `pageChanges.waiting`. Ein älterer Store-Tab sagt nichts dazu. */
  waiting?: boolean;
}

/** Eine Seite für Erwähnungen, das @-Menü und Backlinks (Titel, Icon, Papierkorb). */
/** Ein verbundenes Ding (Etappe 4, „Connected“ an jedem Objekt). */
export interface ConnectedItem {
  /** All saved posts joining these objects, including when the displayed edge is a manual link. */
  posts?: Array<{ from: domain.ObjectRef; to: domain.ObjectRef; postID: string; ordinal?: number }>;
  /** `out`: dieses Ding nennt/löste aus; `in`: zeigt auf dieses Ding. */
  direction: "in" | "out";
  kind: "reference" | "trigger" | "result";
  /** assignee, project, relation:<Name>, mention … */
  label: string;
  /** Art im Sinn von `based://<art>/<id>` (Aufgaben-Zeilen: task, andere Zeilen: page). */
  type: string;
  id: string;
  title: string;
  /** Von Hand verbunden (Record `objectLink`): kann im Panel wieder gelöst werden. */
  linked?: boolean;
}

export type LinkObjectsResult = { ok: true; existed: boolean } | { ok: false; error: "same" | "missing" | "not-linkable" };

export interface PageInfo {
  id: string;
  title: string;
  icon?: string;
  kind: "page" | "database" | "row";
  /** Pfad über der Seite („Teamspace / Elternseite“); nur bei der Suche. */
  path?: string;
  /** Die Seite oder eine Seite über ihr liegt im Papierkorb. */
  trashed: boolean;
}

/** Antwort auf `includeSynced`: die Records des Originals (leer, wenn es das Original nicht gibt). */
export interface SyncedRecords {
  found: boolean;
  records: WireRecord[];
}

/**
 * BSD-666: Antwort auf `relationCandidates`: passende Zeilen der Ziel-Datenbank (`ids`, in Reihenfolge) und die
 * Records, die der Replik dafür noch fehlten.
 */
export interface RelationCandidates {
  found: boolean;
  ids: string[];
  records: WireRecord[];
}

/** BSD-90: eine unverlinkte Erwähnung mit dem Titel der Seite, in der sie steht. */
export interface UnlinkedMentionInfo {
  blockID: string;
  pageID: string;
  pageTitle: string;
  snippet: string;
  start: number;
  length: number;
}

/** BSD-281: ein Meeting für den Library-Reiter „Meetings“. */
export interface MeetingListItem {
  meetingID: string;
  pageID: string;
  title: string;
  pageTitle: string;
  status: string;
  /** ms seit 1970 (Beginn der Aufnahme, sonst Anlegen). */
  atMs: number;
  /** Sekunden, falls aufgenommen. */
  duration?: number;
}

/** BSD-212: eine Datenbank für die Auswahl „Linked view of database“. */
export interface DatabaseInfo {
  id: string;
  title: string;
  /** Liegt inline auf einer Seite (sonst eigene Datenbankseite). */
  inline: boolean;
  /** Pfad über dem Datenbank-Block. */
  path?: string;
}

/** Meldet sich ein Fenster nach `apartTake` so lange nicht (geschlossen, eingefroren), darf ein anderes. */
/** Vorläufige Kennung einer Datei im Import → Hash der abgelegten. Kommt mit jedem Schritt mit: Der Store-Tab kann unterwegs wechseln. */
export type ImportedAssets = ReadonlyMap<string, string>;

export const APART_TAKE_MS = 5000;
/** Eine Textänderung im Worker, die ein Fenster mit Echtzeit-Text nachholt (apart.ts). */
export interface ApartEdit { key: number; id: string; before: RichText | undefined; after: RichText | undefined }

export type Request =
  | { type: "init"; device?: string; sync?: SyncConfig; opfs?: string; propertyRecords?: boolean; lazy?: boolean; /** BSD-579: wer hier schreibt, wenn es nicht der Besitzer ist (Gast: `g-…`); ohne Angabe „me“. */ userID?: string; /** Ein Sync-Server ist gespeichert, ließ sich aber nicht lesen (InitParams). */ syncUnread?: boolean }
  | { type: "command"; command: Command }
  | { type: "search"; query: string; early?: true; limit?: number; filters?: SearchFilters; sort?: SearchSort; habits?: SearchHabits; /** Fenster, das sucht (setzt leader.ts): Eine neue Suche löst nur seine eigene ab. */ tab?: string }
  | { type: "warmSearch" }
  /** `flat`: Zeilen einer Datenbankseite ohne ihren Inhalt (Antwort: `PageRecords.flat`). Ein älterer Store-Tab überliest es und schickt alles. */
  | { type: "openPage"; pageID: string; flat?: boolean }
  /** Alles in diesen Zeilen, für eine Replik, die sie ohne Inhalt führt (Antwort: WireRecord[]). */
  | { type: "rowContents"; pageID: string; ids: string[] }
  | { type: "closePage"; pageID: string }
  /** Änderungen aus einer Seiten-Replik (Editor) übernehmen. */
  | { type: "applyLocal"; pageID: string; expected?: WireRecord[]; upserts: WireRecord[]; deletions: RecordKeyString[]; /** Zu Zurückgeholtem der Stand vor dem Löschen. Gibt es den Record hier noch oder wieder, zählt er zu `expected`. */ restored?: WireRecord[]; /** Eine einzelne Eingabe auf einem Stand, der vom Worker kam: Lehnt er sie ab, darf er sie für dieses Fenster beiseitelegen (aside.ts). Ältere kennen es nicht und lehnen nur ab. */ aside?: number; /** Das Fenster dieser einzelnen Eingabe. Baut sie auf einer abgelehnten auf, zählt beides zusammen (`followAside`); mit `seen` gehört ihm die Seite. */ follows?: number; /** Nimmt diese unberührte neue Zeile zurück: nur, wenn nirgends etwas auf sie zeigt */ discards?: string; derived?: boolean; /** Blöcke, deren Text dieses Fenster selbst über Echtzeit-Text schickt */ live?: string[]; /** Blöcke, deren Text es gleich selbst schickt (ihr Echtzeit-Text kommt noch vom Server) */ soon?: string[]; /** Von `soon` seither so weit: Das Getippte steht im Y.Doc */ bound?: string[]; /** Welches Fenster (zu `soon`, `bound`) */ window?: number; /** Dabei übernommene Änderungen aus `apartTake` */ apart?: number[]; /** BSD-416: nur übernehmen, was neuer ist (Nachholen aus dem Journal) */ lww?: boolean; /** Mit `seen`: wann `deletions` gelöscht wurden (Date.now()). So viel zählen sie beim Abgleich, nicht wie eben erst gelöscht. */ at?: number; /** Mit `lww`: Stempel der eigenen Fassungen; gilt nur, wo inzwischen nichts anderes geschah (unsaved.ts) */ seen?: string[]; /** Zu `seen`: dieselben Fassungen mit Record und Inhalt (`versionKey`) */ versions?: string[] }
  /** Das Fenster zeigt von der beiseitegelegten Eingabe nichts mehr und nennt ihre Seite niemandem (nur nach `Aside.page`). `version`: ihre letzte Fassung (`versionKey`). */
  | { type: "dropAside"; window: number; key: RecordKeyString; version: string }
  | { type: "setSync"; sync?: SyncConfig; decline?: string }
  | { type: "syncNow" }
  /** Zustimmung zu `StatusInfo.serverChange`: `to` muss die dort genannte Adresse sein. Antwort: ob sie galt. */
  | { type: "confirmServerChange"; to: string }
  /** Entscheidung zu `StatusInfo.goneOnServer`: `keep` bringt es für alle Geräte zurück, sonst wird es auch hier gelöscht. */
  | { type: "decideGone"; keys: RecordKeyString[]; keep: boolean }
  /** Im Import-Worker vorbereiteten Import schreiben (Antwort: ImportSummary). */
  /** BSD-665: meist verpackt (Records als Bytes, `unpackImportPayload` im Store-Worker). */
  | { type: "commitImport"; payload: ImportPayload | PackedImportPayload; parent?: string; run?: string; assets?: ImportedAssets }
  /** BSD-254: eine Datei eines laufenden Imports sofort ablegen (Antwort: ihr Hash). `run`: Mehrere Fenster können zugleich importieren. */
  | { type: "importAsset"; name: string; mime?: string; bytes: Uint8Array; run: string }
  /** BSD-283: abgebrochener Import – schon abgelegte Dateien wieder entfernen (nur neue, nur unbenutzte). */
  | { type: "discardImport"; run: string }
  /** BSD-317: Hybrid-Notion-Import – Struktur schreiben, Warteschlange lesen, Seiteninhalt einsetzen (packages/core, notion-hybrid). */
  | { type: "hybridStructure"; wire: HybridStructureWire; parent?: string; assets?: ImportedAssets }
  | { type: "hybridPending" }
  /** #898: Wohin die Zeilen eines Importberichts zeigen, je Zeile eine Liste. */
  | { type: "importPlaces"; places: ImportPlace[][] }
  | { type: "hybridContent"; batch: HybridPageContent[]; assets?: ImportedAssets }
  /** Vorlage als Datei zum Weitergeben, und Vorlagen aus so einer Datei; Antwort: `ExportFile` bzw. die neuen Kennungen. */
  | { type: "exportTemplate"; template: string }
  | { type: "importTemplates"; bytes: ArrayBuffer }
  /** Exporte (Antwort: ExportFile). */
  | { type: "exportPage"; pageID: string; format: PageExportFormat; html?: HTMLExportChoice }
  | { type: "exportWorkspace"; format: WorkspaceExportFormat; html?: HTMLExportChoice }
  /** Druckansicht einer Seite (Antwort: PrintDocument). */
  | { type: "printPage"; pageID: string; css?: string }
  /** Library: alle Einträge (Antwort: LibraryItem[]); gefiltert und sortiert wird im Hauptthread. */
  | { type: "library"; includeCRM?: boolean }
  /** Seitengraph, im Worker gebaut und zugeschnitten (Antwort: GraphResult). */
  | { type: "graph"; filter?: GraphFilter }
  /** Versionsverlauf einer Seite (BSD-73). */
  | { type: "history"; action: HistoryAction }
  /** Datei speichern und zum Hochladen vormerken (Antwort: AssetInfo). */
  | { type: "assetPut"; name: string; mime?: string; bytes: ArrayBuffer }
  /** Bytes einer Datei: lokal oder vom Sync-Server (Antwort: AssetGetResult). */
  | { type: "assetGet"; asset: string }
  /** Angaben zu Seiten (Antwort: Record<id, PageInfo | null>; `null` = gibt es nicht). */
  | { type: "pageInfo"; ids: string[] }
  /** Seitensuche fürs @-Menü, nur Titel (Antwort: PageInfo[]). Bricht keine Quick-Find-Suche ab. */
  | { type: "findPages"; query: string; limit?: number }
  /** Seiten, die `pageID` erwähnen oder verlinken (Antwort: PageInfo[]). */
  | { type: "backlinks"; pageID: string }
  /** Objekt-Vertrag, Etappe 4: alles, was mit einem Ding verbunden ist (Antwort: ConnectedItem[]). */
  | { type: "connected"; objectID: string }
  /** F20/R6: zwei Dinge von Hand verbinden bzw. lösen (Antwort: LinkObjectsResult bzw. boolean). */
  | { type: "linkObjects"; fromID: string; toID: string }
  | { type: "unlinkObjects"; fromID: string; toID: string; withUndo?: boolean }
  | { type: "undoUnlink"; token: string }
  /** Ein Synced-Block-Original (von einer anderen Seite) in die Replik von `pageID` aufnehmen (Antwort: SyncedRecords). */
  | { type: "includeSynced"; pageID: string; source: string }
  /** BSD-212: Datenbank (Record + Zeilen) für eine verknüpfte Ansicht in die Replik von `pageID` (Antwort: SyncedRecords). */
  | { type: "includeDatabase"; pageID: string; databaseID: string }
  /** BSD-212: Datenbanken nach Titel (Antwort: DatabaseInfo[]). */
  | { type: "listDatabases"; query: string; limit?: number }
  /** BSD-666: Zeilen der Ziel-Datenbank für den Relations-Picker, nach Titel; holt sie in die Replik von `pageID` (Antwort: RelationCandidates). */
  | { type: "relationCandidates"; pageID: string; databaseID: string; query: string; limit?: number; exclude?: string[] }
  /** BSD-281: alle Meeting-Blöcke (Antwort: MeetingListItem[], neueste zuerst). */
  | { type: "meetings" }
  /** Bereich Calls (worker/calls.ts) und Bereich Customers (worker/customers.ts): je eine Anfrage mit eigener Aktion. */
  | { type: "calls"; q: import("./calls.js").CallsQuery }
  /** Eigene Apps: Liste, Datenbanken zur Wahl, Kontakt einer Zeile (@based/brain/apps). */
  | { type: "apps"; q: import("@based/brain/apps").AppsQuery }
  | { type: "customers"; q: import("./customers.js").CustomersQuery }
  /** BSD-90: Stellen, an denen der Titel der Seite als reiner Text vorkommt (Antwort: UnlinkedMentionInfo[]). */
  | { type: "unlinkedMentions"; pageID: string }
  /** BSD-278: fällige, offene Datenbank-Zeilen im Fenster (Antwort: DueItem[] aus @based/brain/home). */
  | { type: "dueItems"; fromMs: number; toMs: number; limit?: number; cuts?: readonly number[]; exclude?: string[] }
  | { type: "datedSources" }
  | { type: "datedPages"; fromMs: number; toMs: number; databaseIDs: string[] }
  | { type: "openTasks"; exclude?: string[] }
  /** Startseite, „e“: eine fällige Zeile abhaken (Status in die Erledigt-Gruppe bzw. Checkbox an). Antwort: boolean. */
  | { type: "completeDue"; rowID: string }
  /** BSD-686: offene Kästchen aus allen Seiten (Antwort: `{ items: DueItem[]; total }`), eines abhaken (boolean), eines zur Aufgabe machen (Antwort: Kennung der Zeile). */
  | { type: "openTodos"; limit?: number }
  | { type: "completeTodo"; blockID: string }
  | { type: "todoToTask"; blockID: string }
  /** Chats, Transkripte und Agent-Werkzeuge (BSD-159, worker/chat.ts). */
  | { type: "chat"; action: ChatAction }
  /** Aufträge, Runs, Projekte, Zeitpläne des Hauptagenten (BSD-195/196/160, worker/agents.ts). */
  | { type: "agents"; action: AgentAction }
  /** Drive: Dateien und Ordner (worker/drive.ts). */
  | { type: "drive"; action: DriveAction }
  /** Agent Brain: Skills, Memories, Skill-Router, Zitate, lokaler Index (BSD-163/198, worker/brain.ts). */
  | { type: "brain"; action: BrainAction }
  /** BSD-220: gespeicherter Y-Zustand einer Dokument-Wurzel (Antwort: Uint8Array | null). */
  | { type: "ydocLoad"; rootID: string }
  /** BSD-252: hat die Seite lokale Änderungen, die noch nicht beim Server sind? */
  | { type: "pendingLocal"; rootID: string }
  /** Echtzeit-Text dieses Tabs ist getrennt und wartet auf `liveText` (`true`) bzw. hat sich geklärt. */
  | { type: "liveTextWaiting"; tab: string; waiting: boolean }
  /** Textänderungen aus dem Worker (Agenten) ins Y.Doc übernehmen; nur das erste Fenster bekommt sie. Antwort: ApartEdit[]. */
  | { type: "apartTake"; keys: number[]; bound?: string[]; window?: number }
  /** Stand schon im Y.Doc. */
  | { type: "apartDone"; keys: number[] }
  /** Über Yjs hinausgegangene Texte; `confirmed`: Der Server hat sie. */
  | { type: "liveTextSent"; texts: readonly LiveText[]; confirmed: boolean; /** Wann es ankam (setzt der Worker) */ at?: number }
  /** BSD-220: Y-Zustand einer Dokument-Wurzel speichern (Antwort: true). */
  | { type: "ydocSave"; rootID: string; state: Uint8Array }
  /** Without allow, this only reads the session setting and local installation status. */
  | { type: "memoryEmbeddings"; allow?: boolean }
  /** BSD-231 Teil 2c: lokale Modelle (Status, laden, abbrechen, entfernen). `consent`: eingeschaltete Zwecke. */
  | { type: "localModels"; action: LocalModelAction; consent: LocalModelPurpose[] };

/** Only permits local inference for memory recall in this worker session. */
export interface MemoryEmbeddingStatus {
  allowed: boolean;
  model: "installed" | "downloading" | "missing" | "unavailable";
}

export type LocalModelPurpose = "transcription" | "embeddings" | "redact";
export type LocalModelAction = { op: "status" } | { op: "download"; id: string } | { op: "cancel"; id: string } | { op: "remove"; id: string };

/** BSD-231: ein Modell des Katalogs für die Einstellungen. */
export interface LocalModelInfo {
  id: string;
  purpose: LocalModelPurpose;
  name: string;
  license: string;
  /** Bytes aller Dateien. */
  size: number;
  installed: boolean;
  downloading: boolean;
}

export interface GraphResult {
  graph: PageGraph;
  /** Größe des ganzen Graphs vor dem Zuschnitt. */
  totalNodes: number;
  totalEdges: number;
  /** Rechenzeit im Worker (ms). */
  took: number;
}

export type HistoryAction =
  | { op: "list"; pageID: string }
  | { op: "content"; pageID: string; versionID: number }
  | { op: "restore"; pageID: string; versionID: number };

export interface HistoryList {
  /** Neueste zuerst; `at` in Unix-Sekunden. */
  versions: HistoryVersion[];
  stats?: HistoryStats;
  /** Speichern einer Version ist gescheitert (sichtbar statt verschluckt). */
  error?: string;
}

export interface HistoryContent {
  blocks: Block[];
  /** Fehlende Objekte: die Version ist unvollständig. */
  missing: string[];
}

export interface HistoryRestoreResult {
  restored: number;
  removed: number;
  /** Blöcke, die inzwischen auf einer anderen Seite stehen und hier als Kopie zurückkamen. */
  copied: number;
  trashed: number;
  /** Kennung des Schritts für „Undo“ (Befehl `undoStep`). */
  step?: string;
}

export type RequestMessage = Request & { id: number };

export interface InitResult {
  node: string;
  persistent: boolean;
  created: boolean;
  /** Die Datei gab es vor diesem Start nicht (nicht dasselbe wie leer: ein geleerter Workspace hat seine Datei noch). */
  newFile?: boolean;
  homePageID?: string;
}

export type Event =
  | { type: "reply"; id: number; ok: true; result: unknown }
  | { type: "reply"; id: number; ok: false; error: string; cancelled?: boolean; /** Abgelehnt, aber beiseitegelegt. Nur auf `applyLocal` mit `aside`, dann ohne `notice`. */ aside?: Aside }
  /** Seitenleisten-Struktur (vollständig, nur wenn sie sich ändert). */
  | { type: "outline"; outline: Outline }
  /** Titel: vollständig (`full`) oder nur geänderte (`""` = gelöscht). */
  | { type: "titles"; titles: Record<string, string>; full: boolean }
  | { type: "status"; status: StatusInfo }
  /** Die Gerätekennung hat sich geändert (Hauptthread speichert sie in localStorage). */
  | { type: "device"; node: string }
  /**
   * Gleich gehen Records zum Server: getrennten Echtzeit-Text jetzt abgleichen oder verwerfen (`discard`: alles
   * verwerfen). `at` (Date.now()): Kommt die Nachricht zu spät an (Tab eingefroren), wird verworfen.
   */
  | { type: "liveText"; discard: boolean; at: number }
  /** Der Worker hat Text an Echtzeit-Text vorbei geändert: Welches verbundene Fenster übernimmt ihn? */
  | { type: "apartEdits"; edits: { key: number; id: string }[] }
  /** Die Chat-Liste hat sich geändert (lokal, anderer Tab oder Sync). */
  | { type: "chats"; chats: ChatInfo[] }
  /** Agenten-Records haben sich geändert (lokal, anderer Tab oder Sync). */
  | { type: "agents"; snapshot: AgentSnapshot }
  | { type: "drive"; snapshot: DriveSnapshot }
  /** BSD-163: kurzer Hinweis für die Oberfläche (z. B. verweigertes Löschen des Agent Brain). */
  /** `lasting`: bleibt stehen, bis jemand ihn schließt oder ein anderer kommt. `page`: lässt sich von hier öffnen. */
  | { type: "notice"; message: string; lasting?: boolean; page?: string }
  /** Eine Datenbank-Zeile oder Aufnahme hat sich geändert (auch nur ein Wert): Listen darüber laden neu. */
  | { type: "objects" }
  /** Änderungen an einer offenen Seite (für die Replik im Hauptthread). */
  /** `corrected`: gilt im Fenster auch gegen einen neueren Stempel, weil der Worker dessen Fassung nicht angenommen hat. */
  | { type: "pageChanges"; pageID: string; upserts: WireRecord[]; deletions: RecordKeyString[]; corrected?: RecordKeyString[]; /** wie `PageRecords.waiting`; fehlt es, bleibt es, wie es war */ waiting?: boolean }
  /** BSD-231: Fortschritt beim Laden eines lokalen Modells; `done` am Ende, `error` beim Scheitern/Abbruch. */
  | { type: "localModelProgress"; id: string; loaded: number; total: number; done?: boolean; error?: string }
  /**
   * Feedback 20. 11.: Der Worker war mit einer Anfrage lange beschäftigt (`ms` ≥ BUSY_REPORT_MS, `at` = Ende in
   * Date.now()). Damit nennt die Hänger-Liste bei einer wartenden Anfrage, worauf sie gewartet hat.
   */
  | { type: "busy"; op: string; ms: number; at: number }
  /**
   * Nur beim Start und nur für den Store-Tab (leader.ts): der Worker lebt; `wait`: ein Schritt wartet auf den Browser;
   * `restart`: der Schritt antwortet nicht, der Worker bittet darum, beendet und neu gestartet zu werden.
   */
  | { type: "boot"; wait?: BootWait; restart?: true };

/** So lange wartet der Push auf getrennten Echtzeit-Text; ein Tab verwirft ihn etwas früher. */
export const LIVE_TEXT_WAIT_MS = 4000;

/** Ab dieser Dauer meldet der Worker eine Anfrage als „busy“ (Hänger-Diagnose). */
export const BUSY_REPORT_MS = 400;

/** Was Worker und Hauptthread zum Reden brauchen (Worker, MessagePort oder ein Test-Kanal). */
export interface Endpoint<In, Out> {
  postMessage(msg: Out): void;
  addEventListener(type: "message", fn: (e: { data: In }) => void): void;
  removeEventListener(type: "message", fn: (e: { data: In }) => void): void;
}
