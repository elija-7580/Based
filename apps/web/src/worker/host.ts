// BSD-153: der Store-Host im Worker. Hält WorkspaceStore + SqlitePersistence (+ optional SyncClient), führt Befehle
// als Transaktionen aus und schickt der UI nur, was sie braucht: Seitenleisten-Struktur (nur bei Strukturänderungen),
// Titel (nur geänderte), Status und die Records offener Seiten. Ohne Worker-Globals, damit er in Node testbar ist
// (die Worker-Datei `store.worker.ts` verbindet ihn nur mit `self`).
import { EMPTY } from "@based/brain";
import type { Outline } from "@based/core";
import { APP_TYPE, listApps } from "@based/brain/apps/model";
import {
  buildOutline,
  createPage,
  createTeamspace,
  showsRowContents,
  deleteForever,
  deleteTeamspace,
  duplicatePages,
  setLibraryType,
  buildRowMatcher, rowMatch, setRowMatch, clearRowMatch,
  renameTeamspace,
  setTeamspaceIcon,
  dropPages,
  insertPage,
  isBoardPage,
  isDescendant,
  hasPageTitle,
  isPageLike,
  isTrashed,
  iconText,
  keysBetween,
  heldLinks,
  heldMeetings,
  LinkIndex,
  meetingBlocks,
  prepareScans,
  runAtOnce,
  Steps,
  syncedDependencies,
  syncedOriginal,
  movePages,
  pageAncestors,
  parseKey,
  PRIVATE_SECTION,
  recordKey,
  renamePage,
  renameWorkspace,
  setWorkspaceIcon,
  restorePages,
  stepBoardPage,
  type SearchIndex,
  setFavorite,
  subtree,
  structureSignature,
  titleOf,
  trashPages,
  trashedPages,
  createDatabase,
  dbops,
  setRelation,
  plainText,
  MemoryHistoryStorage,
  VersionHistory,
  type Block,
  type Work,
  type GraphFilter,
  type HistoryStorage,
  type PageGraph,
  type RecordKeyString,
  type StoreChange,
  type WireRecord,
  mergeBlockEdit,
  singleRelations,
  mergeConcurrentBlock,
  mergeSeparateBlock,
  WorkspaceStore,
  assetIDsInStore,
  type HybridContentResult,
  type HybridPageContent,
  type HybridStructureResult,
  type HybridStructureWire,
  remapAssetRefs,
  remapStoreAssets,
  type SearchFilters,
  type SearchOptions,
  type SearchSort,
  compareStamps,
  databaseOfRow,
  migrateAssetURLBlocks,
  pv,
  setValue,
  setValues,
  type Stamp,
  emptyInside, pointedAt, withoutRow,
} from "@based/core";
import { AssetError, AssetSync, limitedFetch, MemoryAssetBlobStore, MemoryYDocStorage, pendingServerChange, PULLED_KEY, PUSH_ALL_KEY, PUSHED_KEY, SERVER_CONSENT_KEY, SERVER_RUNS_KEY, SERVER_CHANGE_PAUSED, SYNC_RECEIVING, SYNC_WAITING, recoverWrites, SyncClient, type WriteRecovery, type AssetBlobStore, type DeviceNodeStore, type SqlitePersistence, type YDocStorage } from "@based/sync";
import type { AssetStore, StoredAsset } from "./assets.js";
import type { ImportSummary } from "./interop.js";
import type { ImportPayload, PackedImportPayload } from "./importer.js";
import { PageHistory } from "./history.js";
import { isClearedPage, isUntouchedPage } from "./untouchedPage.js";
import { PullLane } from "./pullLane.js";
import { createWelcomePage } from "./welcomeStart.js";
// Nur Typen: Der Code dieser Bereiche kommt mit `loadFeatures` (features.ts) bzw. `transfer` nach.
import type { ChatHost } from "./chat.js";
import type { AgentHost } from "./agents.js";
import type { DriveHost } from "./drive.js";
import type { BrainHost } from "./brain.js";
import type { domain, localModels } from "@based/brain";
import { nextMessage } from "./nextMessage.js";
import type { SearchIndexes } from "./searchIndexes.js";
import { UnlinkedQueue } from "./unlinkedQueue.js";
import { type ImportedAssets, BUSY_REPORT_MS, LIVE_TEXT_WAIT_MS, liveTextOn, type MeetingListItem, type StoreInfo } from "./protocol.js";
import { StoredEdits } from "./storedEdits.js";
import { keepCopy, stillValid, TakenEdits } from "./unsaved.js";
import { EditSetAside, REFUSED, versionKey, type UnsavedEdit } from "./unsavedEdits.js";
import { setAllAside, setAside } from "./aside.js";
import { KeptDrafts } from "./keptDrafts.js";
import { ApartText, onlyTextChanged, type SavedEdit, sameText, withEdit } from "./apart.js";
import { diskFull, plainError } from "./diskFull.js";
import type { AssetGetResult, AssetInfo, Command, LocalModelAction, LocalModelInfo, LocalModelPurpose, DatabaseInfo, Event, GraphResult, HistoryAction, InitResult, PageInfo, ConnectedItem, RelationCandidates, RequestMessage, SearchHabits, SearchResult, StatusInfo, SyncConfig, SyncState, SyncedRecords, TemplateSource } from "./protocol.js";

export interface OpenedWorkspace {
  store: WorkspaceStore;
  persistence: SqlitePersistence;
  /** Daten liegen dauerhaft (OPFS); sonst nur im Speicher. */
  persistent: boolean;
  /** Warum nicht dauerhaft (für den Status). */
  note?: string;
  /** Die Datei gab es vorher nicht (InitResult.newFile). */
  newFile?: boolean;
  /** Ablage des Versionsverlaufs (history.sqlite); ohne: im Speicher. */
  history?: HistoryStorage;
  /** Ablage der Dateien (BSD-78; OPFS); ohne: im Speicher. */
  assets?: AssetBlobStore;
  /** BSD-220: Y-Zustände der Editor-Dokumente (ydocs.sqlite); ohne: im Speicher. */
  ydocs?: YDocStorage;
  /**
   * BSD-330: Nebendateien (Versionsverlauf, Y-Zustände, Dateien), die nicht dauerhaft geöffnet werden konnten, obwohl
   * der Workspace selbst dauerhaft liegt – je ein Satz für Status und Hinweis. Nie still im Speicher.
   */
  storageWarnings?: string[];
}

export interface HostOptions {
  open: (opts: { device: DeviceNodeStore; syncURL?: string; opfs?: string; propertyRecords?: boolean; lazy?: boolean }) => Promise<OpenedWorkspace>;
  post: (e: Event) => void;
  fetch?: typeof fetch;
  online?: () => boolean;
  /** Liegen die Dateien des Workspaces noch im Browser? „Websitedaten löschen“ nimmt sie auch unter einem offenen Fenster weg. */
  filesThere?: () => Promise<boolean>;
  /** Sync-Takt (Tests: kurz). */
  syncTiming?: { intervalMs?: number; waitTimeoutSeconds?: number; pushDelayMs?: number; firstMissing?: number };
  /** Datei-Übertragung (Tests: kleine Stücke, kurze Wartezeiten). */
  assetTiming?: { chunkSize?: number; backoff?: { minMs: number; maxMs: number } };
  /** Dateien aus Importen (IndexedDB, Schlüssel = Asset-ID der Records). Anzeige und Exporte lesen hier zuerst, dann im
   *  Blob-Speicher des Syncs (BSD-78). Ohne: nur der Blob-Speicher. */
  importedAssets?: AssetStore;
  /** Wie lange nach dem Start der Suchindex im Hintergrund entsteht (ms); `false`: erst bei der ersten Suche. */
  prepareDelayMs?: number | false;
  indexIdleMs?: number;
  /** BSD-230: Verzögerung der Migration alter Import-Dateien nach dem Start (Tests: 0). */
  migrateDelayMs?: number;
  /** Aufschub für Quick Find, damit neuere Eingaben ältere abbrechen (Tests: synchron über 0). */
  defer?: (fn: () => void) => void;
  /** BSD-231: Ablage der lokalen Modelle (OPFS im Worker); ohne: im Speicher. */
  openModels?: () => Promise<localModels.LocalModelStore>;
  /** BSD-231: Modell-Katalog (Tests: eigener); Standard LOCAL_MODEL_CATALOG. */
  modelCatalog?: readonly localModels.LocalModelSpec[];
}

type Features = typeof import("./features.js");
/** Importe und Exporte: eigener Chunk, geladen beim ersten Gebrauch. */
const transfer = () => import("./transfer.js");
/**
 * Anfragen, die der Host ohne features.ts beantwortet: öffnen, Seiten zeigen, lesen. Keine davon ändert Records. Alles
 * andere wartet, bis die Bereiche geladen sind – und alles dahinter mit, die Reihenfolge bleibt die der Schlange.
 */
const EARLY: ReadonlySet<RequestMessage["type"]> = new Set<RequestMessage["type"]>([
  "init", "openPage", "rowContents", "closePage", "pageInfo", "includeSynced", "includeDatabase", "listDatabases", "relationCandidates",
  "ydocLoad", "ydocSave", "pendingLocal", "liveTextWaiting", "assetGet", "warmSearch",
]);

/** Nur auf diesem Gerät: Text von Agenten, den ein Fenster überschrieben und noch nicht übernommen hat (apart.ts). */
const APART_KEY = "apart.lost";
const ASSET_URL_MIGRATED = "migration.assetURLBlocks";

/** Dauer eines Stücks, Ruhe nach einer Anfrage, Leerlauf bis der Volltext verfällt. */
const SLICE_MS = 10, QUIET_MS = 60, INDEX_IDLE_MS = 10 * 60_000;
const CLOSED = "Based closed this workspace.";
const PART_MISSING = "Part of Based couldn't load. Check your connection, then reload this window.";

type IndexLane = "title" | "content";
type IndexWaiter = { ready: () => void; fail: (error: unknown) => void };

/** Was die Replik einer offenen Seite außer ihrem Teilbaum führt (siehe `syncedDeps`). */
interface PageDeps {
  roots: Set<string>;
  ancestors: Set<string>;
  databases: Set<string>;
  related: Set<string>;
  relatedRows: Set<string>;
  relationSources?: RelationSources;
}

/** Zeilen, deren Relationswerte Zielzeilen in die Replik bringen: alle Zeilen von `full`, dazu `chain`. */
interface RelationSources {
  /** Matching is derived: changes to either key can add dependencies. */
  matchDatabases: Set<string>;
  full: ReadonlySet<string>;
  chain: ReadonlySet<string>;
}

interface RelatedSet {
  databases: Set<string>;
  rows: Set<string>;
  sources: RelationSources;
}

/** So lange nach einer Änderung vom Sync kann ein Fenster noch auf dem Stand davor weiterschreiben. */
const SYNC_JUST_NOW_MS = 10_000;
/** So lange gilt ein abgelehnter Text als eben erst getippt. */
const REFUSED_KEPT_MS = 60_000;
/** So lange wartet eine Seite beim Öffnen auf die Auskunft, ob der Server wieder da ist. */
const PENDING_CHECK_MS = 2_000;
/** So lange gehen Dateien den Records voraus, die sie nennen; danach überholen die Records. */
const FILES_FIRST_MS = 2_000;
/** Abstand der Prüfungen, ob die Dateien des Workspaces noch da sind. */
const FILES_CHECK_MS = 3_000;

/** Kommt diese Zeile einer offenen Datenbank ohne ihren Inhalt? Vorlagen nicht: Eine neue Zeile kopiert sie. */
const comesEmpty = (row: Block | undefined) => row?.type === "page" && !row.props?.isTemplate && !row.props?.databaseID;

/** So viele gelöschte Records merkt sich der Worker, falls ein Fenster sie zurückholt. */
const DELETED_KEPT = 2000;
/** So viele abgelehnte Fassungen merkt sich der Worker: Gebraucht werden sie nur für das, was schon unterwegs ist. */
const REFUSED_KEPT = 500;

export class StoreHost {
  ws: OpenedWorkspace | undefined;
  private device: string | undefined;
  private sync: SyncClient | undefined;
  /** Dateien (BSD-78): lokaler Blob-Speicher + Upload-Warteschlange. */
  assets: AssetSync | undefined;
  private syncState: SyncState = "starting";
  private syncDetail: string | undefined;
  private signatures = new Map<string, string>();
  private titles = new Map<string, string>();
  private structureDirty = false;
  /** Favoriten außerhalb des Seitenbaums (Datenbankzeilen), wie die Oberfläche sie zuletzt bekam. */
  private starred: Outline["starred"];
  /** Gliederung und Agenten-Stand: Was ein Pull ändert, darf kurz warten (`PULL_VIEW_MS`), der Rest geht sofort raus. */
  private outlineLane = new PullLane(() => this.flush());
  private agentsLane = new PullLane(() => this.flush());
  /** Zeile, Aufnahme, Verbindung von Hand oder private Notiz geändert, ohne dass sich Titel oder Baum ändern müssen (`objects`-Ereignis). */
  private objectsDirty = false;
  private titleDelta = new Map<string, string>();
  private readonly stepScope = Math.random().toString(36).slice(2);
  private flushQueued = false;
  private openPages = new Map<string, Set<RecordKeyString>>();
  /** Offene Datenbankseiten, deren Zeilen ohne Inhalt verschickt sind, je mit den Zeilen, deren Inhalt nachgeholt ist (`rowContents`). */
  private flatPages = new Map<string, Set<string>>();
  private pageDelta = new Map<string, { upserts: Map<RecordKeyString, WireRecord>; deletions: Set<RecordKeyString>; corrected?: Set<RecordKeyString> }>();
  /** Entsteht beim ersten Gebrauch (`searchParts`). Was sich davor ändert, liest es aus dem Store. */
  private indexes: SearchIndexes | undefined;
  /** Fenster → seine wartende Suche. */
  private pendingSearch = new Map<string, number>();
  private relations: domain.RelationIndex | undefined;
  /** Je offener Seite: Synced-Originale von anderen Seiten (samt Inhalt) und deren Vorfahren, die die Replik mitführt. */
  /**
   * Je offener Seite, was ihre Replik außer dem eigenen Teilbaum führt. `related`: Ziel-Datenbanken von Relationen
   * (Record, Properties, Besitzer-Kette) – ohne sie blieben Relationen und Rollups zu einer anderen Datenbank leer.
   * BSD-666: von deren Zeilen nur `relatedRows` (ohne Inhalt): die, auf die die gezeigten Zeilen verweisen, und die,
   * die der Relations-Picker angeboten hat. `relationSources`: Zeilen, deren Relationswerte zählen (sonst wüchse die
   * Replik über Relationen der Zielzeilen weiter).
   */
  private syncedDeps = new Map<string, PageDeps>();
  private syncedDirty = new Set<string>();
  private lastStatus = "";
  /** Versionsverlauf (BSD-73). */
  history: PageHistory | undefined;
  private historyTimer: ReturnType<typeof setInterval> | undefined;
  /** Chats und Agent-Werkzeuge (BSD-159). */
  private chatHost: ChatHost | undefined;
  /** Aufträge und Runs des Hauptagenten (BSD-195/196/160). */
  private agentHost: AgentHost | undefined;
  private driveHost: DriveHost | undefined;
  /** Agent Brain: Skills, Memories, lokaler Index, Löschschutz (BSD-163, worker/brain.ts). */
  private brainHost: BrainHost | undefined;

  constructor(private readonly opts: HostOptions) {}

  /** features.ts, sobald geladen. */
  private features: Features | undefined;
  private featuresLoad: Promise<Features> | undefined;
  /** Änderungen vor dem Laden: Agenten und Brain erfahren sie danach, in derselben Reihenfolge. */
  private missed: (() => void)[] = [];

  /**
   * Bereiche, die das erste Bild nicht braucht, einmal laden. Nach einem Fehlschlag versucht es der nächste Aufruf neu.
   * WebKit merkt sich einen gescheiterten Import allerdings bis zum Neuladen, darum rät die Meldung unten dazu.
   */
  loadFeatures(): Promise<Features> {
    return (this.featuresLoad ??= this.importFeatures().then((f) => {
      this.features = f;
      const missed = this.missed.splice(0);
      for (const note of missed) note();
      // Was sie gemeldet haben, soll nicht bis zur nächsten Änderung liegen bleiben.
      if (missed.length && !this.stopped) this.scheduleFlush();
      return f;
    }, (e: unknown) => {
      this.featuresLoad = undefined;
      throw e;
    }));
  }

  /**
   * Vor einem Fehlschlag kurz warten und selbst noch einmal versuchen: WebKit bricht beim Neuladen alles ab, was noch lädt,
   * und wartende Anfragen meldeten der gehenden Seite Fehler, obwohl nichts fehlt. Einen Aussetzer im Netz überbrückt es
   * auch. Die Pausen gelten je Worker nur einmal: Ohne Netz soll danach nicht jede Eingabe auf sie warten.
   */
  private featurePauses = [250, 1000];
  private async importFeatures(): Promise<Features> {
    for (;;) {
      try {
        return await import("./features.js");
      } catch (e) {
        const pause = this.featurePauses.shift();
        if (pause === undefined || this.stopped) throw e;
        await new Promise((r) => setTimeout(r, pause));
      }
    }
  }

  private get f(): Features {
    if (!this.features) throw new Error(PART_MISSING);
    return this.features;
  }

  /** Beziehungen zwischen Personen sind Zeilen ohne Titel; in Suche und @-Menü stünden sie als „Untitled“. */
  private isRelationRow(id: string): boolean {
    return this.features !== undefined && this.store.blocks.get(id)?.parent === "d:" + this.features.LINKS_DB_ID;
  }

  private get store(): WorkspaceStore {
    if (!this.ws) throw new Error("not initialised");
    return this.ws.store;
  }

  private get chat(): ChatHost {
    return (this.chatHost ??= new this.f.ChatHost(this.store, () => this.searchIndex(), () => this.history, this.stepScope));
  }

  private get agents(): AgentHost {
    return (this.agentHost ??= new this.f.AgentHost(this.store, () => this.chat.tools(), { autoSync: true, runRows: () => this.serverKnowsRuns() }));
  }

  /** Ohne Server ja; sonst erst, wenn dieser Server „Runs“ kennt (`info.sync.runs`): ein älterer löste mit jeder Zeile Routinen aus. */
  private serverKnowsRuns(): boolean {
    const url = this.syncURL?.replace(/\/+$/, "");
    return !url || this.ws?.persistence.meta(SERVER_RUNS_KEY) === url;
  }

  private get drive(): DriveHost {
    return (this.driveHost ??= new this.f.DriveHost(this.store));
  }

  private memoryYDocs: YDocStorage | undefined;
  /** BSD-220: Y-Zustände (ein Cache neben den Records; fehlt die Datei, im Speicher bis zum Neuladen). */
  get ydocs(): YDocStorage {
    if (!this.ws) throw new Error("not initialised");
    return this.ws.ydocs ?? (this.memoryYDocs ??= new MemoryYDocStorage());
  }

  private get brain(): BrainHost {
    return (this.brainHost ??= new this.f.BrainHost(this.store, this.embedder, () => this.memoryEmbeddingsAllowed && !this.stopped, this.ws?.persistent ? this.opts.openModels : undefined));
  }

  /** Eine Anfrage der UI. Antworten gehen als `reply` mit derselben ID zurück. */
  async handle(msg: RequestMessage): Promise<void> {
    const reply = (result: unknown) => this.opts.post({ type: "reply", id: msg.id, ok: true, result });
    const fail = (e: unknown) => this.opts.post({ type: "reply", id: msg.id, ok: false, error: plainError(e), ...(e instanceof EditSetAside ? { aside: e.aside } : {}) });
    // Antwort außerhalb der Schlange: Warten auf Dateien, Netz oder ein Modell hält keine andere Anfrage auf.
    const later = (result: Promise<unknown>) => void result.then(reply, fail).then(() => { if (!this.stopped) this.flush(); });
    // Lange Arbeit: Was in eine Zeitscheibe passt, ist sofort beantwortet; der Rest läuft in Stücken neben den Anfragen.
    const answer = (work: Work<unknown>) => {
      const done = (v: unknown) => (v instanceof Promise ? later(v) : reply(v));
      for (const end = performance.now() + SLICE_MS; performance.now() < end; ) {
        const r = work.next();
        if (r.done) return done(r.value);
      }
      later(this.inSlices(op, work, true));
    };
    if (!this.features && !EARLY.has(msg.type)) await this.loadFeatures().catch(() => undefined);
    this.currentRequest = msg.type === "command" ? `command ${msg.command.op}` : msg.type;
    const op = this.currentRequest, began = Date.now();
    this.lastRequest = performance.now();
    const rejected = this.ws?.store.writeFailure?.rejected ?? 0;
    try {
      switch (msg.type) {
        case "init": reply(await this.init(msg.device, msg.sync, msg.opfs, msg.propertyRecords, msg.lazy, msg.userID, msg.syncUnread)); void this.loadFeatures().catch(() => undefined); break;
        case "command":
          // Eine Kopie nimmt nur mit, was da ist: Beim ersten Abgleich steht mancher Titel schon ohne seinen Inhalt da.
          if (msg.command.op === "duplicate") await this.sync?.catchingUp?.catch(() => undefined);
          this.history?.finishOpened();
          reply(this.command(msg.command));
          break;
        case "search": this.queueSearch(msg.id, msg.query, msg.limit ?? 30, msg.filters, msg.sort, msg.tab, msg.habits, msg.early); break;
        // Quick Find geht auf: der Index hat jetzt Vorrang, aber weiter in Stücken (die Liste fragt daneben schon nach).
        case "warmSearch":
          this.keepContent();
          this.whenPrepared("content", () => { this.keepContent(); reply(true); }, fail);
          break;
        case "openPage": reply(this.openPage(msg.pageID, msg.flat)); this.recordOpened(); this.lastOpened = msg.pageID; this.sync?.want(msg.pageID); break;
        case "rowContents": reply(this.rowContents(msg.pageID, msg.ids)); if (msg.ids.length === 1) this.sync?.want(msg.ids[0]!); break;
        case "closePage": this.openPages.delete(msg.pageID); this.flatPages.delete(msg.pageID); this.pageDelta.delete(msg.pageID); this.syncedDeps.delete(msg.pageID); this.syncedDirty.delete(msg.pageID); this.history?.pageClosed(msg.pageID); reply(true); break;
        case "pageInfo": reply(this.pageInfos(msg.ids)); break;
        case "findPages": this.whenPrepared(this.store.isPartial ? "title" : "content", () => {
          try { reply(this.findPages(msg.query, msg.limit ?? 8)); } catch (e) { fail(e); }
        }, fail); break;
        case "backlinks": answer(this.afterScans(() => this.backlinks(msg.pageID))); break;
        case "connected": answer(this.afterScans(() => this.connected(msg.objectID))); break;
        case "linkObjects": {
          const r = this.f.domain.linkObjects(this.store, msg.fromID, msg.toID);
          reply("error" in r ? { ok: false, error: r.error } : { ok: true, existed: r.existed });
          break;
        }
        case "unlinkObjects": reply(msg.withUndo
          ? this.f.domain.unlinkWithUndo(this.store, msg.fromID, msg.toID)
          : this.f.domain.unlinkObjects(this.store, msg.fromID, msg.toID)); break;
        case "undoUnlink": reply(this.f.domain.undoUnlink(this.store, msg.token)); break;
        case "includeSynced": reply(this.includeSynced(msg.pageID, msg.source)); break;
        case "includeDatabase": reply(this.includeDatabase(msg.pageID, msg.databaseID)); break;
        case "listDatabases": reply(this.listDatabases(msg.query, msg.limit)); break;
        case "relationCandidates": reply(this.relationCandidates(msg.pageID, msg.databaseID, msg.query, msg.limit, msg.exclude)); break;
        case "dueItems": reply(this.f.dueItems(this.store, msg.fromMs, msg.toMs, msg.limit, msg.cuts, msg.exclude && new Set(msg.exclude))); break;
        case "datedSources": reply(this.f.datedSources(this.store)); break;
        case "datedPages": reply(this.f.datedPages(this.store, msg.fromMs, msg.toMs, msg.databaseIDs)); break;
        case "openTasks": reply(this.f.openTasks(this.store, undefined, msg.exclude && new Set(msg.exclude))); break;
        case "completeDue": reply(this.completeDue(msg.rowID)); break;
        case "openTodos": answer(this.afterScans(() => this.f.heldTodos(this.store)!.index.list(this.store, msg.limit))); break;
        case "completeTodo": reply(this.f.checkTodo(this.store, msg.blockID)); break;
        case "todoToTask": {
          reply(this.command({ op: "todoToTask", blockID: msg.blockID }));
          break;
        }
        case "meetings": answer(this.afterScans(() => this.meetings())); break;
        // Nur die lesenden: Umbenennen, Anlegen und Löschen behalten ihren Platz in der Schlange (sonst überholt sie ein Undo).
        case "calls":
          if (msg.q.op === "list" || msg.q.op === "search") answer(this.afterScans(() => this.f.callsRequest(this.store, msg.q)));
          else reply(this.f.callsRequest(this.store, msg.q));
          break;
        case "apps":
          if (msg.q.op === "tasks" && msg.q.rowID) {
            const { rowID } = msg.q;
            answer(this.afterScans(() => this.f.appsRequest(this.store, { op: "tasks", ids: this.connected(rowID).filter((c) => c.type === "task").map((c) => c.id) })));
          } else reply(this.f.appsRequest(this.store, msg.q)); break;
        case "customers": reply(await this.f.customersRequest(this.store, msg.q)); break;
        case "unlinkedMentions":
          if (this.store.isPartial) { this.unlinked.add(msg.pageID, msg.id); this.prepareSoon(QUIET_MS); }
          else reply(this.f.unlinkedMentions(this.store, msg.pageID).map(m => this.mentionTitle(m)));
          break;
        case "applyLocal":
          this.history?.finishOpened(msg.pageID); // der Stand vor der Änderung steht im Verlauf, bevor sie gespeichert ist
          if (this.held.length || !this.edit(msg)) this.held.push(msg);
          else reply(true);
          break;
        case "setSync":
          if (msg.decline && this.sync?.serverChange?.to !== msg.decline) { reply(false); break; }
          if (msg.sync && this.ws?.store.isReadOnly) throw new Error("Cannot change sync settings while storage is read-only.");
          if (msg.decline && this.ws?.persistence.meta(SERVER_CONSENT_KEY) === msg.decline) {
            this.ws.persistence.setMeta(SERVER_CONSENT_KEY, undefined);
          }
          this.startSync(msg.sync);
          // The acknowledgement must also work across tabs where status broadcasts can arrive later.
          reply(!this.sync?.serverChange);
          break;
        // Eine Runde kann am Netz hängen: sie darf keine andere Anfrage aufhalten.
        case "syncNow": void this.checkFiles(); later((this.sync?.syncNow() ?? Promise.resolve()).then(() => true)); break;
        case "confirmServerChange": reply(this.confirmServerChange(msg.to)); break;
        case "decideGone": reply(this.decideGone(msg.keys, msg.keep)); break;
        case "commitImport": reply(await this.commitImport(msg.payload, msg.parent, msg.run, msg.assets)); break;
        case "importAsset": reply(await this.importAsset(msg.run, msg.bytes, msg.name, msg.mime)); break;
        case "hybridStructure": reply(this.hybridStructure(await transfer(), msg.wire, msg.parent, msg.assets)); break;
        case "hybridPending": reply(this.f.hybridPending(this.store)); break;
        case "importPlaces": { const { resolveImportPlaces } = await transfer(); reply(msg.places.map((p) => resolveImportPlaces(this.store, p))); break; }
        case "hybridContent": reply(this.hybridContent(await transfer(), msg.batch, msg.assets)); break;
        case "discardImport": reply(await this.discardImport(msg.run)); break;
        case "exportTemplate": reply(await (await transfer()).exportTemplate(this.store, msg.template, this.exportAssets())); break;
        case "importTemplates": reply(await (await transfer()).importTemplates(this.store, new Uint8Array(msg.bytes), (data, name, mime) => this.assets ? this.assets.add(data, name, mime) : Promise.reject(new Error("not initialised")))); break;
        case "exportPage": reply(await (await transfer()).exportPage(this.store, msg.pageID, msg.format, this.exportAssets(), msg.html)); break;
        case "exportWorkspace": later(transfer().then((t) => t.exportWorkspace(this.store, msg.format, this.exportAssets(), msg.html, (work) => this.inSlices(op, work)))); break;
        case "printPage": reply(await (await transfer()).printPage(this.store, msg.pageID, this.exportAssets(), msg.css)); break;
        case "library": reply(this.f.libraryItems(this.store, msg.includeCRM)); break;
        case "graph": answer(this.graphWork(msg.filter)); break;
        case "history": reply(this.historyAction(msg.action)); break;
        case "assetPut": reply(await this.assetPut(msg.bytes, msg.name, msg.mime)); break;
        case "assetGet": later(this.assetGet(msg.asset)); break;
        case "chat": reply(await this.chat.handle(msg.action)); break;
        case "agents":
          if (msg.action.op === "contextPack" && this.memoryEmbeddingsAllowed) {
            // Do not block edits or Revoke behind inference.
            void this.agents.agents.rankedContextPack(msg.action.id, (q, ids) => this.brain.rankFacts(q, ids))
              .then(reply, () => reply(EMPTY));
          } else reply(await this.agents.handle(msg.action));
          break;
        case "drive": reply(this.drive.handle(msg.action)); break;
        case "brain": {
          const work = this.brain.work(msg.action);
          if (work) { answer(work); break; }
          // Ein lokales Modell rechnet: so lange bleibt die Schlange frei für Änderungen und Widerruf.
          const result = this.brain.handle(msg.action);
          if (result instanceof Promise) later(result);
          else reply(result);
          break;
        }
        case "ydocLoad": reply(this.ydocs.get(msg.rootID) ?? null); break;
        case "apartTake": this.apart?.bound(msg); reply(this.apart?.take(msg.keys) ?? []); break;
        case "apartDone": this.apart?.done(msg.keys); reply(true); break;
        case "liveTextSent":
          msg.at = Date.now();
          // Der Reihe nach: Wartet der Text davor noch auf Platz, gäbe es hier nichts, worauf sich das bezieht.
          if (this.held.length || !this.noteSent(msg)) this.held.push(msg);
          else reply(true);
          break;
        case "liveTextWaiting":
          if (msg.waiting) this.liveTextTabs.add(msg.tab);
          else this.liveTextTabs.delete(msg.tab);
          if (this.liveTextTabs.size === 0) this.liveTextSettled?.();
          // Getrennt, obwohl der Server sonst erreichbar sein kann: gleich eine Runde, sie verbindet wieder.
          else if (msg.waiting) void this.sync?.syncNow();
          reply(true);
          break;
        case "pendingLocal":
          // Ohne die Schlange aufzuhalten: Die Runde darin wartet womöglich selbst auf eine Meldung der Tabs (`settleLiveText`).
          void this.pendingLocal(msg.rootID).then(reply, () => reply(true));
          break;
        case "ydocSave": this.ydocs.put(msg.rootID, msg.state); reply(true); break;
        case "memoryEmbeddings": {
          if (typeof msg.allow === "boolean") this.memoryEmbeddingsAllowed = msg.allow;
          if (msg.allow === false) await this.brain.tools.memoryVectors.clear();
          const status = await this.memoryEmbeddingStatus();
          reply(status);
          if (msg.allow && status.model === "installed") this.prepareMemoryIndex();
          break;
        }
        // BSD-231: Laden dauert – nicht abwarten, die Nachrichten-Schlange des Workers läuft weiter.
        case "localModels": later(this.localModels(msg.action, msg.consent)); break;
      }
    } catch (e) {
      // Ließ sich dabei nicht speichern, ist das der Grund – was danach noch schiefging, sagt niemandem etwas.
      const failure = this.ws?.store.writeFailure;
      fail(failure && failure.rejected > rejected ? failure.message : e);
    }
    this.flush();
    // `init` wartet auf Dateien und Netz – das blockiert die Schlange nicht und wird nicht gemeldet.
    if (msg.type !== "init") this.reportBusy(op, began);
  }

  /**
   * Arbeit in Zeitscheiben von `SLICE_MS`; dazwischen kommen wartende Nachrichten dran. Gemeldet wird nur, was am Stück
   * zu lange dauerte. `later`: die erste Scheibe ist schon verbraucht.
   */
  private async inSlices<T>(op: string, work: Work<T>, later = false): Promise<T> {
    let began = Date.now();
    const steps = new Steps({ sliceMs: SLICE_MS, pause: async () => {
      this.reportBusy(op, began);
      await nextMessage();
      if (this.stopped) throw new Error("Based closed this workspace.");
      began = Date.now();
    } });
    if (later) await steps.pause();
    const result = await steps.run(work);
    this.reportBusy(op, began);
    return result;
  }

  /** Feedback 20. 11.: lange Arbeit im Worker melden, damit wartende Anfragen ihren Verursacher nennen (shell/hangs.ts). */
  private reportBusy(op: string, began: number): void {
    const at = Date.now(), ms = at - began;
    if (ms >= BUSY_REPORT_MS) this.opts.post({ type: "busy", op, ms, at });
  }

  /**
   * BSD-252: lokale Änderungen an Blöcken dieser Seite (oder ihr selbst), die der Sync noch nicht gepusht hat. Ohne
   * Server: keine (dann gibt es auch kein /collab). Sucht im Change-Log nach dem Push-Cursor.
   */
  private async pendingLocal(rootID: string): Promise<boolean> {
    // „offline“ ist der Stand der letzten Runde, der Server kann längst zurück sein (Neustart). Gleich nachsehen: die
    // Seite entscheidet nur beim Öffnen, ob sie Echtzeit-Text bekommt. Antwortet niemand, geht sie ohne auf.
    if (this.sync && !this.sync.serverChange && (this.syncState === "offline" || this.syncState === "error") && (this.opts.online?.() ?? true)) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([this.sync.syncNow().catch(() => undefined), new Promise<void>((r) => { timer = setTimeout(r, PENDING_CHECK_MS); })]);
      clearTimeout(timer);
    }
    const ws = this.ws;
    if (!ws || !this.sync) return false;
    // Platte voll: Was hier getippt wurde, wartet noch und steht in keinem Change-Log.
    if (ws.store.isReadOnly || this.held.length > 0) return true;
    // Serverstand unklar (weg, anderer Server, aus einer Sicherung) oder der ganze Stand geht erst noch hinaus: der
    // Text des Servers kann älter sein als der hiesige.
    if (this.sync.serverChange || this.syncState === "offline" || this.syncState === "error" || ws.persistence.metaInt(PUSH_ALL_KEY) > 0) return true;
    const store = ws.store;
    const inRoot = (id: string): boolean => {
      let cur: string | undefined = id;
      for (let guard = 0; cur && guard < 256; guard++) {
        if (cur === rootID) return true;
        const b = store.blocks.get(cur);
        if (!b || (isPageLike(b) && cur !== id)) return false; // eine andere Seite dazwischen: eigene Wurzel
        cur = b.parent.startsWith("b:") ? b.parent.slice(2) : undefined;
      }
      return false;
    };
    let after = ws.persistence.metaInt(PUSHED_KEY);
    for (;;) {
      const page = ws.persistence.changes(after, 1000);
      for (const e of page) {
        if (!e.local || !e.key.startsWith("block:")) continue;
        const id = e.key.slice(6);
        if (e.deleted || inRoot(id)) return true;
      }
      if (page.length < 1000) return false;
      after = page[page.length - 1]!.seq;
    }
  }

  /** Texte, die der Server nicht annahm: `applyRemote` ersetzt sie gleich durch seine. */
  private readonly refusedTexts = new Map<string, { text: string; at: number }>();

  /** Eigene Änderungen, die noch hinter dem Push-Cursor warten. */
  private *unsentKeys(): Generator<RecordKeyString> {
    const p = this.ws?.persistence;
    if (!p || !this.sync) return;
    for (let after = p.metaInt(PUSHED_KEY), page = p.changes(after, 1000); page.length > 0; page = page.length < 1000 ? [] : p.changes(after, 1000)) {
      for (const e of page) if (e.local && (e.deleted || this.onSharedPage(e.key))) yield e.key;
      after = page[page.length - 1]!.seq;
    }
  }

  /**
   * Gehört der Record zu einer Seite, die der Server kennt? Eigene Vorlagen, die jeder neue Speicher mitbringt, nimmt er
   * von einem Gast nie an; über sie hat niemand etwas zu erfahren. `refused`: eben abgelehnt, `theirs`: davon hat er eine
   * eigene Fassung.
   */
  private onSharedPage(key: RecordKeyString, refused?: ReadonlySet<RecordKeyString>, theirs?: ReadonlySet<RecordKeyString>): boolean {
    const store = this.store, p = this.ws!.persistence, record = store.record(key);
    const id = record?.kind === "block" ? record.data.id : record?.kind === "database" ? record.data.blockID
      : record?.kind === "view" || record?.kind === "property" ? store.databases.get(record.data.databaseID)?.blockID : undefined;
    return id !== undefined && [id, ...pageAncestors(store, id)].some((page) => (refused?.has(`block:${page}`) ? theirs?.has(`block:${page}`) : p.change(`block:${page}`)?.local === false || p.bases(page).some((b) => !b.open)));
  }

  private unsentText(): string {
    const texts = new Map([...this.refusedTexts].flatMap(([id, r]) => (Date.now() - r.at < REFUSED_KEPT_MS ? [[id, r.text] as const] : [])));
    for (const key of this.unsentKeys()) {
      const id = key.startsWith("block:") ? key.slice(6) : undefined, b = id === undefined ? undefined : this.store.blocks.get(id);
      if (b && b.trashedAt === undefined) texts.set(b.id, plainText(b.text));
    }
    return [...texts.values()].filter((t) => t.trim()).join("\n");
  }

  /** Tabs mit getrenntem Echtzeit-Text (packages/editor/src/yjs/collab.ts, `settle`). */
  private readonly liveTextTabs = new Set<string>();
  private liveTextUsed = false;
  /** Blöcke, die der Sync eben geändert hat, mit dem Zeitpunkt: Ein Fenster kann das noch nicht gesehen haben. */
  private readonly fromSync = new Map<string, number>();
  /** Textänderungen dieses Workers (Agenten, Rückgängig), solange ein Fenster denselben Text aus dem Y.Doc ableitet. */
  private apart: ApartText | undefined;
  /** Während `applyLocal`: Blöcke, deren Text das Fenster selbst über Yjs schickt. */
  private fromLiveText: ReadonlySet<string> = new Set();
  private typedIn: { window?: number | undefined; soon?: readonly string[] | undefined } | undefined;
  private liveTextSettled: (() => void) | undefined;

  /** Vor dem Push: jeder Tab gleicht seinen Echtzeit-Text zuerst ab oder verwirft ihn. */
  private async settleLiveText(discard: boolean): Promise<void> {
    if (!discard && this.liveTextTabs.size === 0) return;
    this.opts.post({ type: "liveText", discard, at: Date.now() });
    if (this.liveTextTabs.size === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((done) => {
      this.liveTextSettled = done;
      timer = setTimeout(done, LIVE_TEXT_WAIT_MS);
    });
    clearTimeout(timer);
    this.liveTextSettled = undefined;
    // Wer jetzt noch fehlt, ist geschlossen oder eingefroren und verwirft beim Aufwachen.
    this.liveTextTabs.clear();
  }

  /** Auslöser, die den ganzen Workspace geladen haben (`storeInfo`). */
  private fullLoads: string[] = [];
  private currentRequest: string | undefined;

  // MARK: Start

  async init(device: string | undefined, sync: SyncConfig | undefined, opfs: string | undefined, propertyRecords?: boolean, lazy?: boolean, userID?: string, syncUnread?: boolean): Promise<InitResult> {
    if (this.ws) return { node: this.store.clock.node, persistent: this.ws.persistent, created: false };
    this.device = device;
    const deviceStore: DeviceNodeStore = {
      get: () => this.device,
      set: (node) => {
        this.device = node;
        this.opts.post({ type: "device", node });
      },
    };
    this.ws = await this.opts.open({ device: deviceStore, ...(sync?.url ? { syncURL: sync.url } : {}), ...(opfs === undefined ? {} : { opfs }), ...(propertyRecords === undefined ? {} : { propertyRecords }), ...(lazy ? { lazy: true } : {}) });
    const store = this.ws.store;
    // BSD-579: „me“ heißt „der Besitzer des Workspaces“ (docs/data-format.md) – ein Gast schreibt unter seiner Kennung
    if (userID) store.userID = userID;
    // ADR 0017 Stufe B: festhalten, wer doch den ganzen Workspace in den Speicher holt (Diagnose, Zeitmess-Test).
    store.onFullLoad = (why) => {
      const at = (new Error().stack ?? "").split("\n").slice(3, 9).map((l) => l.trim().replace(/^at /, "").replace(/\s*\(.*$/, "")).join(" < ");
      this.fullLoads.push(`${this.currentRequest ?? "–"} · ${why}: ${at}`);
    };
    let homePageID: string | undefined;
    // Erststart ohne Daten und ohne Server: leerer Workspace mit einer Willkommensseite.
    const created = store.blocks.size === 0 && !sync?.url && !store.isReadOnly;
    // Es gibt einen Server, er ist nur gerade nicht lesbar: kein neuer Workspace daneben (InitParams.syncUnread).
    if (created && syncUnread) {
      this.ws = undefined;
      throw new Error("Based couldn't read the settings of your sync server, and this device has no copy of the workspace yet. Reload this window to try again.");
    }
    if (created) homePageID = createWelcomePage(store);
    // BSD-430: Uploads des Block-Editors vor 56bc6e4f standen nur als `url: based-asset:<id>` im Block – einmalig auf
    // `asset` umstellen (Exporte, Archive und die Swift-App sehen die Datei sonst nicht).
    // Einmal je Datei (ADR 0017 Stufe B: der Durchlauf über alle Blöcke lüde sonst bei jedem Start den ganzen Workspace).
    // Neue Blöcke in der alten Form entstehen nicht mehr; kommen sie von einem alten Gerät, stellt dessen Update sie um.
    // Voll geladen wie bisher bei jedem Start (auch Blöcke aus einem alten Archiv oder von einem alten Gerät).
    if (!store.isReadOnly && (!store.isPartial || this.ws.persistence.meta(ASSET_URL_MIGRATED) !== "1")) {
      const partial = store.isPartial;
      migrateAssetURLBlocks(store);
      if (partial && !store.isReadOnly) this.ws.persistence.setMeta(ASSET_URL_MIGRATED, "1");
    }
    store.observe((c) => { this.onChange(c); this.checkFilesSoon(); });
    store.observe((c) => {
      if (this.refused.size === 0) return;
      const noted = new Set([...this.refused.values()].map(recordKey)); // Eine Prüfsumme nur für Blöcke mit Vermerk
      this.noLongerRefused(c.keys.flatMap((key) => (noted.has(key) ? store.record(key) ?? [] : [])));
    });
    const apart = (this.apart = new ApartText(store, {
      seqOf: (id) => this.ws?.persistence.change(`block:${id}` as RecordKeyString)?.seq ?? 0,
      pushed: () => this.ws?.persistence.metaInt(PUSHED_KEY) ?? 0,
    }, (edits) => this.opts.post({ type: "apartEdits", edits }), (id) => [...this.openPages.values()].some((keys) => keys.has(`block:${id}` as RecordKeyString)),
    (lost) => { try { this.ws?.persistence.setMeta(APART_KEY, lost.length ? JSON.stringify(lost) : undefined); } catch { /* Platte voll: Der Worker übernimmt es weiter selbst */ } }));
    this.restoreApart(apart);
    store.observe((c) => {
      if (this.liveTextUsed) apart.note(c, this.fromLiveText, this.typedIn);
      if ((c.origin !== "remote" && c.name !== "Merge") || c.keys.length > 200) return;
      const now = Date.now();
      for (const [id, at] of this.fromSync) if (now - at > SYNC_JUST_NOW_MS) this.fromSync.delete(id);
      for (const key of c.keys) if (key.startsWith("block:")) this.fromSync.set(key.slice(6), now);
    });
    this.assets = new AssetSync(this.ws.assets ?? new MemoryAssetBlobStore(), this.ws.persistence, {
      ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
      ...(this.opts.assetTiming ?? {}),
      onStatus: () => this.postStatus(),
    });
    // Was damals nicht hochging und inzwischen nirgends mehr vorkommt, braucht keine Meldung mehr (sonst lüde das jeden Start alles).
    if (this.assets.status().failed > 0) this.assets.dropFailed(assetIDsInStore(store));
    this.startHistory();
    this.writes = recoverWrites(store, (readOnly) => {
      const waiting = this.held.some((m) => m.type === "applyLocal");
      const all = readOnly || this.saveHeld();
      this.postStatus();
      const full = diskFull(store.writeFailure?.message);
      // Bleibt stehen, bis es wieder geht: Neuladen bei voller Platte kann den Browser den ganzen Speicher kosten.
      if (readOnly) this.opts.post({ type: "notice", lasting: true, message: full
        ? `Based can't save${full === "full" ? ": the disk is" : ". The disk may be"} full. Don't reload or close this window. Free up some space, and your text is saved by itself.`
        : "Based can't save right now. Keep this window open; it keeps trying and then saves your text." });
      // Passte etwas nicht mehr, steht schon da, was (`edit`); „gespeichert“ verdrängte den Hinweis.
      else if (!store.isReadOnly && all) this.opts.post({ type: "notice", message: waiting ? "Saving works again. Your text is saved." : "Saving works again." });
      // Was währenddessen auf anderen Geräten geschah, jetzt holen.
      if (!store.isReadOnly) void this.sync?.syncNow();
    });
    this.rebuildTracking();
    this.postOutline();
    this.opts.post({ type: "titles", titles: Object.fromEntries(this.titles), full: true });
    this.syncState = this.ws.persistent ? "local" : "memory";
    this.syncDetail = this.ws.note;
    // BSD-330: fällt eine Nebendatei in den Speicher zurück, sagt es die Oberfläche (Hinweis + Einstellungen).
    const warnings = this.ws.persistent ? this.ws.storageWarnings ?? [] : [];
    if (warnings.length) this.opts.post({ type: "notice", message: `${warnings.join(" ")} It is lost when you reload — see Settings → Diagnostics.` });
    this.startSync(sync);
    if (this.opts.prepareDelayMs !== false) this.prepareSoon(this.opts.prepareDelayMs ?? 1000);
    // BSD-230: alte Import-Dateien in den synchronisierten Speicher (im Leerlauf, Fehler nur im Log).
    setTimeout(() => { void this.migrateImportedAssets().catch(() => undefined); }, this.opts.migrateDelayMs ?? 2000);
    const out: InitResult = { node: store.clock.node, persistent: this.ws.persistent, created };
    if (homePageID) out.homePageID = homePageID;
    if (this.ws.newFile) out.newFile = true;
    return out;
  }

  private filesCheckedAt = -Infinity;
  private filesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Nach Änderungen, höchstens alle 3 s; im Leerlauf weckt nichts den Worker. */
  private checkFilesSoon(): void {
    if (this.filesTimer || !this.opts.filesThere || !this.ws?.persistent || this.stopped) return;
    this.filesTimer = setTimeout(() => { this.filesTimer = undefined; void this.checkFiles(); }, Math.max(0, this.filesCheckedAt + FILES_CHECK_MS - performance.now()));
  }

  /** SQLite schreibt in gelöschte Dateien ohne Fehler weiter: Ohne diese Frage hieße es bis zum Neuladen „On this device“. */
  private async checkFiles(): Promise<void> {
    const ws = this.ws, there = this.opts.filesThere;
    if (!there || !ws?.persistent || this.stopped) return;
    this.filesCheckedAt = performance.now();
    if (await there() || await there() || this.stopped || !ws.persistent) return;
    ws.persistent = false;
    ws.note = "Not saved on this device: the browser deleted Based's files";
    this.storageGone = true;
    if (this.syncState === "local") { this.syncState = "memory"; this.syncDetail = ws.note; }
    this.postStatus();
  }
  private storageGone = false;

  private restoreApart(apart: ApartText) {
    try {
      const saved = JSON.parse(this.ws?.persistence.meta(APART_KEY) ?? "[]") as SavedEdit[];
      if (Array.isArray(saved) && saved.length) apart.restore(saved);
    } catch { /* unlesbar */ }
  }

  // MARK: Befehle

  /** Löschschutz des Agent Brain; Verweigertes meldet die Oberfläche als Hinweis (BSD-163). */
  private guardDelete(ids: string[], forever: boolean): string[] {
    const { allowed, refused } = this.brain.guardDelete(ids);
    const message = this.brain.refusedNotice(refused, forever);
    if (message) this.opts.post({ type: "notice", message });
    return allowed;
  }

  private deleteForever(ids: string[]) {
    const pages = this.history?.pagesOf(ids) ?? [];
    this.sync?.purging(ids);
    deleteForever(this.store, ids);
    this.history?.forget(pages);
  }

  private templateSnapshot(from: TemplateSource) {
    return "saved" in from ? this.f.savedSnapshot(this.store, from.saved) : this.f.gallerySnapshot(from.gallery);
  }

  command(c: Command): unknown {
    const store = this.store;
    switch (c.op) {
      case "createPage": {
        const opts: Parameters<typeof createPage>[1] = {};
        if (c.parent) opts.parent = c.parent;
        if (c.title) opts.title = c.title;
        if (c.section && c.section !== PRIVATE_SECTION) opts.section = { kind: "teamspace", id: c.section };
        if (c.after) opts.position = { kind: "after", id: c.after };
        if (c.format) opts.format = c.format;
        // Elija 18.11.: eine Unterseite eines Boards (Seitenleiste „Add a page inside“) liegt im selben Schritt als
        // Karte auf dem Board.
        const parent = c.parent;
        const id = parent && isBoardPage(store.blocks.get(parent))
          ? store.transact("New page", (tx) => { const made = insertPage(store, tx, opts); this.f.insertBoardPageCards(store, tx, parent, [made]); return made; })
          : createPage(store, opts);
        return store.blocks.has(id) ? id : undefined;
      }
      case "pageAncestors": return pageAncestors(store, c.id);
      case "pageDeleted": return !store.blocks.has(c.id) && this.ws?.persistence.change(`block:${c.id}` as RecordKeyString)?.deleted === true;
      case "unsentText": return this.unsentText();
      case "addWelcomeGuides": return this.f.addWelcomeGuides(store, c.parent);
      case "addStarterTemplate": return this.f.addStarterTemplate(store, c.template);
      case "templates": return this.f.savedTemplates(store);
      case "templatePreview": return this.f.previewSnapshot(this.templateSnapshot(c.from));
      case "templateEntries": return this.f.templateEntryCount(store, c.pageID);
      case "useTemplate": return this.f.applySnapshot(store, this.templateSnapshot(c.from), c.section && c.section !== PRIVATE_SECTION ? { section: { kind: "teamspace", id: c.section } } : {});
      case "saveTemplate": return this.f.savePageTemplate(store, c.pageID, c);
      case "editTemplate": return this.f.describeTemplate(store, c.id, c);
      case "deleteTemplate": return this.f.deletePageTemplate(store, c.id);
      case "createMeetingPage": {
        const id = createPage(store, { title: this.f.meetingTitleFor(new Date()) });
        this.f.createMeeting(store, { parent: "b:" + id });
        return store.blocks.has(id) ? id : undefined;
      }
      case "createCapture": {
        if (c.text !== undefined) {
          const { title, body } = this.f.captureTextParts(c.text);
          const id = createPage(store, { title });
          if (body) for (const line of body.split("\n")) if (line.trim()) this.f.blockCommands.insertBlock(store, { inside: id }, "text", { text: line.trim() });
          return store.blocks.has(id) ? id : undefined;
        }
        const title = this.f.voiceNoteTitleFor(new Date(c.at));
        // Wie jede Sprachnotiz: in „Voice notes“, ein Schritt.
        const id = store.atomic("Voice note", () => {
          const made = createPage(store, { title, ...this.f.voiceNotePlace(store) });
          this.f.createMeeting(store, { parent: "b:" + made, title, info: { status: "ready", voiceNote: true } });
          return made;
        });
        return id && store.blocks.has(id) ? id : undefined;
      }
      case "createBoard": {
        const id = this.f.createBoardPage(store, { ...(c.parent ? { parent: c.parent } : {}), title: c.title ?? "Untitled board" });
        return store.blocks.has(id) ? id : undefined;
      }
      case "createDatabase": {
        // Ganze Datenbankseite (Tabelle) oben in Private bzw. unter `parent` (Phase 2, @based/database-ui).
        const parent = c.parent ? "b:" + c.parent : "w";
        if (c.libraryType && !c.template) {
          if (store.isReadOnly) throw new Error("This workspace is read-only.");
          return store.atomic("Create typed database", () => {
            const db = createDatabase(store, { parent, title: c.title?.trim() || c.libraryType!.name, sampleRows: 0 });
            setLibraryType(store, db.databaseID, c.libraryType);
            return db.blockID;
          });
        }
        const created = c.template === "tasks" ? this.f.createTaskTracker(store, { parent, ...(c.title ? { title: c.title } : {}) }) : createDatabase(store, { parent, ...(c.title ? { title: c.title } : {}), ...(typeof c.rows === "number" ? { sampleRows: c.rows } : {}) });
        return store.blocks.has(created.blockID) ? created.blockID : undefined;
      }
      case "linkedTask": {
        const title = c.title.trim();
        if (!title || store.isReadOnly) throw new Error("Enter a title in a writable workspace.");
        const id = store.atomic("New linked task", () => {
          // Derselbe Weg wie überall (brain agents/taskCreate.ts): eine Zeile im Tracker des Bereichs „Tasks“.
          const made = this.f.createTask(store, { title });
          if (!made.ok) throw new Error(made.message);
          if ("error" in this.f.domain.linkObjects(store, c.from, made.rowID)) throw new Error("The source can’t be linked.");
          return made.rowID;
        });
        if (!id || store.isReadOnly) throw new Error("Couldn’t save the task.");
        return id;
      }
      case "previewRowMatch": return this.f.previewRowMatch(store, c.draft);
      case "setRowMatch": return setRowMatch(store, c.draft);
      case "clearRowMatch": return clearRowMatch(store, c.databaseID, c.relationID);
      case "setLibraryType": return setLibraryType(store, c.databaseID, c.value);
      case "ensureTasks": {
        // Bereich „Tasks“: der eine Aufgaben-Tracker des Workspaces (feste Kennung); liegt er im Papierkorb, bleibt er dort.
        const t = this.f.ensureWorkspaceTasks(store);
        return t ? { blockID: t.blockID, trashed: store.blocks.get(t.blockID)?.trashedAt !== undefined } : undefined;
      }
      case "rename": {
        if (c.expectedTitle !== undefined) {
          const block = store.blocks.get(c.id);
          const expected = block?.type === "databasePage" || block?.type === "databaseInline"
            ? c.expectedTitle : c.expectedTitle.replace(/^[ \t]+|[ \t]+$/g, "");
          if (!block || titleOf(store, c.id) !== (expected || "Untitled")) return false;
        }
        renamePage(store, c.id, c.title);
        return !store.isReadOnly;
      }
      case "trash": return trashPages(store, this.guardDelete(c.ids, false));
      case "trashUntouched":
        if (store.isReadOnly || !isUntouchedPage(store, c.id)) return false;
        // Kein Undo-Schritt: ⌘Z nimmt weiter das Letzte zurück, das jemand selbst getan hat.
        return store.atomic("Move to Trash", () => trashPages(store, this.brain.guardDelete([c.id]).allowed).length > 0, { undoable: false });
      case "boardPage":
        if (c.step.do === "trash" && !this.brain.guardDelete([c.id]).allowed.length) return "kept";
        return stepBoardPage(store, c.id, c.step);
      case "restoreUntouched": return isClearedPage(store, c.id) ? restorePages(store, [c.id]) : undefined;
      case "restore": return restorePages(store, c.ids);
      case "deleteForever": { const ids = this.guardDelete(c.trashedOnly ? c.ids.filter((id) => store.blocks.get(id)?.trashedAt !== undefined) : c.ids, true); return this.deleteForever(ids); }
      case "emptyTrash": {
        const only = c.ids && new Set(c.ids);
        const ids = trashedPages(store).map((b) => b.id).filter((id) => !only || only.has(id));
        return this.deleteForever(ids);
      }
      case "drop": return dropPages(store, c.ids, c.target, c.zone);
      case "moveToSection":
        return movePages(store, c.ids, { kind: "top", section: c.section === PRIVATE_SECTION ? { kind: "private" } : { kind: "teamspace", id: c.section } });
      case "favorite": return setFavorite(store, c.ids, c.on);
      case "moveInto": return movePages(store, c.ids, { kind: "page", id: c.parent });
      case "duplicate": return duplicatePages(store, c.ids);
      case "createTeamspace": return createTeamspace(store, c.name, c.icon);
      case "renameTeamspace": return renameTeamspace(store, c.id, c.name);
      case "renameWorkspace": return renameWorkspace(store, c.name);
      case "setWorkspaceIcon": return setWorkspaceIcon(store, c.icon);
      case "linkMention": return this.f.linkUnlinkedMention(store, c.blockID, c.start, c.length, c.pageID);
      case "setTeamspaceIcon": return setTeamspaceIcon(store, c.id, c.icon);
      case "deleteTeamspace": return deleteTeamspace(store, c.id);
      case "crm": return this.f.customersRequest(store, c.q);
      case "app": return this.f.changeApp(store, c.change);
      case "call": return this.f.callsRequest(store, c.q) !== undefined;
      case "calendar": return this.f.changeWorkspaceEvent(store, c.change);
      case "calendarBatch": return this.f.changeWorkspaceEvents(store, c.changes);
      case "newTask": {
        const made = this.f.createTask(store, { title: c.title, ...(c.due ? { due: c.due } : {}), ...(c.dueTime ? { dueTime: c.dueTime } : {}) });
        if (!made.ok) throw new Error(made.message);
        return made.rowID;
      }
      case "agents": {
        const value = this.agents.remove(c.q);
        return c.q.op === "saveTeam" ? value : true;
      }
      case "completeDue": return this.completeDue(c.rowID);
      case "completeDueMany": return this.completeDueMany(c.rowIDs);
      case "completeTodo": return this.f.checkTodo(store, c.blockID);
      case "todoToTask": {
        const made = this.f.todoToTask(store, c.blockID);
        if (!made.ok) throw new Error(made.message);
        return made.rowID;
      }
      case "undoable": {
        const before = store.lastUndoStep;
        const value = this.command(c.command);
        const step = store.lastUndoStep;
        return { ok: value !== false, ...(typeof value === "object" || typeof value === "string" ? { value } : {}), ...(step !== undefined && step !== before ? { step: `${this.stepScope}:${step}` } : {}) };
      }
      case "undoStep": {
        // Schrittnummern zählen je Worker: übernimmt ein anderer Tab, darf dieselbe Nummer dort nichts Fremdes treffen.
        const [scope, step] = c.step.split(":");
        return scope === this.stepScope && store.undoStep(Number(step)).applied > 0;
      }
      case "undo": return store.undo().name;
      case "redo": return store.redo().name;
      case "seed": return this.seed(c.count, c.prefix ?? "Page");
      case "seedDatabase": return this.seedDatabase(c.count);
      case "seedRelated": return this.seedRelated(c.target, c.count);
      case "seedDueTasks": return this.seedDueTasks(c.overdue);
      case "seedDatedPages": return this.seedDatedPages();
      case "storeInfo": return { partial: store.isPartial, loadedBlocks: store.blocks.loadedSize, totalBlocks: store.blocks.size, fullLoads: [...this.fullLoads] } satisfies StoreInfo;
    }
  }

  // MARK: Seitengraph

  private graphCache: { revision: number; graph: PageGraph } | undefined;

  /** Graph des aktuellen Stands (je Revision einmal gebaut), zugeschnitten nach `filter`. */
  graph(filter: GraphFilter = {}): GraphResult {
    return runAtOnce(this.graphWork(filter));
  }

  private *graphWork(filter: GraphFilter = {}): Work<GraphResult> {
    const t0 = performance.now();
    const store = this.store;
    let cache = this.graphCache;
    if (cache?.revision !== store.revision) {
      const revision = store.revision;
      yield* this.scans();
      cache = { revision, graph: yield* this.f.pageGraphSteps(store, this.linkIndex().linkingBlocks()) };
      this.graphCache = cache;
    }
    const all = cache!.graph;
    return { graph: this.f.filterGraph(all, filter), totalNodes: all.nodes.length, totalEdges: all.edges.length, took: performance.now() - t0 };
  }

  // MARK: Versionsverlauf (BSD-73)

  private startHistory() {
    const ws = this.ws!;
    const history = new PageHistory(ws.store, new VersionHistory(ws.history ?? new MemoryHistoryStorage()));
    this.history = history;
    // Der Takt läuft nur, solange Seiten auf eine Version warten – im Leerlauf weckt nichts den Worker (wie BSD-596
    // im Hauptthread; vorher alle 20 s, auch ohne jede Änderung).
    const tick = () => {
      history.tick();
      if (!history.pending && this.historyTimer) {
        clearInterval(this.historyTimer);
        this.historyTimer = undefined;
      }
    };
    this.tickHistory = () => {
      if (history.pending && !this.historyTimer && !this.stopped) this.historyTimer = setInterval(tick, 20_000);
    };
    ws.store.beforeWrite = (before) => history.beforeWrite(before);
    ws.store.observe((c) => {
      history.onChange(c);
      this.tickHistory?.();
    });
    // Alte Versionen ausdünnen, nicht beim Start selbst.
    setTimeout(() => { if (!this.stopped) void this.inSlices("history maintain", history.maintainSteps()).catch(() => undefined); }, 30_000);
  }

  /** Den Takt starten, wenn Seiten auf eine Version warten (auch nach einem gescheiterten Speichern). */
  private tickHistory: (() => void) | undefined;
  private recordingOpened = false;
  /** Die Version geöffneter Seiten entsteht hinter der Antwort: Eine Seite mit 2 000 Blöcken wartete sonst 0,3 s darauf. */
  private recordOpened(): void {
    if (this.recordingOpened || this.stopped || !this.history?.opening) return;
    this.recordingOpened = true;
    void this.inSlices("history opened", this.history.openedSteps(), true).catch(() => undefined).finally(() => {
      this.recordingOpened = false;
      this.tickHistory?.();
      this.recordOpened();
    });
  }

  historyAction(a: HistoryAction): unknown {
    const h = this.history;
    if (!h) throw new Error("not initialised");
    switch (a.op) {
      case "list": return h.list(a.pageID);
      case "content": return h.content(a.pageID, a.versionID);
      case "restore": {
        const before = this.store?.lastUndoStep, r = h.restore(a.pageID, a.versionID), step = this.store?.lastUndoStep;
        return step !== undefined && step !== before ? { ...r, step: `${this.stepScope}:${step}` } : r;
      }
    }
  }

  /** Testdaten: `count` Seiten oben in Private, je mit einem Absatz. Eine Transaktion. */
  private seed(count: number, prefix: string): number {
    const store = this.store;
    const last = store.children("w").at(-1);
    const keys = keysBetween(count, last ? store.blocks.get(last)?.sk : undefined, undefined);
    const width = String(count).length;
    store.transact("Seed", (tx) => {
      const now = store.now();
      for (let i = 0; i < count; i++) {
        const id = crypto.randomUUID().toUpperCase();
        const n = String(i + 1).padStart(width, "0");
        tx.put({ kind: "block", data: { id, type: "page", parent: "w", sk: keys[i]!, text: `${prefix} ${n}`, createdAt: now, updatedAt: now } });
        tx.put({ kind: "block", data: { id: id + "-T", type: "text", parent: "b:" + id, sk: "a0", text: `Notes on topic ${n}: confidence intervals, sample size ${i % 97}.`, createdAt: now, updatedAt: now } });
      }
    }, { undoable: false });
    return count;
  }

  /** BSD-215 (Tests): Datenbankseite mit `count` Zeilen in einem Schritt; liefert die Seiten-ID. */
  /** BSD-666 (Messung): kleine Datenbank mit Relation auf die Datenbank der Seite `target`, eine Zeile verknüpft. */
  private seedRelated(target: string, count: number): string {
    const store = this.store;
    const targetDB = store.blocks.get(target)?.props?.databaseID;
    const made = createDatabase(store, { parent: "w", title: "Tasks", sampleRows: count, undoable: false });
    if (typeof targetDB !== "string") return made.blockID;
    const rel = dbops.addProperty(store, made.databaseID, "Project", "relation");
    if (!rel) return made.blockID;
    dbops.setRelationTarget(store, made.databaseID, rel, targetDB);
    const [first] = store.children("d:" + made.databaseID);
    const [linked] = store.children("d:" + targetDB);
    if (first && linked) setRelation(store, first, rel, [linked]);
    return made.blockID;
  }

  private seedDatabase(count: number): string {
    const store = this.store;
    const made = createDatabase(store, { parent: "w", title: `Big ${count}`, sampleRows: 0, undoable: false });
    const db = store.databases.get(made.databaseID)!;
    const keys = keysBetween(count, undefined, undefined);
    store.transact("Seed rows", (tx) => {
      const now = store.now();
      for (let i = 0; i < count; i++) {
        tx.put({ kind: "block", data: { id: crypto.randomUUID().toUpperCase(), type: "page", parent: "d:" + db.id, sk: keys[i]!, text: `Row ${i + 1}`, createdAt: now, updatedAt: now } });
      }
    }, { undoable: false });
    return made.blockID;
  }

  /** BSD-281: Meeting-Blöcke außerhalb des Papierkorbs mit ihrer Seite, neueste zuerst. */
  meetings(): MeetingListItem[] {
    const store = this.store;
    const out: MeetingListItem[] = [];
    for (const b of meetingBlocks(store)) {
      if (isTrashed(store, b.id)) continue;
      const pageID = store.containingPage(b.id);
      if (!pageID) continue;
      const info = b.props?.meeting;
      const at = info?.startedAt ?? b.createdAt;
      const item: MeetingListItem = {
        meetingID: b.id, pageID, title: plainText(b.text) || "Meeting", pageTitle: titleOf(store, pageID) || "Untitled",
        status: info?.status ?? "ready", atMs: at * 1000 + 978_307_200_000,
      };
      if (info?.duration !== undefined) item.duration = info.duration;
      out.push(item);
    }
    return out.sort((a, b) => b.atMs - a.atMs);
  }

  /** Startseite, „e“: die Zeile gilt danach als erledigt (ein gewöhnlicher, rückgängig machbarer Zell-Edit). */
  private completeDue(rowID: string): boolean {
    const db = databaseOfRow(this.store, rowID);
    const done = db && this.f.doneValue(db);
    if (!done) return false;
    setValue(this.store, rowID, done.propertyID, pv(done.kind, done.value));
    return !this.store.isReadOnly;
  }

  private completeDueMany(rowIDs: readonly string[]): { marked: number } {
    const edits = rowIDs.flatMap((rowID) => {
      const db = databaseOfRow(this.store, rowID);
      const done = db && this.f.doneValue(db);
      return done ? [{ rowID, propertyID: done.propertyID, value: pv(done.kind, done.value) }] : [];
    });
    setValues(this.store, edits, "Mark done");
    return { marked: this.store.isReadOnly ? 0 : edits.length };
  }

  private seedDueTasks(overdue = 0): string {
    const store = this.store;
    const made = createDatabase(store, { parent: "w", title: "Due tasks", viewType: "board", sampleRows: 0, undoable: false });
    const db = structuredClone(store.databases.get(made.databaseID)!);
    const status = db.properties.find((p) => p.type === "status")!;
    const date = { id: crypto.randomUUID(), name: "Due", type: "date" };
    db.properties.push(date);
    const [open, , done] = status.options!.map((o) => o.id);
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const sw = (ms: number) => (ms - 978_307_200_000) / 1000;
    const rows: [string, number, boolean, string][] = [
      ["Pay rent", sw(day.getTime()), false, open!],
      ["Call the dentist", sw(day.getTime()), false, done!],
      // Höchstens 23:59: nach 22 Uhr läge „in zwei Stunden“ sonst schon auf morgen.
      ["Ship the release", sw(Math.min(Date.now() + 2 * 3_600_000, new Date(day).setHours(23, 59))), true, open!],
      // „Good morning“-Überblick (11.12.2026): eine überfällige und eine Zeile in drei Tagen (liegen außerhalb des Bogens von heute)
      ["File the tax return", sw(new Date(day.getFullYear(), day.getMonth(), day.getDate() - 3).getTime()), false, open!],
      ["Plan the offsite", sw(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 3).getTime()), false, open!],
    ];
    // Kalender (24.12.2026): viel Überfälliges auf einmal, wie nach einem Import.
    for (let i = 1; i <= overdue; i++) rows.push(["Overdue item " + i, sw(new Date(day.getFullYear(), day.getMonth(), day.getDate() - 3 - i).getTime()), false, open!]);
    const keys = keysBetween(rows.length, undefined, undefined);
    store.transact("Seed due tasks", (tx) => {
      tx.put({ kind: "database", data: db });
      const now = store.now();
      rows.forEach(([text, start, includeTime, option], i) => {
        tx.put({ kind: "block", data: {
          id: crypto.randomUUID().toUpperCase(), type: "page", parent: "d:" + db.id, sk: keys[i]!, text, createdAt: now, updatedAt: now,
          values: { [status.id]: { status: { _0: option } }, [date.id]: { date: { _0: { start, includeTime } } } },
        } });
      });
    }, { undoable: false });
    return made.blockID;
  }

  /** Für Tests: eine Datenbank „Journal“ mit Datum (keine Aufgabenliste) und drei Seiten: heute, morgen 10:00, ein Bereich. */
  private seedDatedPages(): string {
    const store = this.store;
    const made = createDatabase(store, { parent: "w", title: "Journal", viewType: "table", sampleRows: 0, undoable: false });
    const db = structuredClone(store.databases.get(made.databaseID)!);
    db.properties = db.properties.filter((p) => p.type !== "status" && p.type !== "checkbox");
    const date = { id: crypto.randomUUID(), name: "Date", type: "date" };
    db.properties.push(date);
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const sw = (ms: number) => (ms - 978_307_200_000) / 1000;
    const at = (days: number, hours = 0) => sw(new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, hours).getTime());
    const rows: [string, { start: number; includeTime: boolean; end?: number }][] = [
      ["Review of the year", { start: at(0), includeTime: false }],
      ["Podcast recording", { start: at(1, 10), includeTime: true }],
      ["Retreat", { start: at(2), end: at(3), includeTime: false }],
    ];
    const keys = keysBetween(rows.length, undefined, undefined);
    store.transact("Seed dated pages", (tx) => {
      tx.put({ kind: "database", data: db });
      const now = store.now();
      rows.forEach(([text, value], i) => tx.put({ kind: "block", data: {
        id: crypto.randomUUID().toUpperCase(), type: "page", parent: "d:" + db.id, sk: keys[i]!, text, createdAt: now, updatedAt: now,
        values: { [date.id]: { date: { _0: value } } },
      } }));
    }, { undoable: false });
    return made.databaseID;
  }

  // MARK: Änderungen → UI

  private rebuildTracking() {
    this.signatures.clear();
    this.titles.clear();
    // Nur das Gerüst (ADR 0017 Stufe B): Signaturen und Titel gibt es nur für Seiten; ob ein anderer Block umgezogen
    // ist, sagt die Änderung selbst (`StoreChange.moved`).
    for (const b of this.store.skeletonBlocks()) {
      if (hasPageTitle(b)) {
        // Zeilen außerhalb des Papierkorbs haben keine Signatur (structureSignature): kein Eintrag nötig.
        const sig = structureSignature(b);
        if (sig) this.signatures.set(b.id, sig);
        this.titles.set(b.id, titleOf(this.store, b.id));
      }
    }
  }

  private onChange(change: StoreChange) {
    const store = this.store;
    this.indexes?.note(change);
    const moved = change.moved ? new Set(change.moved) : undefined;
    const pull = change.origin === "remote";
    // Je Änderung einzeln sehen, ob sie die Struktur betrifft: eine eigene darf nicht hinter einem Pull warten.
    const pending = this.structureDirty;
    this.structureDirty = false;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind === "block" && !this.objectsDirty) {
        const b = store.blocks.get(id);
        this.objectsDirty = !b || b.parent.startsWith("d:") || ["meeting", "objectLink", "personNote", "pageTemplate"].includes(b.type);
      }
      if (kind === "workspace") this.structureDirty = true;
      else if (kind === "block") this.trackBlock(id, moved?.has(key) === true);
      else if (kind === "database") {
        const owner = store.databases.get(id)?.blockID;
        if (owner) this.trackTitle(owner);
        else for (const [pid] of this.titles) if (store.blocks.get(pid)?.props?.databaseID === id) this.trackTitle(pid);
      }
      for (const [pageID, keys] of this.openPages) {
        // A target may become relevant before its row is in the replica. Refresh once per batch.
        const matches = this.syncedDeps.get(pageID)?.relationSources?.matchDatabases;
        if (matches?.size && kind === "block") {
          const parent = store.blocks.get(id)?.parent;
          if (parent?.startsWith("d:") && matches.has(parent.slice(2))) this.syncedDirty.add(pageID);
        }
        if (!keys.has(key) && !this.belongsTo(key, pageID)) continue;
        this.notePageChange(pageID, key);
        if (this.flatPages.has(pageID)) this.noteShownContents(pageID, kind, id, moved?.has(key) === true);
        // Eine Synced-Kopie ist dazugekommen oder zeigt woandershin: die Replik braucht das Original.
        if (kind === "block" && (store.blocks.get(id)?.props?.syncSource || store.blocks.get(id)?.props?.databaseID)) this.syncedDirty.add(pageID);
        // Eine Relation zeigt (neu) auf eine andere Datenbank: die Replik braucht deren Zeilen. Review 23.11.: nur wenn
        // der geänderte Record jetzt eine Relation enthält – ein neues Ziel kann nur so entstehen (Umbenennen, neue
        // Auswahl-Option usw. gingen sonst bei jeder Änderung den ganzen Teilbaum der Seite durch).
        else if ((kind === "database" || kind === "property") && this.mayAddRelationTarget(kind, id)) this.syncedDirty.add(pageID);
        // BSD-666: eine gezeigte Zeile verweist neu auf eine Zielzeile, die die Replik noch nicht hat.
        else if (kind === "block") this.pullRelationTargets(pageID, id);
      }
    }
    if (this.indexes?.needsPreparation) this.prepareSoon(1000);
    if (this.structureDirty && !pull) this.outlineLane.urgent = true;
    this.structureDirty ||= pending;
    this.chatHost?.noteChange(change);
    // Immer (nicht nur, wenn die Agenten-Ansicht offen war): eine Aufgabe mit einem Agenten als Zuständigem wird ein Lauf.
    this.driveHost?.noteChange(change);
    this.whenFeatures(() => {
      if (this.agents.noteChange(change) && !pull) this.agentsLane.urgent = true;
      this.brain.noteChange(change);
    });
    this.scheduleFlush();
  }

  /** Gliederung samt eigenen Apps: beides kommt zusammen, damit die Leiste beim Laden nicht springt. */
  private outline(): Outline {
    const outline = buildOutline(this.store);
    const apps = listApps(this.store);
    for (const a of apps) this.signatures.set(a.id, structureSignature(this.store.blocks.get(a.id)));
    return apps.length ? { ...outline, apps: apps.map(({ id, name, icon }) => ({ id, name, icon })) } : outline;
  }

  private postOutline() {
    const outline = this.outline();
    this.starred = outline.starred;
    this.opts.post({ type: "outline", outline });
  }

  private trackBlock(id: string, moved: boolean) {
    const store = this.store;
    const b = store.blocks.get(id);
    // Seiten, Zeilen und Inline-Datenbanken (stehen seit BSD-377 in der Seitenleiste: eine in den Papierkorb gelegte
    // blieb dort sonst bis zur nächsten anderen Strukturänderung stehen). Eine gelöschte Zeile hatte keine Signatur –
    // ihr Titel muss trotzdem aus der Tabelle.
    if (hasPageTitle(b) || b?.type === APP_TYPE || this.signatures.has(id) || (!b && this.titles.has(id))) {
      const sig = structureSignature(b);
      if (sig !== (this.signatures.get(id) ?? "")) this.structureDirty = true;
      if (b && (hasPageTitle(b) || b.type === APP_TYPE) && sig) this.signatures.set(id, sig);
      else this.signatures.delete(id);
      // Zeilen haben keine Signatur; als Favorit steht eine aber in der Leiste: ihr Symbol und ihr Eintreffen zählen.
      if (b && !sig && this.store.workspace.favorites.includes(id) && (!this.starred?.[id] || this.starred[id]!.icon !== iconText(b))) this.structureDirty = true;
      this.trackTitle(id);
    } else if (this.structureDirty) {
      // schon vermerkt: nicht noch je Block nach Kindern fragen
    } else if ((b && moved) || (!b && store.children("b:" + id).length > 0)) {
      // ein Toggle o. Ä. mit Seiten darin ist umgezogen oder verschwunden
      this.structureDirty = true;
    }
  }

  private trackTitle(id: string) {
    const b = this.store.blocks.get(id);
    const t = b && hasPageTitle(b) ? titleOf(this.store, id) : "";
    if ((this.titles.get(id) ?? "") === t) return;
    if (t) this.titles.set(id, t);
    else this.titles.delete(id);
    this.titleDelta.set(id, t);
  }

  private scheduleFlush() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => this.flush());
  }

  /** Gesammelte Änderungen schicken: Struktur nur wenn nötig, Titel nur die geänderten. */
  flush() {
    this.flushQueued = false;
    if (!this.ws) return;
    if (this.structureDirty && this.outlineLane.open()) {
      this.structureDirty = false;
      this.postOutline();
    }
    if (this.titleDelta.size) {
      // Steht eine gelöschte Seite noch in der letzten Gliederung, geht ihr Titel erst mit der nächsten (sonst „Untitled“).
      const wait = this.structureDirty ? [...this.titleDelta].filter(([id, t]) => !t && !this.store.blocks.has(id)) : [];
      for (const [id] of wait) this.titleDelta.delete(id);
      if (this.titleDelta.size) this.opts.post({ type: "titles", titles: Object.fromEntries(this.titleDelta), full: false });
      this.titleDelta = new Map(wait);
    }
    if (this.objectsDirty) {
      this.objectsDirty = false;
      this.opts.post({ type: "objects" });
    }
    for (const pageID of this.syncedDirty) this.refreshSyncedDeps(pageID);
    this.syncedDirty.clear();
    for (const [pageID, d] of this.pageDelta) {
      this.opts.post({ type: "pageChanges", pageID, upserts: [...d.upserts.values()], deletions: [...d.deletions], waiting: this.textWaits(pageID), ...(d.corrected ? { corrected: [...d.corrected] } : {}) });
    }
    this.pageDelta.clear();
    const chats = this.chatHost?.takeList();
    if (chats) this.opts.post({ type: "chats", chats });
    const agents = this.agentHost?.needsSnapshot && this.agentsLane.open() ? this.agentHost.takeSnapshot() : undefined;
    if (agents) this.opts.post({ type: "agents", snapshot: agents });
    const drive = this.driveHost?.takeSnapshot();
    if (drive) this.opts.post({ type: "drive", snapshot: drive });
    this.postStatus();
  }

  // MARK: Offene Seiten (Repliken im Hauptthread)

  private textWaits(pageID: string): boolean {
    return this.sync?.textArriving(pageID) === true;
  }

  /** Den offenen Seiten sagen, ob ihr Text noch aussteht, auch wenn sich kein Record ändert. */
  private tellWaiting() {
    for (const pageID of this.openPages.keys()) this.deltaOf(pageID);
    this.scheduleFlush();
  }

  private belongsTo(key: RecordKeyString, pageID: string): boolean {
    const store = this.store;
    let { kind, id } = parseKey(key);
    // BSD-30: eine Property gehört dorthin, wo ihre Datenbank hingehört
    if (kind === "property") {
      const p = store.properties.get(id);
      if (!p) return false;
      kind = "database";
      id = p.databaseID;
    }
    const deps = this.syncedDeps.get(pageID);
    // BSD-212: verknüpfte Datenbanken (Record und Zeilen samt Inhalt).
    if (deps?.databases.size) {
      if (kind === "database" && deps.databases.has(id)) return true;
      if (kind === "block" && dbops.enclosingDatabases(store, id).some((d) => deps.databases.has(d))) return true;
    }
    // Ziel-Datenbanken von Relationen: Record und die verknüpften Zeilen (ohne deren Inhalt, BSD-666).
    if (deps?.related.size) {
      if (kind === "database" && deps.related.has(id)) return true;
      if (kind === "block" && deps.relatedRows.has(id)) return true;
    }
    let blockID: string | undefined;
    if (kind === "block") blockID = id;
    else if (kind === "database") blockID = store.databases.get(id)?.blockID;
    else if (kind === "view") blockID = store.views.get(id)?.blockID;
    if (!blockID) return false;
    // Was in einer Zeile steht, deren Inhalt die Replik nicht hat, bekommt sie auch nicht in Teilen.
    if (blockID === pageID || (isDescendant(store, blockID, pageID) && !(kind === "block" && this.hiddenRow(pageID, blockID)))) return true;
    if (!deps) return false;
    if (deps.roots.has(blockID)) return true;
    if (kind === "block" && deps.ancestors.has(blockID)) return true;
    for (const root of deps.roots) if (isDescendant(store, blockID, root)) return true;
    return false;
  }

  /** Records für die Replik: die Blöcke `ids` samt eigenen Datenbanken und Ansichten. */
  private recordsFor(ids: readonly string[]): WireRecord[] {
    const store = this.store;
    const out: WireRecord[] = [];
    const blockSet = new Set(ids);
    for (const id of ids) {
      const b = store.blocks.get(id);
      if (!b) continue;
      out.push({ kind: "block", data: b });
      const db = b.props?.databaseID;
      if (db && store.databases.get(db)?.blockID === id) for (const r of store.databaseRecords(db)) out.push(r);
    }
    for (const v of store.views.values()) if (blockSet.has(v.blockID)) out.push({ kind: "view", data: v });
    return out;
  }

  /** Records der Synced-Originale (samt Inhalt) und ihrer Vorfahren (nur die Blöcke selbst). */
  private syncedRecords(roots: Iterable<string>, ancestors: Iterable<string>): WireRecord[] {
    const store = this.store;
    const ids: string[] = [];
    for (const r of roots) ids.push(r, ...subtree(store, r));
    const out = this.recordsFor(ids);
    for (const a of ancestors) {
      const b = store.blocks.get(a);
      if (b) out.push({ kind: "block", data: b });
    }
    return out;
  }

  /** Nach einer Änderung an Synced-Kopien: neu dazugekommene Originale an die Replik schicken (es wird nur mehr, nie weniger). */
  private refreshSyncedDeps(pageID: string) {
    const keys = this.openPages.get(pageID);
    const deps = this.syncedDeps.get(pageID);
    if (!keys || !deps) return;
    const store = this.store;
    // Auch Kopien in schon mitgeführten Originalen zählen (verschachtelt). Der Teilbaum der Seite einmal für beide.
    const own = this.ownBlocks(pageID, this.flatPages.get(pageID));
    const next = syncedDependencies(store, pageID, (id) => (id === pageID ? own : subtree(store, id)));
    const newRoots = [...next.roots].filter((r) => !deps.roots.has(r));
    const newAncestors = [...next.ancestors].filter((a) => !deps.ancestors.has(a));
    const newDatabases = [...this.linkedOf(pageID, next.roots, own)].filter((d) => !deps.databases.has(d));
    for (const d of newDatabases) deps.databases.add(d);
    const rel = this.relatedOf(pageID, next.roots, deps.databases, own);
    deps.relationSources = rel.sources;
    const newRelated = [...rel.databases].filter((d) => !deps.related.has(d));
    const newRows = [...rel.rows].filter((r) => !deps.relatedRows.has(r));
    if (newRoots.length === 0 && newAncestors.length === 0 && newDatabases.length === 0 && newRelated.length === 0 && newRows.length === 0) return;
    for (const r of newRoots) deps.roots.add(r);
    for (const a of newAncestors) deps.ancestors.add(a);
    for (const d of newRelated) deps.related.add(d);
    for (const r of newRows) deps.relatedRows.add(r);
    const records = [...this.syncedRecords(newRoots, newAncestors), ...this.databaseRecords(newDatabases), ...this.relatedRecords(newRelated, newRows)];
    for (const r of records) keys.add(recordKey(r));
    if (records.length) this.opts.post({ type: "pageChanges", pageID, upserts: records, deletions: [] });
  }

  /** BSD-212: Datenbanken, die die Seite (samt Synced-Originalen) nur verknüpft zeigt. `own`: Teilbaum der Seite, falls schon da. */
  private linkedOf(pageID: string, roots: Iterable<string>, own: readonly string[] = subtree(this.store, pageID)): Set<string> {
    const store = this.store;
    function* ids(): Generator<string> {
      yield pageID;
      yield* own;
      for (const r of roots) {
        yield r;
        yield* subtree(store, r);
      }
    }
    return dbops.linkedDatabases(store, ids());
  }

  /**
   * Ziel-Datenbanken der Relationen aller Datenbanken, die die Seite zeigt (eigene, verknüpfte, bei einer Zeilenseite
   * die der Zeile) – soweit die Replik sie nicht ohnehin ganz führt. Eine Stufe: was die Zellen und Rollups brauchen.
   * BSD-666: `rows` sind nur die Zielzeilen, auf die die gezeigten Zeilen (`sources`) verweisen – nicht die ganze
   * Ziel-Datenbank (eine Relation auf 100 000 Zeilen brachte sonst bei jedem Öffnen alle in den Hauptthread).
   */
  private relatedOf(pageID: string, roots: Iterable<string>, linked: ReadonlySet<string>, own: readonly string[] = subtree(this.store, pageID)): RelatedSet {
    const store = this.store;
    const full = new Set<string>(linked);
    const shown = new Set<string>(linked);
    const see = (id: string) => {
      const db = store.blocks.get(id)?.props?.databaseID;
      if (typeof db !== "string" || !store.databases.has(db)) return;
      shown.add(db);
      if (store.databases.get(db)!.blockID === id) full.add(db);
    };
    see(pageID);
    for (const id of own) see(id);
    for (const r of roots) { see(r); for (const id of subtree(store, r)) see(id); }
    for (const d of dbops.enclosingDatabases(store, pageID)) shown.add(d);
    const out = new Set<string>();
    for (const d of shown) {
      for (const p of store.databases.get(d)?.properties ?? []) {
        const t = p.type === "relation" ? p.relation?.databaseID : undefined;
        if (t !== undefined && !full.has(t) && store.databases.has(t)) out.add(t);
      }
    }
    // Zeilen, deren Relationswerte zählen: alle Zeilen ganz geführter Datenbanken, dazu die Zeilenkette der Seite
    // (Zeilenseite, Seite in einer Zeile).
    const sources = { full, chain: new Set<string>(), matchDatabases: new Set<string>() };
    for (let cur = store.blocks.get(pageID), n = 0; cur && n < 10_000; n++) {
      const p = cur.parent;
      if (p.startsWith("d:")) sources.chain.add(cur.id);
      const next = p.startsWith("b:") ? p.slice(2) : p.startsWith("d:") ? store.databases.get(p.slice(2))?.blockID : undefined;
      cur = next === undefined ? undefined : store.blocks.get(next);
    }
    const rows = new Set<string>();
    if (out.size) {
      for (const d of shown) {
        if (!this.relationProps(d, out).length) continue;
        if (full.has(d)) for (const id of store.children("d:" + d)) this.collectTargets(id, out, rows);
        const db = store.databases.get(d);
        if (!db) continue;
        for (const p of db.properties) {
          const rule = rowMatch(p);
          const target = p.relation && store.databases.get(p.relation.databaseID);
          if (!rule || !target || !out.has(target.id)) continue;
          sources.matchDatabases.add(db.id);
          sources.matchDatabases.add(target.id);
          if (isTrashed(store, target.blockID)) continue;
          const lookup = buildRowMatcher(store, db, target, rule);
          // Two candidates suffice to preserve ambiguity in the partial replica.
          for (const id of full.has(d) ? store.children("d:" + d) : sources.chain) {
            const row = store.blocks.get(id);
            if (!row || row.parent !== "d:" + d || row.values?.[p.id] !== undefined) continue;
            for (const candidate of lookup(row)) rows.add(candidate);
          }
        }
      }
      for (const id of sources.chain) this.collectTargets(id, out, rows);
    }
    return { databases: out, rows, sources };
  }

  /** Relations-Properties der Datenbank `databaseID`, die auf eine der Datenbanken in `targets` zeigen. */
  private relationProps(databaseID: string, targets: ReadonlySet<string>): { id: string; target: string }[] {
    const out: { id: string; target: string }[] = [];
    for (const p of this.store.databases.get(databaseID)?.properties ?? []) {
      const t = p.type === "relation" ? p.relation?.databaseID : undefined;
      if (t !== undefined && targets.has(t)) out.push({ id: p.id, target: t });
    }
    return out;
  }

  /** Zielzeilen (in `targets`), auf die die Zeile `rowID` über Relationen verweist, nach `into`. */
  private collectTargets(rowID: string, targets: ReadonlySet<string>, into: Set<string>, skip?: ReadonlySet<string>): string[] {
    const store = this.store;
    const row = store.blocks.get(rowID);
    const values = row?.values;
    if (!row || !values || !row.parent.startsWith("d:")) return [];
    const added: string[] = [];
    for (const { id, target } of this.relationProps(row.parent.slice(2), targets)) {
      const inner = (values[id] as { relation?: { _0?: unknown } } | undefined)?.relation?._0;
      if (!Array.isArray(inner)) continue;
      for (const t of inner) {
        if (typeof t !== "string" || into.has(t) || skip?.has(t)) continue;
        if (store.blocks.get(t)?.parent !== "d:" + target) continue;
        into.add(t);
        added.push(t);
      }
    }
    return added;
  }

  /**
   * BSD-666: Eine gezeigte Zeile hat (neu) auf Zielzeilen verwiesen, die die Replik noch nicht hat: nachholen. Läuft je
   * geänderter Zeile, nicht über den Teilbaum der Seite.
   */
  private pullRelationTargets(pageID: string, rowID: string) {
    const deps = this.syncedDeps.get(pageID);
    if (!deps?.related.size || !deps.relationSources) return;
    const parent = this.store.blocks.get(rowID)?.parent;
    if (!parent?.startsWith("d:")) return;
    if (!deps.relationSources.full.has(parent.slice(2)) && !deps.relationSources.chain.has(rowID)) return;
    const added = this.collectTargets(rowID, deps.related, new Set(), deps.relatedRows);
    for (const t of added) {
      deps.relatedRows.add(t);
      this.notePageChange(pageID, recordKey({ kind: "block", data: this.store.blocks.get(t)! }));
    }
  }

  /** Kann diese Änderung an einer Datenbank oder Property ein neues Relationsziel bringen? (Gelöschtes nie: es wird nur mehr.) */
  private mayAddRelationTarget(kind: "database" | "property", id: string): boolean {
    if (kind === "property") return this.store.properties.get(id)?.schema.type === "relation";
    return this.store.databases.get(id)?.properties.some((p) => p.type === "relation") === true;
  }

  /**
   * Die Besitzer-Seite einer Datenbank und ihre Vorfahren (nur die Blöcke selbst). Ohne sie hält die Replik die Zeilen
   * für gelöscht (`isTrashed` endet an der ersten fehlenden Stufe) und zeigt Relationen auf sie nicht an.
   */
  private ownerChain(databaseID: string): WireRecord[] {
    const store = this.store;
    const out: WireRecord[] = [];
    let cur = store.blocks.get(store.databases.get(databaseID)?.blockID ?? "");
    for (let n = 0; cur && n < 1000; n++) {
      out.push({ kind: "block", data: cur });
      const p = cur.parent;
      const next = p.startsWith("b:") ? p.slice(2) : p.startsWith("d:") ? store.databases.get(p.slice(2))?.blockID : undefined;
      if (next === undefined) break;
      // eine Datenbank dazwischen (Zeilenseite): ihr Record gehört zur Kette
      if (p.startsWith("d:")) for (const r of store.databaseRecords(p.slice(2))) out.push(r);
      cur = store.blocks.get(next);
    }
    return out;
  }

  /**
   * Für Relationsziele: Datenbank-Records und Besitzer-Seite (Titel) der Datenbanken `databaseIDs`, dazu die Zeilen
   * `rowIDs` selbst – ohne deren Inhalt (BSD-666: nur verknüpfte, nicht die ganze Ziel-Datenbank).
   */
  private relatedRecords(databaseIDs: Iterable<string>, rowIDs: Iterable<string>): WireRecord[] {
    const store = this.store;
    const out: WireRecord[] = [];
    for (const d of databaseIDs) {
      if (!store.databases.has(d)) continue;
      for (const r of store.databaseRecords(d)) out.push(r);
      for (const r of this.ownerChain(d)) out.push(r);
    }
    for (const id of rowIDs) {
      const row = store.blocks.get(id);
      if (row) out.push({ kind: "block", data: row });
    }
    return out;
  }

  /**
   * BSD-666: Auswahl im Relations-Picker. Zeilen der Ziel-Datenbank (ohne Vorlagen und `exclude`), deren Titel `query`
   * enthält; sie kommen samt Record in die Replik von `pageID` (Auswählen schreibt dort, two-way auch in die Zielzeile)
   * und bleiben dort, solange die Seite offen ist. `limit` 0: nur der Datenbank-Record (neues Relationsziel).
   */
  relationCandidates(pageID: string, databaseID: string, query: string, limit = 50, exclude: readonly string[] = []): RelationCandidates {
    const store = this.store;
    const keys = this.openPages.get(pageID);
    const deps = this.syncedDeps.get(pageID);
    if (!keys || !deps || !store.databases.has(databaseID)) return { found: false, ids: [], records: [] };
    const q = query.trim().toLocaleLowerCase();
    const skip = new Set(exclude);
    const ids: string[] = [];
    const records: WireRecord[] = [];
    // Ganz geführte Datenbanken (eigene, verknüpfte) hat die Replik schon; sonst gehört das Ziel zu `related`.
    const known = deps.databases.has(databaseID) || keys.has(recordKey({ kind: "database", data: store.databases.get(databaseID)! }));
    if (!known) deps.related.add(databaseID);
    if (!known || deps.related.has(databaseID)) for (const r of this.relatedRecords([databaseID], [])) { keys.add(recordKey(r)); records.push(r); }
    if (limit > 0) for (const id of store.children("d:" + databaseID)) {
      const row = store.blocks.get(id);
      if (!row || row.trashedAt !== undefined || row.props?.isTemplate || skip.has(id)) continue;
      if (q && !titleOf(store, id).toLocaleLowerCase().includes(q)) continue;
      ids.push(id);
      const key = recordKey({ kind: "block", data: row });
      if (!keys.has(key)) {
        keys.add(key);
        deps.relatedRows.add(id);
      }
      // Immer mitschicken: `keys` gilt für alle Fenster zusammen, dieses kann die Zeile noch nicht haben.
      records.push({ kind: "block", data: row });
      if (ids.length >= limit) break;
    }
    return { found: true, ids, records };
  }

  /** Datenbank-Records samt Zeilen (mit Inhalt) für verknüpfte Ansichten. */
  private databaseRecords(databaseIDs: Iterable<string>): WireRecord[] {
    const store = this.store;
    const out: WireRecord[] = [];
    for (const d of databaseIDs) {
      if (!store.databases.has(d)) continue;
      for (const r of store.databaseRecords(d)) out.push(r);
      for (const r of this.ownerChain(d)) out.push(r);
      const ids: string[] = [];
      for (const row of store.children("d:" + d)) ids.push(row, ...subtree(store, row));
      for (const r of this.recordsFor(ids)) out.push(r);
    }
    return out;
  }

  /** „Linked view of database“ auf einer offenen Seite: die Datenbank vorab in die Replik holen. */
  includeDatabase(pageID: string, databaseID: string): SyncedRecords {
    const keys = this.openPages.get(pageID);
    const deps = this.syncedDeps.get(pageID);
    if (!keys || !deps || !this.store.databases.has(databaseID)) return { found: false, records: [] };
    if (deps.databases.has(databaseID)) return { found: true, records: [] };
    deps.databases.add(databaseID);
    const records = this.databaseRecords([databaseID]);
    for (const r of records) keys.add(recordKey(r));
    // ihre Relationsziele kommen mit dem nächsten Schub nach
    this.syncedDirty.add(pageID);
    this.scheduleFlush();
    return { found: true, records };
  }

  /** Alle Datenbanken (ohne Papierkorb) für die Auswahl „Linked view of database“, nach Titel gefiltert. */
  listDatabases(query: string, limit = 20): DatabaseInfo[] {
    const store = this.store;
    const q = query.trim().toLowerCase();
    const out: DatabaseInfo[] = [];
    for (const db of store.databases.values()) {
      const owner = store.blocks.get(db.blockID);
      if (!owner || isTrashed(store, db.blockID)) continue;
      const title = plainText(db.title) || "Untitled";
      if (q && !title.toLowerCase().includes(q)) continue;
      const info: DatabaseInfo = { id: db.id, title, inline: owner.type === "databaseInline" };
      const path = pageAncestors(store, db.blockID).map((id) => titleOf(store, id)).join(" / ");
      if (path) info.path = path;
      out.push(info);
    }
    out.sort((a, b) => a.title.localeCompare(b.title));
    return out.slice(0, limit);
  }

  /** „Paste synced block“ auf einer Seite, die das Original noch nicht kennt: Original in die Replik aufnehmen. */
  includeSynced(pageID: string, source: string): SyncedRecords {
    const store = this.store;
    const original = syncedOriginal(store, source);
    const keys = this.openPages.get(pageID);
    const deps = this.syncedDeps.get(pageID);
    if (!original || !store.blocks.has(original) || !keys || !deps) return { found: false, records: [] };
    const hidden = this.hiddenRow(pageID, original) ?? this.hiddenRow(pageID, source);
    if (hidden) return { found: true, records: this.rowContents(pageID, [hidden]) };
    if (original === pageID || isDescendant(store, original, pageID)) return { found: true, records: [] };
    const ancestors: string[] = [];
    for (let cur = store.blocks.get(original), n = 0; cur && n < 1000; n++) {
      const p = cur.parent;
      const next = p.startsWith("b:") ? p.slice(2) : p.startsWith("d:") ? store.databases.get(p.slice(2))?.blockID : undefined;
      if (!next || next === pageID) break;
      ancestors.push(next);
      cur = store.blocks.get(next);
    }
    deps.roots.add(original);
    for (const a of ancestors) deps.ancestors.add(a);
    const records = this.syncedRecords([original], ancestors);
    // Die Kopie, die `source` war, liegt ggf. selbst auf einer fremden Seite: ihr Record gehört dazu.
    const src = store.blocks.get(source);
    if (src && source !== original) records.push({ kind: "block", data: src });
    for (const r of records) keys.add(recordKey(r));
    return { found: true, records };
  }

  /** Was `flush` den Fenstern zu dieser Seite schickt. */
  private deltaOf(pageID: string) {
    let d = this.pageDelta.get(pageID);
    if (!d) this.pageDelta.set(pageID, (d = { upserts: new Map(), deletions: new Set() }));
    return d;
  }

  private notePageChange(pageID: string, key: RecordKeyString, corrected = false) {
    const keys = this.openPages.get(pageID)!;
    const d = this.deltaOf(pageID);
    const r = this.store.record(key);
    if (r) {
      keys.add(key);
      d.upserts.set(key, r);
      d.deletions.delete(key);
    } else {
      keys.delete(key);
      d.upserts.delete(key);
      d.deletions.add(key);
    }
    if (corrected) (d.corrected ??= new Set()).add(key);
  }

  /** Die eigene Datenbank, wenn `pageID` eine Datenbankseite ist, deren Ansichten vom Inhalt der Zeilen nichts zeigen. */
  private flatDatabase(pageID: string): string | undefined {
    const store = this.store;
    const page = store.blocks.get(pageID);
    const db = page?.type === "databasePage" ? page.props?.databaseID : undefined;
    if (!db || store.databases.get(db)?.blockID !== pageID) return undefined;
    for (const v of store.views.values()) if ((v.databaseID === db || v.blockID === pageID) && showsRowContents(v)) return undefined;
    return db;
  }

  /**
   * Teilbaum einer offenen Seite, wie ihre Replik ihn führt. Mit `filled` kommen nur diese Zeilen mit Inhalt: Sonst
   * brächte eine Datenbank mit
   * 5 000 Zeilen zu je 20 Absätzen bei jedem Öffnen 100 000 Records in den Hauptthread. Vorlagen kommen ganz (eine neue
   * Zeile kopiert sie). Später geänderter Inhalt kommt wie bisher als `pageChanges`; wer alles braucht, fragt `rowContents`.
   */
  private ownBlocks(pageID: string, filled: Set<string> | undefined): string[] {
    const store = this.store;
    const db = filled ? store.blocks.get(pageID)?.props?.databaseID : undefined;
    if (!db) return subtree(store, pageID);
    const out = subtree(store, pageID, false);
    for (const id of store.children("d:" + db)) {
      out.push(id);
      if (!filled!.has(id) && comesEmpty(store.blocks.get(id))) continue;
      filled!.add(id);
      for (const x of subtree(store, id)) out.push(x);
    }
    return out;
  }

  /** Die Zeile, in der `id` steht, wenn die Replik von `pageID` deren Inhalt nicht hat. Sie hat ihn ganz oder gar nicht. */
  private hiddenRow(pageID: string, id: string): string | undefined {
    const filled = this.flatPages.get(pageID);
    const db = filled && this.store.blocks.get(pageID)?.props?.databaseID;
    if (!db) return undefined;
    let at = this.store.blocks.get(id);
    for (let n = 0; at && n < 1000; n++) {
      const { parent } = at;
      if (parent === "d:" + db) return at.id === id || filled.has(at.id) || !comesEmpty(at) ? undefined : at.id;
      const up: string | undefined = parent.startsWith("b:") ? parent.slice(2) : parent.startsWith("d:") ? this.store.databases.get(parent.slice(2))?.blockID : undefined;
      at = up === undefined ? undefined : this.store.blocks.get(up);
    }
    return undefined;
  }

  /** Der Replik alles in der Zeile `row` schicken, samt dem, was darin von anderen Seiten gezeigt wird. */
  private fillRow(pageID: string, row: string) {
    this.flatPages.get(pageID)?.add(row);
    for (const r of this.recordsFor(subtree(this.store, row))) this.notePageChange(pageID, recordKey(r));
    this.syncedDirty.add(pageID);
  }

  /**
   * Die Replik braucht Inhalt, den sie noch nicht hat: Eine Ansicht zeigt ihn jetzt, eine Zeile ist Vorlage geworden,
   * oder ein Block ist aus einer Zeile ohne Inhalt herausgezogen (die Änderung nennt nur ihn, nicht was in ihm steht).
   */
  private noteShownContents(pageID: string, kind: string, id: string, moved: boolean) {
    const store = this.store;
    let ids: string[] = [];
    if (kind === "block") {
      if (!store.blocks.has(id)) { this.flatPages.get(pageID)?.delete(id); return; }
      // In eine Zeile gezogen, von der die Replik sonst nichts hat: Dann bekommt sie die ganze.
      const row = moved ? this.hiddenRow(pageID, id) : undefined;
      if (row) { this.fillRow(pageID, row); return; }
    }
    if (kind === "view" && this.flatDatabase(pageID) === undefined) {
      this.flatPages.delete(pageID);
      this.syncedDirty.add(pageID);
      ids = subtree(store, pageID);
    } else if (kind === "block" && (store.blocks.get(id)?.props?.isTemplate || (moved && store.blocks.get(id)?.parent.startsWith("b:")))) {
      ids = subtree(store, id);
      if (store.blocks.get(id)?.props?.isTemplate) this.flatPages.get(pageID)?.add(id);
      if (ids.some((x) => { const p = store.blocks.get(x)?.props; return p?.syncSource || p?.databaseID; })) this.syncedDirty.add(pageID);
    }
    if (ids.length) for (const r of this.recordsFor(ids)) this.notePageChange(pageID, recordKey(r));
  }

  /** Alles in den Zeilen `ids` (ohne die Zeilen selbst) für eine Replik, die sie ohne Inhalt führt. */
  rowContents(pageID: string, ids: readonly string[]): WireRecord[] {
    const keys = this.openPages.get(pageID);
    if (!keys) throw new Error("page not open");
    const inside: string[] = [];
    for (const row of ids) for (const id of subtree(this.store, row)) inside.push(id);
    const filled = this.flatPages.get(pageID);
    for (const row of ids) filled?.add(row);
    // Synced-Originale und verknüpfte Datenbanken darin gehören dazu; sie gehen vor der Antwort hinaus.
    if (filled && inside.some((id) => { const p = this.store.blocks.get(id)?.props; return p?.syncSource || p?.databaseID; })) this.refreshSyncedDeps(pageID);
    const records = this.recordsFor(inside);
    for (const r of records) keys.add(recordKey(r));
    return records;
  }

  /** Records einer Seite für die Replik im Hauptthread; danach kommen Änderungen als `pageChanges`. */
  openPage(pageID: string, wantsFlat = false) {
    const store = this.store;
    const records: WireRecord[] = [{ kind: "workspace", data: store.workspace }];
    const keys = new Set<RecordKeyString>();
    const page = store.blocks.get(pageID);
    const before = this.openPages.get(pageID);
    const filled = new Set<string>();
    let flat = false;
    const deps: PageDeps = { roots: new Set<string>(), ancestors: new Set<string>(), databases: new Set<string>(), related: new Set<string>(), relatedRows: new Set<string>() };
    if (page) {
      // Den Teilbaum einmal gehen (vorher dreimal je Öffnen: Records, Synced-Originale, verknüpfte Datenbanken –
      // bei einer Datenbank mit 100 000 Zeilen je ~80 ms).
      // Nur für ein einzelnes Fenster: Was eine Replik schon hat, steht hier je Seite, nicht je Tab. Kommt ein zweiter
      // dazu, bekommt er alles, und der erste den Rest nachgereicht.
      flat = wantsFlat && !before && this.flatDatabase(pageID) !== undefined;
      const own = this.ownBlocks(pageID, flat ? filled : undefined);
      for (const r of this.recordsFor([pageID, ...own])) records.push(r);
      // Synced-Kopien zeigen den Inhalt eines Originals, das auf einer anderen Seite liegen kann.
      const d = syncedDependencies(store, pageID, (id) => (id === pageID ? own : subtree(store, id)));
      deps.roots = d.roots;
      deps.ancestors = d.ancestors;
      for (const r of this.syncedRecords(d.roots, d.ancestors)) records.push(r);
      deps.databases = this.linkedOf(pageID, d.roots, own);
      for (const r of this.databaseRecords(deps.databases)) records.push(r);
      const rel = this.relatedOf(pageID, d.roots, deps.databases, own);
      deps.related = rel.databases;
      deps.relatedRows = rel.rows;
      deps.relationSources = rel.sources;
      for (const r of this.relatedRecords(rel.databases, rel.rows)) records.push(r);
      for (const r of records) if (r.kind !== "workspace") keys.add(recordKey(r));
    }
    // Ein anderer Tab kann schon mehr davon haben (nachgeholter Inhalt): dessen Löschungen weiter melden.
    if (before) for (const k of before) keys.add(k);
    const held = this.syncedDeps.get(pageID);
    if (held) for (const kind of ["roots", "ancestors", "databases", "related", "relatedRows"] as const) for (const id of held[kind]) deps[kind].add(id);
    const partly = this.flatPages.delete(pageID);
    if (flat) this.flatPages.set(pageID, filled);
    this.openPages.set(pageID, keys);
    if (partly && before) {
      for (const r of records) if (!before.has(recordKey(r))) this.notePageChange(pageID, recordKey(r));
      this.scheduleFlush();
    }
    this.syncedDeps.set(pageID, deps);
    this.history?.pageOpenedLater(pageID);
    return { pageID, node: store.clock.node, records, propertyRecords: store.propertyRecords, ...(flat ? { flat } : {}), waiting: this.textWaits(pageID) };
  }

  // MARK: Seiten-Angaben, Seitensuche und Backlinks (Erwähnungen im Editor)

  private pageInfo(id: string): PageInfo | null {
    const store = this.store;
    const b = store.blocks.get(id);
    if (!b || !isPageLike(b)) return null;
    const info: PageInfo = {
      id, title: titleOf(store, id), trashed: isTrashed(store, id),
      kind: b.type === "databasePage" ? "database" : b.parent.startsWith("d:") ? "row" : "page",
    };
    const icon = iconText(b);
    if (icon) info.icon = icon;
    return info;
  }

  pageInfos(ids: readonly string[]): Record<string, PageInfo | null> {
    const out: Record<string, PageInfo | null> = {};
    for (const id of ids) out[id] = this.pageInfo(id);
    return out;
  }

  /** Seitensuche nur über Titel (das @-Menü sucht Seiten, nicht Inhalte). */
  findPages(query: string, limit = 8): PageInfo[] {
    const store = this.store;
    if (!query.trim()) return [];
    const found = (store.isPartial ? this.searchParts().titles() : this.searchIndex()).run(query, { limit, filters: { titleOnly: true } }) ?? [];
    const out: PageInfo[] = [];
    for (const h of found) {
      const info = this.pageInfo(h.pageID);
      if (!info || info.trashed || this.isRelationRow(h.pageID)) continue;
      const path = this.f.placeOf(store, h.pageID).join(" / ");
      if (path) info.path = path;
      out.push(info);
    }
    return out;
  }

  /**
   * Verweise, offene Kästchen (BSD-686) und Meetings: ein gemeinsamer Durchlauf über alle Blöcke (mit Fast start in der
   * Datei, ohne den Workspace zu laden, ADR 0017 Stufe B), danach mit den Änderungen nachgeführt. Wer einen dieser
   * Stände braucht, wartet zuerst in Stücken darauf; ohne das liest der erste Zugriff den Rest in einem Zug.
   */
  private scans(): Work<void> {
    // Verweise und Meetings gehen auch, wenn der Teil mit den Kästchen nicht geladen werden konnte.
    return prepareScans(this.store, this.features ? [heldLinks, this.features.heldTodos, heldMeetings] : [heldLinks, heldMeetings]);
  }

  private *afterScans<T>(then: () => T): Work<T> {
    yield* this.scans();
    return then();
  }

  private linkIndex(): LinkIndex {
    return heldLinks(this.store)?.index ?? LinkIndex.fromStore(this.store);
  }

  backlinks(pageID: string): PageInfo[] {
    return this.linkIndex().backlinks(this.store, pageID).map((id) => this.pageInfo(id)).filter((p): p is PageInfo => p !== null);
  }

  /**
   * Objekt-Vertrag, Etappe 4 (12.12.2026): alle Kanten eines Dings aus der Fachlogik (`domain.relationsOf`: Records,
   * Relationen, Erwähnungen). Ein Ding steht einmal da, auch wenn es mehrfach verbunden ist (erste Kante gewinnt).
   */
  connected(id: string): ConnectedItem[] {
    const store = this.store;
    const { domain } = this.f;
    const ref = domain.objectRefOf(store, id);
    const kind = (t: domain.ObjectType) => (t === "row" ? "page" : t === "request" || t === "comment" ? "" : t);
    if (!ref) {
      // Abnahme G-3 (BSD-685): Ein Mail-Gespräch ist kein Record im Workspace (undurchsichtige Kennung), seine Liste
      // blieb deshalb immer leer. Wer es erwähnt (`based://mail/<id>`), steht jetzt auch dort unter „Connected“.
      const mentions = this.linkIndex().backlinks(store, id).flatMap((from): ConnectedItem[] => {
        const f = domain.objectRefOf(store, from);
        const type = f ? kind(f.type) : "";
        return f && type ? [{ direction: "in", kind: "reference", label: "mention", type, id: f.id, title: domain.objectTitle(store, f) || "Untitled" }] : [];
      });
      // Abnahme D4: von Hand Verbundenes (der Server legt die Verbindung an, mail/tasks.ts) steht auch am Gespräch selbst.
      const linked = !id.startsWith("mail:") ? [] : domain.objectLinks(store).flatMap((l): ConnectedItem[] => {
        const other = l.data.a.id === id ? l.data.b : l.data.b.id === id ? l.data.a : undefined;
        const f = other && domain.objectRefOf(store, other.id);
        const type = f ? kind(f.type) : "";
        return f && type ? [{ direction: "out", kind: "reference", label: "linked", linked: true, type, id: f.id, title: domain.objectTitle(store, f) || "Untitled" }] : [];
      });
      return [...linked, ...mentions.filter(m => !linked.some(l => l.id === m.id))];
    }
    if (!this.relations) { this.relations = new domain.RelationIndex(store); this.relations.attach(); }
    const c = domain.relationsOf(this.relations, ref, { links: this.linkIndex() });
    const out: ConnectedItem[] = [];
    const byID = new Map<string, ConnectedItem>();
    for (const [direction, list] of [["out", c.outgoing], ["in", c.incoming]] as const) {
      for (const r of list) {
        const other = direction === "out" ? r.to : r.from;
        const type = r.postID && other.type === "request" ? "request" : kind(other.type);
        if (!type || other.id === id) continue;
        let item = byID.get(other.id);
        if (!item) {
          item = { direction, kind: r.kind, label: r.label, type, id: other.id, title: domain.objectTitle(store, other) || "Untitled" };
          byID.set(other.id, item);
          out.push(item);
        }
        if (r.label === "linked") item.linked = true;
        if (r.postID) (item.posts ??= []).push({ from: r.from, to: r.to, postID: r.postID, ...(r.ordinal ? { ordinal: r.ordinal } : {}) });
      }
    }
    return out;
  }

  /**
   * Bearbeitungen, die gerade nicht gespeichert werden können (Platte voll, Datei gesperrt). Sie bleiben ohne Antwort:
   * Der getippte Text zählt damit weiter als ungespeichert (Nachfrage beim Schließen, Sicherung im Journal) und wird
   * nachgeholt, sobald Schreiben wieder geht. Reihenfolge bleibt erhalten.
   */
  private held: Extract<RequestMessage, { type: "applyLocal" | "liveTextSent" }>[] = [];

  /**
   * Nur der Text widerspricht sich, weil gerade etwas von einem anderen Gerät kam oder das Fenster über Yjs schreibt:
   * Dann bleibt beides stehen. Haben zwei Fenster hier dieselbe Stelle ersetzt, entscheidet weiter ein Mensch.
   */
  private mergeSameSpot(before: WireRecord, ours: WireRecord, now: WireRecord, live: readonly string[] = []): WireRecord | undefined {
    if (ours.kind !== "block" || now.kind !== "block") return undefined;
    if (!live.includes(ours.data.id) && Date.now() - (this.fromSync.get(ours.data.id) ?? 0) > SYNC_JUST_NOW_MS) return undefined;
    const { text: _, ...rest } = ours.data;
    const others = { kind: "block", data: now.data.text === undefined ? rest : { ...rest, text: now.data.text } } as WireRecord;
    return mergeBlockEdit(before, others, now, singleRelations(this.store, ours.data.id)) && mergeConcurrentBlock(before, ours, now);
  }

  /**
   * Ein Fenster hat Änderungen aus diesem Worker in seinen Text übernommen (apart.ts). Stehen sie hier noch, gehören sie
   * zum gemeinsamen Ausgangsstand, sonst zählten sie beim Zusammenführen doppelt.
   */
  private takenOver(msg: Extract<RequestMessage, { type: "applyLocal" }>): Extract<RequestMessage, { type: "applyLocal" }> {
    const edits = msg.apart ? this.apart?.get(msg.apart) ?? [] : [];
    if (edits.length === 0 || !msg.expected) return msg;
    return { ...msg, expected: msg.expected.map((r): WireRecord => {
      if (r.kind !== "block") return r;
      let text = r.data.text;
      const now = this.store.blocks.get(r.data.id)?.text;
      for (const e of edits) if (e.id === r.data.id && sameText(withEdit(e, now), now)) text = withEdit(e, text);
      const { text: _, ...rest } = r.data;
      return { kind: "block", data: text === undefined ? rest : { ...rest, text } } as WireRecord;
    }) };
  }

  /** Nimmt die Bearbeitung die Zeile selbst zurück, steht hier noch nichts in ihr, und zeigt nichts auf sie? Absätze allein gehen erst nach ihr. */
  private discardable(msg: Extract<RequestMessage, { type: "applyLocal" }>, rowID: string): boolean {
    return msg.deletions.includes(`block:${rowID}`) && emptyInside(this.store, rowID) && !pointedAt(this.store, rowID)
      && !this.writtenMeanwhile(msg, [rowID, ...this.store.children("b:" + rowID)]);
  }

  /**
   * Wartete die Rücknahme auf Speicher, kann ein anderes Fenster inzwischen in die Aufgabe geschrieben oder auf sie
   * verwiesen haben. Das wartet noch hinter ihr. Ein unverändertes Feld, das sie schon nannte (Gegenseite), zählt nicht.
   * Ein geändertes schon: Im Zweifel bleibt die leere Aufgabe stehen.
   * Andere Rücknahmen rechnen ihre Gegenseiten selbst neu.
   */
  private writtenMeanwhile(msg: RequestMessage, ids: readonly string[]): boolean {
    const names = (v: unknown): boolean => typeof v === "string" ? ids.some((id) => v.includes(id)) : typeof v === "object" && v !== null && Object.values(v).some(names);
    const changed = (r: WireRecord, expected: readonly WireRecord[] = []): boolean => {
      const now = r.data as unknown as Record<string, unknown>, before = expected.find((e) => recordKey(e) === recordKey(r))?.data as unknown as typeof now | undefined;
      return Object.keys({ ...before, ...now }).some((k) => (names(now[k]) || names(before?.[k])) && JSON.stringify(now[k]) !== JSON.stringify(before?.[k]));
    };
    return this.held.some((m) => m !== msg && m.type === "applyLocal" && m.upserts.some((r) => ids.includes(r.data.id) || (!m.discards && changed(r, m.expected))));
  }

  /** Dazu die Gegenseiten, vom Stand hier aus: Das Fenster kann einen anderen haben. */
  private discarding(msg: Extract<RequestMessage, { type: "applyLocal" }>, rowID: string): Extract<RequestMessage, { type: "applyLocal" }> {
    const sides = withoutRow(this.store, rowID), keys = new Set(sides.map(recordKey));
    const others = (rs: readonly WireRecord[] = []) => rs.filter((r) => !keys.has(recordKey(r)));
    return { ...msg, upserts: [...others(msg.upserts), ...sides], expected: [...others(msg.expected), ...sides.map((r) => this.store.record(recordKey(r))!)] };
  }

  /** `false`: Die Datei nimmt gerade nichts an, es wartet mit den Änderungen (`held`). */
  private noteSent(msg: Extract<RequestMessage, { type: "liveTextSent" }>): boolean {
    if (this.ws?.store.isReadOnly) return false;
    this.ws?.persistence.sentLive(msg.texts, msg.confirmed, msg.at);
    return true;
  }

  private readonly keptDrafts = new KeptDrafts();

  /** `false`: nicht gespeichert, weil die Datei kein Schreiben annimmt. Der Store ist dann unverändert. */
  private edit(msg: Extract<RequestMessage, { type: "applyLocal" }>): boolean {
    if (this.store.isReadOnly) return false;
    // Ohne dauerhaften Speicher lehnt `write` Nachgeholtes ab, und das Journal bleibt.
    if (msg.discards && this.store.blocks.has(msg.discards) && (!msg.lww || this.ws?.persistent)) {
      if (this.discardable(msg, msg.discards)) return this.write(this.discarding(msg, msg.discards));
      // Ganz oder gar nicht: Ginge nur das Löschen nicht, verlöre die andere Zeile trotzdem ihren Verweis.
      this.keptDrafts.remember(this.store, msg, msg.discards);
      if (this.openPages.has(msg.pageID)) for (const key of [...msg.upserts.map(recordKey), ...msg.deletions]) this.notePageChange(msg.pageID, key, true);
      this.scheduleFlush();
      return true;
    }
    const filled = this.flatPages.get(msg.pageID);
    // Eine Zeile, die dieses Fenster anlegt, hat es ganz.
    if (filled) for (const r of msg.upserts) if (r.kind === "block" && r.data.parent.startsWith("d:") && !this.store.blocks.has(r.data.id)) filled.add(r.data.id);
    if (!this.write(msg)) return false;
    if (filled) {
      // In eine Zeile geschrieben, deren Inhalt es nicht hat: den Rest nachreichen.
      const rows = new Set(msg.upserts.flatMap((r) => (r.kind === "block" && this.hiddenRow(msg.pageID, r.data.id)) || []));
      for (const row of rows) this.fillRow(msg.pageID, row);
      if (rows.size) this.scheduleFlush();
    }
    if (msg.apart) this.apart?.done(msg.apart);
    return true;
  }

  /**
   * Aus dem Y.Doc abgeleitet ist nur der Text. Alles andere kann der Worker inzwischen geändert haben (ein Agent hakt ab
   * oder löscht), ohne dass das Fenster es schon weiß.
   */
  private onlyText(pageID: string, upserts: readonly WireRecord[]): WireRecord[] {
    const rest = (r: WireRecord) => ({ kind: r.kind, data: { ...r.data, text: undefined, updatedAt: undefined, updatedBy: undefined } }) as unknown as WireRecord;
    const inside = (b: Block | undefined) => {
      for (let n = 0; b && n < 400; n++, b = this.store.blocks.get(b.parent.slice(2))) if (b.parent === `b:${pageID}`) return true;
      return false;
    };
    return upserts.flatMap((r): WireRecord[] => {
      const now = this.store.record(recordKey(r));
      if (r.kind !== "block") return [r];
      if (now?.kind !== "block" || !inside(now.data)) {
        // Gelöscht oder auf eine andere Seite gezogen: Das Fenster hat es wegen seiner eigenen offenen Änderung überhört.
        // Den Text schreibt dann das Dokument der anderen Seite. Die Fassung des Fensters ist jünger, gilt aber nicht.
        if (this.openPages.has(pageID)) this.notePageChange(pageID, recordKey(r), true);
        this.scheduleFlush();
        return [];
      }
      if (WorkspaceStore.sameContent(rest(now), rest(r))) return [r];
      if (r.data.stamp) this.store.clock.observe(r.data.stamp);
      const { text: _, ...data } = now.data;
      return [{ kind: "block", data: { ...data, ...(r.data.text === undefined ? {} : { text: r.data.text }), stamp: this.store.clock.now() } }];
    });
  }

  /** Text aus dem Y.Doc eines Fensters, mit dem, was es noch übernehmen soll (`ApartText.within`). */
  private withApart(upserts: readonly WireRecord[]): WireRecord[] {
    return upserts.map((r): WireRecord => {
      if (r.kind !== "block" || !this.apart) return r;
      const { text: old, ...rest } = r.data, text = this.apart.within(r.data.id, old);
      return text === old ? r : { kind: "block", data: text === undefined ? rest : { ...rest, text } } as WireRecord;
    });
  }

  private write(msg: Extract<RequestMessage, { type: "applyLocal" }>): boolean {
    if (msg.lww) {
      // Nur im Speicher gesichert wäre es mit dem Fenster weg, das Journal aber schon gelöscht.
      if (!this.ws?.persistent) throw new Error("This window isn’t saving to this device. The change stays set aside for the next start.");
      if (msg.seen) return this.replay({ expected: msg.expected ?? [], upserts: msg.upserts, deletions: msg.deletions, seen: msg.seen, ...(msg.versions ? { versions: msg.versions } : {}), ...(msg.discards ? { discards: msg.discards } : {}) }, msg.at);
    }
    this.apart?.bound(msg);
    this.typedIn = msg;
    try {
      return this.writeNow(msg);
    } finally {
      this.typedIn = undefined;
    }
  }

  /** In Fenstern gelöscht: der letzte Stand davor. Ein Fenster, das ihn nicht kennt, holt sonst einen älteren zurück. */
  private deleted = new Map<RecordKeyString, WireRecord>();
  private lastKnown(key: RecordKeyString) { return this.store.record(key) ?? this.deleted.get(key); }

  /** Je Fenster und Record die Seite mit dem, was dort abgelehnt wurde (aside.ts). */
  private readonly asides = new Map<string, string>();

  /** Abgelehnte Texte (`versionKey`) und der Stand, von dem sie ausgingen. */
  private readonly refused = new Map<string, WireRecord>();

  /** Der Ausgangsstand, wenn die Bearbeitung nur den Text eines Blocks ändert. Alles andere gilt ganz oder gar nicht. */
  private textEdit({ expected, upserts, deletions, restored }: Extract<RequestMessage, { type: "applyLocal" }>): WireRecord | undefined {
    const [before] = expected ?? [], [ours] = upserts;
    return upserts.length === 1 && expected?.length === 1 && !deletions.length && !restored && recordKey(before!) === recordKey(ours!) && onlyTextChanged(before, ours) ? before : undefined;
  }

  /**
   * Was ein Fenster abschickt, bevor es von einer Ablehnung weiß, beruft sich auf die abgelehnte Fassung. Die gibt es hier
   * nicht: Verglichen mit ihr sähe das Abgelehnte aus, als hätte es jemand gelöscht (#1033). Also gilt der Stand davor.
   */
  private sinceRefused(msg: Extract<RequestMessage, { type: "applyLocal" }>): Extract<RequestMessage, { type: "applyLocal" }> {
    const based = this.refused.size > 0 ? this.textEdit(msg) : undefined, before = based && this.refused.get(versionKey(based));
    return before ? { ...msg, expected: [before] } : msg;
  }

  private noteRefused(msg: Extract<RequestMessage, { type: "applyLocal" }>): void {
    const before = this.textEdit(msg);
    if (!before) return;
    this.refused.set(versionKey(msg.upserts[0]!), before);
    for (const key of this.refused.keys()) { if (this.refused.size <= REFUSED_KEPT) break; this.refused.delete(key); }
  }

  /**
   * Das Fenster schickt eine abgelehnte Fassung unverändert noch einmal, sobald sie wieder passt. Steht sie dann doch hier,
   * auch zusammengeführt oder über den Sync, ist sie ein gemeinsamer Stand: Weitergeschriebenes geht wieder von ihr aus.
   */
  private noLongerRefused(records: readonly WireRecord[]): void {
    if (this.refused.size > 0) for (const r of records) this.refused.delete(versionKey(r));
  }

  /** Lehnt der Worker ab, legt er beiseite, was das Fenster danach aufgeben darf. */
  private asideOf(msg: Extract<RequestMessage, { type: "applyLocal" }>) {
    // Was ein Gast auf oberster Ebene anlegt, nimmt der Server nicht an: Für ihn gibt es keine eigene Seite.
    if (!this.ws?.persistent || this.store.userID?.startsWith("g-")) return undefined;
    if (msg.asideAll !== undefined) return setAllAside(this.store, this.asides, msg.asideAll, { expected: msg.expected ?? [], upserts: msg.upserts, deletions: msg.deletions });
    return msg.aside === undefined ? undefined : setAside(this.store, this.asides, msg.aside, msg.expected?.[0], msg.upserts[0]);
  }

  /** Was Fenster zuletzt erfolgreich abgaben, für das Nachholen nach dem Neuladen (`replay`). */
  private readonly taken = new TakenEdits();

  /** Was andere Tabs schon gespeichert haben, auch über einen Wechsel des Store-Tabs hinweg. */
  private readonly stored = new StoredEdits(() => this.ws?.persistence);

  private writeNow(msg: Extract<RequestMessage, { type: "applyLocal" }>): boolean {
    const sent = msg.upserts;
    if (this.stored.has(msg.edit)) {
      // Schon gespeichert, nur die Antwort ging mit dem vorigen Store-Tab unter. Das Fenster bekommt, was jetzt hier steht.
      if (this.openPages.has(msg.pageID)) for (const key of [...sent.map(recordKey), ...msg.deletions]) this.notePageChange(msg.pageID, key, true);
      this.scheduleFlush();
      return true;
    }
    msg = this.takenOver(this.sinceRefused(msg));
    const back = new Set(msg.restored?.map(recordKey));
    if (msg.restored) msg = { ...msg, expected: [...(msg.expected ?? []), ...msg.restored.filter((r) => this.lastKnown(recordKey(r)))] };
    // Validate the entire edit before committing any of its records.
    const merged = new Map<RecordKeyString, WireRecord>(), text = this.textEdit(msg) !== undefined;
    let detached: Block | undefined;
    const conflict = msg.expected?.some(before => {
      const key = recordKey(before), now = back.has(key) ? this.lastKnown(key) : this.store.record(key);
      if (WorkspaceStore.sameContent(now, before)) return false;
      // Ein anderes Fenster (oder der Sync) war schneller: beide Änderungen behalten, wo sie sich nicht überschneiden
      const ours = msg.upserts.find(r => recordKey(r) === key);
      if (now && ours && this.stored.isThere(msg.edit, ours, now)) return false;
      const single = ours && singleRelations(this.store, ours.data.id);
      const replace = (property: string, draft: string, next: string) => {
        if (detached || now?.kind !== "block") return false;
        detached = this.keptDrafts.detach(this.store, msg, now.data, property, draft, next);
        return !!detached;
      };
      const both = now && ours ? (text ? mergeSeparateBlock(before, ours, now, single) : undefined) ?? mergeBlockEdit(before, ours, now, single, replace) ?? this.mergeSameSpot(before, ours, now, msg.live) : undefined;
      if (both) merged.set(key, both);
      return !both;
    });
    if (conflict) {
      const aside = this.asideOf(msg);
      this.noteRefused(msg);
      if (aside) throw new EditSetAside(aside);
      this.opts.post({ type: "notice", message: REFUSED });
      throw new Error(REFUSED);
    }
    if (!msg.lww && !msg.derived) {
      // Neuer als der Stand hier, sonst nähme kein Fenster (und beim Abgleich kein Gerät) das Ergebnis an: Zusammengeführtes
      // immer, und was vor einer schon gespeicherten Änderung geschrieben wurde, aber erst nach ihr ankommt.
      const based = new Set(msg.expected?.map(recordKey));
      for (const r of msg.upserts) if (r.data.stamp) this.store.clock.observe(r.data.stamp as never);
      const upserts = msg.upserts.flatMap((r): WireRecord[] => {
        const key = recordKey(r), both = merged.get(key), now = this.store.record(key)?.data.stamp as Stamp | undefined;
        // Zurückgeholtes muss nach dem Löschen liegen (weitergegeben zählt es ab dem Server) und nach dem letzten Stand
        // davor: Den kennt das Fenster vielleicht schon und nähme sonst nichts Späteres mehr an.
        const gone = !now && back.has(key) ? [this.store.persistence?.tombstone(key), this.deleted.get(key)?.data.stamp as Stamp | undefined] : [now];
        for (const s of gone) if (s) this.store.clock.observe(s);
        const late = gone.some((s) => s && r.data.stamp && compareStamps(s, r.data.stamp as Stamp) > 0);
        if (!both && !late) return [r];
        // Ohne Ausgangsstand ist nichts verglichen: Dann bleibt der neuere Stand hier, und das Fenster bekommt ihn.
        if (!both && now && !based.has(key)) {
          if (this.openPages.has(msg.pageID)) this.notePageChange(msg.pageID, key, true);
          this.scheduleFlush();
          return [];
        }
        return [{ ...(both ?? r), data: { ...(both ?? r).data, stamp: this.store.clock.now() } } as WireRecord];
      });
      if (detached) upserts.push({ kind: "block", data: { ...detached, updatedAt: this.store.now(), stamp: this.store.clock.now() } });
      const last = msg.deletions.flatMap((key) => this.store.record(key) ?? []);
      const saved = this.stored.during(msg.edit, () => {
        this.applyLocal(upserts, msg.deletions, false, msg.live);
        return !this.store.isReadOnly;
      });
      if (!saved) return false;
      this.stored.wrote(upserts);
      this.noLongerRefused(sent);
      for (const r of upserts) this.deleted.delete(recordKey(r));
      for (const r of last) this.deleted.set(recordKey(r), r);
      for (const key of this.deleted.keys()) { if (this.deleted.size <= DELETED_KEPT) break; this.deleted.delete(key); }
      this.taken.note(sent);
      return true;
    }
    this.applyLocal(msg.lww ? this.newerOnly(msg.upserts) : msg.derived ? this.withApart(this.onlyText(msg.pageID, msg.upserts)) : msg.upserts, msg.lww ? [] : msg.deletions, msg.derived === true, msg.live);
    if (msg.derived) this.apart?.overwritten(msg.upserts.map((r) => r.data.id));
    return !this.store.isReadOnly;
  }

  /** Beim Schließen noch unterwegs gewesen (unsaved.ts): Was sich inzwischen widerspricht, liegt danach auf einer eigenen Seite. */
  private replay(edit: UnsavedEdit, millis?: number): boolean {
    const store = this.store, at = millis === undefined ? undefined : { millis, counter: 0, node: this.store.clock.node }, { upserts, deletions, lost } = stillValid(store, edit, this.taken);
    if (lost.length > 0) {
      const copy = keepCopy(store, edit, lost);
      if (store.isReadOnly) return false;
      if (copy) this.opts.post({ type: "notice", message: `Text you typed before closing changed somewhere else in the meantime. Your version is on the page “${copy.title}”.` });
    }
    if (upserts.length + deletions.length > 0) this.applyLocal(upserts, deletions, false, [], at);
    return !store.isReadOnly;
  }

  /** `false`: Mindestens eine Änderung passte nicht mehr. */
  private saveHeld(): boolean {
    let all = true;
    while (this.held.length) {
      const msg = this.held[0]!;
      let answer: Event;
      try {
        if (!(msg.type === "liveTextSent" ? this.noteSent(msg) : this.edit(msg))) return all;
        answer = { type: "reply", id: msg.id, ok: true, result: true };
      } catch (e) {
        answer = { type: "reply", id: msg.id, ok: false, error: plainError(e), ...(e instanceof EditSetAside ? { aside: e.aside } : {}) };
        all = false;
      }
      this.held.shift();
      this.opts.post(answer);
    }
    return all;
  }

  /** Änderungen aus einer Replik: als lokale Transaktion speichern (neu gestempelt, wird gepusht). */
  /** `derived` (BSD-220): Text aus einem /collab-Y.Doc – speichern, aber nicht pushen (der Server materialisiert ihn). */
  /**
   * BSD-416: Aus dem Journal nachgeholte Editor-Änderungen (StoreClient.journalUnsaved) nur übernehmen, wo sie neuer
   * sind als der gespeicherte Stand bzw. eine Löschung – sie können schon angekommen oder überholt sein.
   */
  newerOnly(upserts: WireRecord[]): WireRecord[] {
    const store = this.store;
    return upserts.filter((r) => {
      const stamp = r.data.stamp as Stamp | undefined;
      if (!stamp) return false;
      const key = recordKey(r);
      const local = store.record(key);
      const other = (local?.data.stamp as Stamp | undefined) ?? (local ? undefined : store.persistence?.tombstone(key));
      return !other || compareStamps(stamp, other) > 0;
    });
  }

  /** `at`: Zeitpunkt nachgeholter Löschungen. Er geht mit, sonst gälten sie beim Abgleich als eben erst gelöscht. */
  applyLocal(upserts: WireRecord[], deletions: RecordKeyString[], derived = false, live: readonly string[] = [], at?: Stamp) {
    const store = this.store;
    for (const r of upserts) if (r.data.stamp) store.clock.observe(r.data.stamp as never);
    this.fromLiveText = new Set(live);
    try {
      store.transact("Edit", (tx) => {
        for (const r of upserts) tx.put(r);
        for (const k of deletions) { tx.remove(k); if (at) tx.tombstoneStamps.set(k, at); }
      }, derived ? { undoable: false, keepStamps: true, derived: true } : { undoable: false, keepStamps: true });
    } finally {
      this.fromLiveText = new Set();
    }
    // Aufgaben-Tracker: hat der Mensch einer Aufgabe einen Agenten gegeben, wird daraus ein Lauf (agents/taskRows.ts).
    if (!derived) this.whenFeatures(() => this.agents.noteEdited(upserts.flatMap((r) => (r.kind === "block" ? [r.data.id] : []))));
  }

  /** Sofort, wenn die Bereiche da sind (der Normalfall); sonst nach dem Laden, in dieser Reihenfolge. */
  private whenFeatures(fn: () => void) {
    if (this.features) return fn();
    this.missed.push(fn);
    void this.loadFeatures().catch(() => undefined);
  }

  // MARK: Lokale Modelle (BSD-231 Teil 2c)

  /** Eigener based-server (Quelle für Modelldateien ohne feste URL). */
  private syncURL: string | undefined;
  // Per-worker permission, independent of consent to download model files.
  private memoryEmbeddingsAllowed = false;
  private prepareMemoryIndex() {
    if (!this.memoryEmbeddingsAllowed || this.stopped) return;
    const db = this.brain.brain.find()?.memoriesDB;
    if (!db || !this.store.children("d:" + db).length) return;
    void this.embedder().then(async model => {
      // The pinned E5-small model emits 384 components. For other models the
      // first real query establishes the width, including after a model update.
      if (model?.id.startsWith("multilingual-e5-small@") && this.memoryEmbeddingsAllowed && !this.stopped) {
        await this.brain.tools.memoryVectors.prepare(model, 384);
      }
    }).catch(() => {}); // Retry on demand with the regular text fallback.
  }

  private async memoryEmbeddingStatus(): Promise<import("./protocol.js").MemoryEmbeddingStatus> {
    const allowed = this.memoryEmbeddingsAllowed;
    const spec = this.modelCatalog().find(s => s.purpose === "embeddings");
    if (!spec) return { allowed, model: "unavailable" };
    if (this.modelDownloads.has(spec.id)) return { allowed, model: "downloading" };
    try {
      const installed = this.modelInstalled.get(spec.id) ?? await (await this.models()).installed(spec);
      if (!this.modelDownloads.has(spec.id)) this.modelInstalled.set(spec.id, installed);
      return { allowed, model: installed ? "installed" : "missing" };
    } catch {
      return { allowed, model: "unavailable" };
    }
  }

  private modelConsent = new Set<localModels.LocalModelPurpose>();
  private modelManager: localModels.LocalModelManager | undefined;
  private modelInstalled = new Map<string, boolean>();
  private modelDownloads = new Map<string, AbortController>();

  /** BSD-231 Teil 3b: Embedding-Modell für die Suche nach Bedeutung, sobald es installiert ist. */
  private embedderLoad: ReturnType<Features["localEmbedderLoader"]> | undefined;
  private readonly embedder = () => (this.embedderLoad ??= this.f.localEmbedderLoader({
    manager: () => this.models(),
    catalog: () => this.modelCatalog(),
    installed: async (id) => {
      if (this.modelDownloads.has(id)) return false;
      let ok = this.modelInstalled.get(id);
      if (ok === undefined) {
        const spec = this.modelCatalog().find((s) => s.id === id);
        ok = spec ? await (await this.models()).installed(spec) : false;
        this.modelInstalled.set(id, ok);
      }
      return ok;
    },
  }))();

  private async models(): Promise<localModels.LocalModelManager> {
    if (!this.modelManager) {
      const { localModels } = this.f;
      const store = this.opts.openModels ? await this.opts.openModels().catch(() => new localModels.MemoryLocalModelStore()) : new localModels.MemoryLocalModelStore();
      this.modelManager = new localModels.LocalModelManager({
        store,
        fetch: this.opts.fetch ?? ((...a) => fetch(...a)),
        consent: () => this.modelConsent,
        server: () => this.syncURL,
      });
    }
    return this.modelManager;
  }

  private modelCatalog(): readonly localModels.LocalModelSpec[] {
    return this.opts.modelCatalog ?? this.f.localModels.LOCAL_MODEL_CATALOG;
  }

  private async modelInfo(): Promise<LocalModelInfo[]> {
    const m = await this.models();
    const out: LocalModelInfo[] = [];
    for (const spec of this.modelCatalog()) {
      let installed = this.modelInstalled.get(spec.id);
      if (installed === undefined && !this.modelDownloads.has(spec.id)) this.modelInstalled.set(spec.id, (installed = await m.installed(spec)));
      out.push({ id: spec.id, purpose: spec.purpose, name: spec.name, license: spec.license, size: spec.files.reduce((n, f) => n + f.size, 0),
        installed: installed === true, downloading: this.modelDownloads.has(spec.id) });
    }
    return out;
  }

  /**
   * Status, Laden (nur mit Einwilligung für den Zweck – sonst keine Anfrage, `ConsentRequired`), Abbrechen, Entfernen.
   * Fortschritt kommt als Ereignis `localModelProgress`. Antwort: der Katalog mit Stand.
   */
  async localModels(action: LocalModelAction, consent: readonly LocalModelPurpose[]): Promise<LocalModelInfo[]> {
    this.modelConsent = new Set(consent);
    const m = await this.models();
    const spec = action.op === "status" ? undefined : this.modelCatalog().find((x) => x.id === action.id);
    if (action.op !== "status" && !spec) throw new Error(`unknown model: ${action.id}`);
    if (action.op === "cancel") this.modelDownloads.get(spec!.id)?.abort();
    if (action.op === "remove") {
      this.modelDownloads.get(spec!.id)?.abort();
      if (spec!.purpose === "embeddings") {
        this.memoryEmbeddingsAllowed = false;
        await this.brain.tools.memoryVectors.clear();
      }
      await m.remove(spec!);
      this.modelInstalled.set(spec!.id, false);
    }
    if (action.op === "download" && !this.modelDownloads.has(spec!.id)) {
      const ctl = new AbortController();
      this.modelDownloads.set(spec!.id, ctl);
      const total = spec!.files.reduce((n, f) => n + f.size, 0);
      let last = 0;
      try {
        await m.download(spec!, {
          signal: ctl.signal,
          onProgress: (p) => {
            // höchstens alle 1 % melden (große Dateien, viele Stücke)
            if (p.loaded - last < total / 100 && p.loaded < p.total) return;
            last = p.loaded;
            this.opts.post({ type: "localModelProgress", id: spec!.id, loaded: p.loaded, total: p.total });
          },
        });
        this.modelInstalled.set(spec!.id, true);
        this.opts.post({ type: "localModelProgress", id: spec!.id, loaded: total, total, done: true });
      } catch (e) {
        const error = ctl.signal.aborted ? "cancelled" : e instanceof Error ? e.message : String(e);
        this.opts.post({ type: "localModelProgress", id: spec!.id, loaded: last, total, done: true, error });
        if (!ctl.signal.aborted) throw e;
      } finally {
        this.modelDownloads.delete(spec!.id);
        if (spec!.purpose === "embeddings" && this.modelInstalled.get(spec!.id)) this.prepareMemoryIndex();
      }
    }
    return this.modelInfo();
  }

  // MARK: Quick Find

  private searchParts(): SearchIndexes {
    return (this.indexes ??= new this.f.SearchIndexes(this.store));
  }

  searchIndex(): SearchIndex {
    this.keepContent();
    return this.searchParts().content();
  }

  private indexIdleTimer: ReturnType<typeof setTimeout> | undefined;
  private keepContent(): void {
    if (this.stopped || !this.ws?.store.isPartial) return;
    clearTimeout(this.indexIdleTimer);
    this.indexIdleTimer = setTimeout(() => {
      if (!this.ws?.store.isPartial) return;
      if (this.indexes?.contentBuilding || this.prepared.content.length || this.pendingSearch.size) this.keepContent();
      else this.indexes?.dropContent();
    }, this.opts.indexIdleMs ?? INDEX_IDLE_MS);
  }

  // MARK: Vorbereitung im Hintergrund

  private lastRequest = 0;
  private prepareTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly prepared: Record<IndexLane, IndexWaiter[]> = { title: [], content: [] };

  private whenPrepared(lane: IndexLane, ready: () => void, fail: IndexWaiter["fail"]): void {
    if (this.stopped || !this.ws) return fail(new Error(this.stopped ? CLOSED : "not initialised"));
    const waiter = { ready, fail };
    this.prepared[lane].push(lane === "content" ? waiter : { fail, ready: () => {
      if (this.store.isPartial || this.indexes?.contentReady) return ready();
      // Ein Export kann den Store vervollständigen, während die Titel entstehen.
      this.prepared.content.push(waiter);
      this.prepareSoon(0);
    } });
    clearTimeout(this.prepareTimer);
    this.prepareTimer = undefined;
    this.prepareStep();
  }

  private prepareSoon(ms: number): void {
    if (this.stopped || this.prepareTimer !== undefined) return;
    this.prepareTimer = setTimeout(() => {
      this.prepareTimer = undefined;
      this.prepareStep();
    }, ms);
  }

  private prepareStep(): void {
    if (this.stopped || !this.ws) return;
    const { title, content } = this.prepared;
    const urgent = title.length > 0 || content.length > 0;
    const end = performance.now() + SLICE_MS;
    if (!urgent) {
      if (performance.now() - this.lastRequest < QUIET_MS) return this.prepareSoon(QUIET_MS);
      if (this.syncState === "syncing") return this.prepareSoon(1000);
    }
    // Der Index selbst liegt in features.ts. Lädt es nicht, erfahren Wartende das sofort, und der nächste Aufruf versucht es neu.
    if (!this.features) return void this.loadFeatures().then(() => this.prepareSoon(0), () => { this.failPrepared(PART_MISSING); this.scanUnlinked(); });
    const indexes = this.searchParts();
    if (!urgent) {
      try {
        const scans = this.scans();
        while (!scans.next().done) if (performance.now() >= end) return this.prepareSoon(0);
      } catch {
        return this.scanUnlinked(); // Die Datei wird bei der nächsten Anfrage erneut gelesen.
      }
    }
    const advance = (lane: IndexLane) => {
      const waiters = this.prepared[lane];
      try {
        const done = lane === "title" ? indexes.titleStep() : indexes.contentStep();
        if (!done) return false;
      } catch (e) {
        for (const waiter of waiters.splice(0)) waiter.fail(e);
        return true;
      }
      for (const waiter of waiters.splice(0)) waiter.ready();
      return true;
    };
    const idleTitles = !urgent && this.store.isPartial;
    let titlesDone = !title.length && !idleTitles, contentDone = !content.length && (urgent || idleTitles);
    do {
      if (!titlesDone) titlesDone = advance("title");
      if (!contentDone) contentDone = advance("content");
      if (titlesDone && contentDone) {
        if (!urgent) this.scanUnlinked();
        else if (this.unlinked.waitingForScan || (this.store.isPartial && this.opts.prepareDelayMs !== false)) this.prepareSoon(QUIET_MS);
        return;
      }
    } while (performance.now() < end);
    this.prepareSoon(0);
  }

  private failPrepared(reason: string): void {
    for (const waiters of Object.values(this.prepared)) for (const waiter of waiters.splice(0)) waiter.fail(new Error(reason));
  }

  private cancelSearch(id: number) {
    this.opts.post({ type: "reply", id, ok: false, error: "cancelled", cancelled: true });
  }

  private readonly unlinked = new UnlinkedQueue(id => this.cancelSearch(id));

  private mentionTitle<T extends { pageID: string }>(mention: T) {
    return { ...mention, pageTitle: titleOf(this.store, mention.pageID) || "Untitled" };
  }

  private scanUnlinked() {
    if (!this.unlinked.waitingForScan || this.stopped) return;
    if (this.syncState === "syncing") return this.prepareSoon(1000);
    if (this.pendingSearch.size || this.prepared.title.length || this.prepared.content.length ||
      performance.now() - this.lastRequest < QUIET_MS) return this.prepareSoon(QUIET_MS);
    void this.unlinked.scan(
      async pageID => (await this.inSlices("unlinkedMentions", this.f.unlinkedMentionSteps(this.store, pageID))).map(m => this.mentionTitle(m)),
      (ids, result) => { for (const id of ids) this.opts.post({ type: "reply", id, ok: true, result }); },
      (ids, error) => { for (const id of ids) this.opts.post({ type: "reply", id, ok: false, error: plainError(error) }); },
    ).then(() => { if (this.unlinked.waitingForScan) this.prepareSoon(0); });
  }

  /** Neuere Suchen brechen ältere ab, die noch nicht liefen (Tippen). */
  private queueSearch(id: number, query: string, limit: number, filters?: SearchFilters, sort?: SearchSort, tab = "", habits?: SearchHabits, early?: true) {
    const prev = this.pendingSearch.get(tab);
    if (prev !== undefined) this.cancelSearch(prev);
    this.pendingSearch.set(tab, id);
    const take = () => this.pendingSearch.get(tab) === id && this.pendingSearch.delete(tab);
    const fail = (error: unknown) => { if (take()) this.opts.post({ type: "reply", id, ok: false, error: plainError(error) }); };
    const run = (pending = false) => {
      if (!take()) return;
      const began = Date.now();
      try {
        const result = this.search(query, limit, () => this.pendingSearch.has(tab), filters, sort, habits, pending);
        this.reportBusy("search", began);
        if (result) this.opts.post({ type: "reply", id, ok: true, result });
        else this.cancelSearch(id);
      } catch (error) {
        this.opts.post({ type: "reply", id, ok: false, error: plainError(error) });
      }
      if (pending && !this.prepared.content.length) {
        this.prepared.content.push({ ready: () => this.keepContent(), fail: () => undefined });
        this.prepareSoon(0);
      }
    };
    (this.opts.defer ?? ((fn) => setTimeout(fn, 0)))(() => {
      if (this.pendingSearch.get(tab) !== id) return;
      const partial = this.ws?.store.isPartial;
      if (partial && !query.trim()) return run();
      this.keepContent();
      const titlesFirst = !!(partial && early && !this.indexes?.contentReady);
      this.whenPrepared(titlesFirst ? "title" : "content", () => run(titlesFirst && !this.indexes?.contentReady), fail);
    });
  }

  /** Quick Find über den Volltextindex (Titel, Inhalt mit Snippet, Zeilenwerte); `undefined` = abgebrochen. */
  search(query: string, limit = 30, isCancelled?: () => boolean, filters?: SearchFilters, sort?: SearchSort, habits?: SearchHabits, contentPending = false): SearchResult | undefined {
    const t0 = performance.now();
    const store = this.store;
    let index: SearchIndex | undefined;
    let found: ReturnType<SearchIndex["run"]> = [];
    if (query.trim()) {
      const opts: SearchOptions = { limit, extended: true, initials: true, ...habits }; // BSD-425: Quick Find findet mehr als die Swift-Suche
      if (isCancelled) opts.isCancelled = isCancelled;
      if (filters) opts.filters = filters;
      if (sort) opts.sort = sort;
      index = contentPending ? this.searchParts().titles() : this.searchIndex();
      found = index.run(query, opts);
      if (!found) return undefined;
    }
    const hits = found.length === 0 ? [] : this.f.quickFindHits(store, found, query, id => this.isRelationRow(id), store.isPartial ? index?.blocks : undefined);
    return { query, hits, took: performance.now() - t0, ...(contentPending ? { contentPending: true } : {}) };
  }

  // MARK: Sync und Status

  startSync(cfg: SyncConfig | undefined) {
    this.sync?.stop();
    this.sync = undefined;
    const ws = this.ws;
    if (!ws) return;
    this.tellWaiting();
    // BSD-220: ohne Echtzeit-Text gehen abgeleitete Text-Änderungen (nur über /collab gemeldet) doch per Push raus.
    if (!liveTextOn(cfg)) {
      try {
        ws.persistence.promoteDerived();
      } catch {
        // schreibgeschützt: der Status meldet es
      }
    }
    // Ein Serverwechsel, dem der Nutzer noch nicht zugestimmt hat: auch keine Datei geht an die neue Adresse.
    const assetServer = cfg?.url ? { baseURL: cfg.url, token: cfg.token } : undefined;
    this.assetsOnHold = assetServer && (ws.persistence.metaInt(PULLED_KEY) > 0 || pendingServerChange(ws.persistence, assetServer.baseURL)) ? assetServer : undefined;
    this.assets?.configure(this.assetsOnHold ? undefined : assetServer);
    this.syncURL = cfg?.url || undefined;
    if (!cfg?.url) {
      this.syncState = ws.persistent ? "local" : "memory";
      this.syncDetail = ws.note;
      this.postStatus();
      return;
    }
    this.syncState = "syncing";
    this.syncDetail = undefined;
    this.liveTextUsed = liveTextOn(cfg);
    const sync = new SyncClient(ws.store, ws.persistence, {
      baseURL: cfg.url,
      token: cfg.token,
      ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
      // Nur die aktuelle Sitzung meldet Status: nach einem Serverwechsel darf eine verspätete Antwort der alten
      // Sitzung den Zustand der neuen nicht überschreiben (der Client verwirft sie ohnehin, das hier ist der zweite Riegel).
      onStatus: (s) => { if (this.sync === sync) this.onSyncStatus(s); },
      onClockSkew: () => this.postStatus(),
      onRefused: (keys, theirs) => {
        if (ws.persistent) return;
        for (const key of keys) {
          const b = key.startsWith("block:") ? ws.store.blocks.get(key.slice(6)) : undefined;
          if (b && this.onSharedPage(key, keys, theirs)) this.refusedTexts.set(b.id, { text: plainText(b.text), at: Date.now() });
        }
      },
      onGoneItems: () => { if (this.sync === sync) this.postStatus(); },
      openPage: () => this.lastOpened,
      firstMissing: this.opts.syncTiming?.firstMissing,
      onArriving: () => { if (this.sync === sync) this.tellWaiting(); },
      onServerChange: (change) => {
        if (this.sync !== sync) return;
        if (change && !this.assetsOnHold) {
          this.assetsOnHold = assetServer;
          this.assets?.configure(undefined);
        }
        this.postStatus();
      },
      // Dateien vor den Records, die sie nennen (soweit das Netz mitspielt).
      beforePush: async (everything) => {
        if (this.sync !== sync) return;
        if (this.assetsOnHold) {
          this.assets?.configure(this.assetsOnHold);
          this.assetsOnHold = undefined;
        }
        if (!everything && ws.persistence.metaInt(PUSHED_KEY) === 0 && ws.persistence.metaInt(PULLED_KEY) === 0) {
          const current = () => this.sync === sync && !this.stopped;
          const get = limitedFetch(this.opts.fetch ?? ((...a) => fetch(...a)));
          await this.loadFeatures().then((f) => f.dropWelcomeWhenJoining(ws.store, cfg, get, current)).catch(() => undefined);
          if (!current()) return;
        }
        await this.settleLiveText(everything);
        if (this.sync !== sync) return;
        if (everything) await this.assets?.enqueueAll();
        // Dateien zuerst, aber eine große oder hängende hält den Text nicht auf: sie lädt daneben weiter.
        const files = this.assets?.flush();
        files?.catch(() => undefined);
        await (everything ? files : Promise.race([files, new Promise((done) => setTimeout(done, FILES_FIRST_MS))]));
      },
    });
    this.sync = sync;
    // Was der Server schickt, sollen Agenten und Brain schon beim Eintreffen sehen: der Abgleich beginnt mit ihnen.
    const begin = () => { if (this.sync === sync && !this.stopped) sync.start(this.opts.syncTiming); };
    if (this.features) begin();
    else void this.loadFeatures().then(begin, begin);
    this.postStatus();
  }

  /** Zuletzt geöffnete Seite: Beim ersten Abgleich eines neuen Geräts kommt sie vor dem Rest. */
  private lastOpened: string | undefined;

  /** Der Server, an den Dateien erst nach der Zustimmung zum Serverwechsel gehen. */
  private assetsOnHold: { baseURL: string; token: string } | undefined;

  /**
   * Zustimmung des Nutzers zum Serverwechsel, den der Status meldet (`StatusInfo.serverChange`). Gilt nur für genau
   * die gemeldete Adresse der laufenden Sitzung – eine veraltete Zustimmung (inzwischen anderer Server eingestellt)
   * bewirkt nichts. Danach läuft sofort eine Runde, die beide Stände zusammenführt.
   */
  private confirmServerChange(to: string): boolean {
    const sync = this.sync;
    const change = sync?.serverChange;
    if (!sync || !change || change.to !== to.replace(/\/+$/, "")) return false;
    sync.approveServerChange();
    this.syncState = "syncing";
    this.syncDetail = undefined;
    this.postStatus();
    void sync.syncNow();
    return true;
  }

  /** Die Antwort des Nutzers zu `StatusInfo.goneOnServer`. `false`: Der Sync läuft nicht mehr. */
  private decideGone(keys: RecordKeyString[], keep: boolean): boolean {
    if (!this.sync) return false;
    this.sync.decideGone(keys, keep);
    this.flush();
    void this.sync.syncNow();
    return true;
  }

  // MARK: Dateien (BSD-78)

  /**
   * BSD-230: Import schreiben – Dateien zuerst in den synchronisierten Speicher (SHA-256), dann die Verweise der
   * Records auf den Hash umschreiben. Was sich nicht ablegen lässt, fehlt und steht im Bericht.
   */
  /** Laufende Importe: abgelegte Dateien, und welche davon erst dieser Lauf auf das Gerät gebracht hat (nur die entfernt ein Abbruch, BSD-283). */
  private importRuns = new Map<string, Map<string, boolean>>();

  private async importAsset(run: string, bytes: Uint8Array, name: string, mime?: string): Promise<string> {
    if (!this.assets) throw new Error("not initialised");
    const { ref, created } = await this.assets.addTracked(bytes, name, mime);
    const files = this.importRuns.get(run) ?? new Map<string, boolean>();
    this.importRuns.set(run, files.set(ref.id, created || files.get(ref.id) === true));
    return ref.id;
  }

  /**
   * BSD-283: Import abgebrochen oder gescheitert – die schon abgelegten Dateien wieder entfernen, soweit sie erst dieser
   * Lauf gebracht hat, kein Record auf sie zeigt und kein anderer Lauf sie braucht. Gibt die Zahl der entfernten zurück.
   */
  private async discardImport(run: string): Promise<number> {
    const created = [...this.importRuns.get(run) ?? []].filter(([, mine]) => mine).map(([hash]) => hash);
    this.importRuns.delete(run);
    if (!this.assets || created.length === 0) return 0;
    const used = assetIDsInStore(this.store);
    let removed = 0;
    for (const hash of created) {
      // Der andere räumt sie auf, wenn auch er abbricht.
      const other = [...this.importRuns.values()].find((files) => files.has(hash));
      if (other) other.set(hash, true);
      if (other || used.has(hash)) continue;
      await this.assets.discard(hash);
      removed += 1;
    }
    return removed;
  }

  /**
   * BSD-317: Hybrid-Notion-Import. Anders als `commitImport` läuft er in vielen Schritten; jeder schreibt nur die
   * Verweise um, die er enthält.
   */
  private hybridStructure({ commitHybridStructure }: Awaited<ReturnType<typeof transfer>>, wire: HybridStructureWire, parent?: string, assets: ImportedAssets = new Map()): HybridStructureResult {
    const r = commitHybridStructure(this.store, remapAssetRefs(wire, new Map(assets)), parent);
    if (this.store.isReadOnly) throw new Error(this.store.writeFailure?.message || "The workspace is read-only.");
    return r;
  }

  private hybridContent({ commitHybridContent }: Awaited<ReturnType<typeof transfer>>, batch: HybridPageContent[], assets: ImportedAssets = new Map()): HybridContentResult {
    const r = commitHybridContent(this.store, remapAssetRefs(batch, new Map(assets)));
    if (this.store.isReadOnly) throw new Error(this.store.writeFailure?.message || "The workspace is read-only.");
    return r;
  }

  private async commitImport(packed: ImportPayload | PackedImportPayload, parent?: string, run?: string, assets: ImportedAssets = new Map()): Promise<ImportSummary> {
    // BSD-665: hier (Store-Worker) auspacken, nicht im Hauptthread.
    const { commitImportPayload, unpackImportPayload } = await transfer();
    const payload = unpackImportPayload(packed);
    const map = new Map<string, string>(assets);
    let failed = 0;
    for (const f of payload.files ?? []) {
      try {
        if (!this.assets) throw new Error("not initialised");
        const ref = await this.assets.add(f.data, f.name, f.mime);
        map.set(f.id, ref.id);
      } catch {
        failed += 1;
      }
    }
    const rest: ImportPayload = { ...payload, notion: remapAssetRefs(payload.notion, map), archives: payload.archives.map((a) => ({ ...a, read: remapAssetRefs(a.read, map) })) };
    delete rest.files;
    const summary = commitImportPayload(this.store, rest, parent);
    if (run) this.importRuns.delete(run);
    if (failed > 0) summary.warnings.push(`${failed} attached file${failed === 1 ? "" : "s"} couldn't be saved (storage full or blocked) and will show as missing.`);
    return summary;
  }

  /**
   * BSD-230: Dateien früherer Importe lagen nur in IndexedDB dieses Geräts. Einmalig in den synchronisierten Speicher
   * übernehmen (hashen, hochladen), Verweise umschreiben, dann aus IndexedDB löschen. Läuft nach dem Start im Leerlauf.
   */
  async migrateImportedAssets(): Promise<number> {
    const imported = this.opts.importedAssets;
    // Ohne Dateispeicher auf dem Gerät (nur im Speicher) bleiben die Originale, wo sie sind: sonst wären sie nach dem Schließen weg.
    if (!imported || !this.assets || !this.ws?.assets || this.store.isReadOnly) return 0;
    const map = new Map<string, string>();
    for (const id of assetIDsInStore(this.store)) {
      if (/^[0-9a-f]{64}$/.test(id)) continue;
      const a = await imported.get(id).catch(() => undefined);
      if (!a) continue;
      const ref = await this.assets.add(a.data, a.name, a.mime);
      map.set(id, ref.id);
    }
    if (map.size === 0) return 0;
    remapStoreAssets(this.store, map);
    if (this.store.isReadOnly) return 0; // Verweise nicht gespeichert: Die Datei zeigt weiter auf die Originale.
    for (const id of map.keys()) await imported.delete?.(id).catch(() => undefined);
    return map.size;
  }

  async assetPut(bytes: ArrayBuffer, name: string, mime?: string): Promise<AssetInfo> {
    if (!this.assets) throw new Error("not initialised");
    if (this.store.isReadOnly) throw new Error("read-only: " + (this.store.writeFailure?.message ?? ""));
    return this.assets.add(new Uint8Array(bytes), name, mime);
  }

  /** Dateien für Exporte: zuerst aus Importen, dann lokal aus dem Blob-Speicher des Syncs (ohne Netz). */
  private exportAssets(): AssetStore {
    const imported = this.opts.importedAssets;
    // BSD-230: der Blob-Speicher des Syncs (auch ohne OPFS, dann im Speicher).
    const blobs = this.assets?.blobs ?? this.ws?.assets;
    return {
      put: (id, asset) => (imported ? imported.put(id, asset) : Promise.reject(new Error("no asset store"))),
      has: async (id) => ((await imported?.has(id).catch(() => false)) ?? false) || ((await blobs?.has(id).catch(() => false)) ?? false),
      get: async (id): Promise<StoredAsset | undefined> => {
        const a = await imported?.get(id).catch(() => undefined);
        if (a) return a;
        const bytes = await blobs?.get(id).catch(() => undefined);
        return bytes ? { data: bytes, name: id } : undefined;
      },
    };
  }

  async assetGet(id: string): Promise<AssetGetResult> {
    if (!this.assets) throw new Error("not initialised");
    // Aus einem Import (nur auf diesem Gerät, BSD-78 überträgt sie noch nicht).
    const imported = await this.opts.importedAssets?.get(id).catch(() => undefined);
    if (imported) return { ok: true, bytes: imported.data.slice().buffer };
    try {
      const bytes = await this.assets.get(id);
      // Kopie: der Blob-Speicher behält seine Bytes (im Speicher-Fall dieselbe Instanz).
      return { ok: true, bytes: bytes.slice().buffer };
    } catch (e) {
      if (e instanceof AssetError) return { ok: false, code: e.code, message: e.message };
      throw e;
    }
  }

  private stopped = false;
  private writes: WriteRecovery | undefined;

  stop() {
    this.stopped = true;
    this.history?.finishOpened();
    this.apart?.close();
    clearTimeout(this.prepareTimer);
    clearTimeout(this.indexIdleTimer);
    clearTimeout(this.filesTimer);
    this.failPrepared(CLOSED);
    for (const id of this.pendingSearch.values()) this.opts.post({ type: "reply", id, ok: false, error: CLOSED });
    this.pendingSearch.clear();
    this.unlinked.stop();
    this.outlineLane.stop();
    this.agentsLane.stop();
    this.writes?.stop();
    this.agentHost?.dispose();
    this.assets?.stop();
    this.sync?.stop();
    if (this.historyTimer) clearInterval(this.historyTimer);
    this.historyTimer = undefined;
  }

  private onSyncStatus(s: string) {
    const online = this.opts.online?.() ?? true;
    if (s.startsWith("Synced")) {
      // Wer „Synced“ liest, sieht auch die Seiten dieser Runde: nichts wartet über das Ende eines Pulls hinaus.
      this.outlineLane.urgent = this.structureDirty;
      this.agentsLane.urgent = this.agentHost?.needsSnapshot === true;
      if (this.structureDirty || this.agentsLane.urgent) this.flush();
      this.syncState = "synced";
      this.syncDetail = s;
    } else if (s === SYNC_WAITING) {
      // Die Runde ist noch offen. Ein Fehler von vorhin bleibt stehen, bis sie endet.
      if (this.syncState !== "synced") return;
      this.syncState = "syncing";
      this.syncDetail = undefined;
    } else if (s === SYNC_RECEIVING) {
      // Der Rest kann noch Minuten dauern (neues Gerät). So lange ist „Offline“ nicht wahr.
      if (this.syncState !== "offline") return;
      this.syncState = "syncing";
      this.syncDetail = undefined;
    } else if (s === SERVER_CHANGE_PAUSED) {
      // Kein Fehler des Speichers („readonly“): der Sync wartet auf eine Entscheidung, `status().serverChange` sagt welche.
      this.syncState = "error";
      this.syncDetail = s;
    } else if (s.startsWith("Sync paused")) {
      this.syncState = "readonly";
      this.syncDetail = s;
    } else {
      const err = s.replace(/^Sync error:\s*/, "");
      const network = !online || /fetch|network|load failed|connection|ECONNREFUSED|abort/i.test(err);
      this.syncState = network ? "offline" : "error";
      this.syncDetail = err;
    }
    this.postStatus();
  }

  status(): StatusInfo {
    const store = this.ws?.store;
    let state = this.syncState;
    let detail = this.syncDetail;
    const syncState = state;
    if (store?.isReadOnly) {
      state = "readonly";
      detail = store.writeFailure?.message;
    } else if (this.ws && !this.ws.persistent && (state === "error" || state === "offline")) {
      // Sync-Fehler/Offline haben Vorrang im Text; „nur im Speicher“ steht im Detail (Tooltip) dahinter.
      detail = [detail, this.ws.note ?? "In memory only"].filter(Boolean).join(" · ");
    } else if (this.ws && !this.ws.persistent && state !== "starting") {
      // BSD-287 (Swift BSD-15): nur im Speicher bleibt sichtbar, auch wenn der Sync läuft – sonst stünde „Synced“
      // da, und Änderungen ohne Netz gingen beim Schließen still verloren. Der Sync-Zustand steht im Detail.
      const sync = state === "memory" ? undefined : state;
      state = "memory";
      detail = [this.ws.note ?? "In memory only", sync ? `sync: ${sync}${detail ? ` (${detail})` : ""}` : undefined].filter(Boolean).join(" · ");
    }
    const s: StatusInfo = { state, persistent: this.ws?.persistent ?? false, canUndo: store?.canUndo ?? false, canRedo: store?.canRedo ?? false };
    if (detail) s.detail = detail;
    if (this.ws && !this.ws.persistent && !this.unsentKeys().next().done) s.unsent = true;
    if (state !== syncState) s.sync = syncState;
    if (this.sync?.serverChange) {
      s.serverChange = { ...this.sync.serverChange };
      s.changePreview = { records: this.ws?.persistence.recordCount() ?? 0, uploads: this.assets?.status().pending ?? 0 };
    }
    if (this.storageGone) s.storageGone = true;
    const arriving = this.sync?.arriving;
    if (arriving !== undefined) s.arriving = arriving;
    const gone = this.sync?.goneItems() ?? [];
    if (gone.length > 0) s.goneOnServer = gone;
    if (this.sync?.clockSkew !== undefined) s.clockSkew = Math.round(this.sync.clockSkew / 1000);
    if (store?.propertyRecords) s.propertyRecords = true;
    if (this.ws?.persistent && this.ws.storageWarnings?.length) s.storageWarnings = [...this.ws.storageWarnings];
    const a = this.assets?.status();
    // BSD-368: Ohne Sync-Server lädt nichts hoch – die Warteschlange bleibt (für später), wird aber nicht angezeigt
    // (Bericht 13.11.: „On this device · 412 files uploading“ ohne Server nach einem Notion-Import).
    const uploads = a && this.assets?.configured ? a.pending : 0;
    if (a && (uploads > 0 || a.downloading > 0 || a.failed > 0)) {
      s.assets = { uploads, downloads: a.downloading, failed: a.failed, tooLarge: a.tooLarge, missing: a.missing };
      if (uploads > 0 && a.lastError) s.assets.paused = a.lastError;
    }
    return s;
  }

  private postStatus() {
    const s = this.status();
    const key = JSON.stringify(s);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.opts.post({ type: "status", status: s });
  }
}
