// BSD-153: Gegenstück zum Store-Host im Hauptthread. Anfragen mit Antwort (Promise), Ereignisse als Zustand für
// React (`subscribe`/`getState`, passend zu useSyncExternalStore) und Seiten-Repliken: ein kleiner WorkspaceStore
// pro offener Seite, auf dem Editor und Lese-Ansicht arbeiten. Lokale Änderungen der Replik gehen an den Worker
// (der sie speichert und synct), Änderungen aus dem Worker kommen als `pageChanges` zurück.
import {
  recordKey,
  WorkspaceStore,
  type GraphFilter,
  type LibraryItem,
  type Outline,
  type Persistence,
  type RecordKeyString,
  type WireRecord,
} from "@based/core";
import type { ImportPayload, PackedImportPayload } from "./importer.js";
import { LayeredMap } from "./titleMap.js";
import type { ExportFile, PageExportFormat, HTMLExportChoice, ImportSummary, PrintDocument, WorkspaceExportFormat } from "./interop.js";
import type { DatedPage, DatedSource, DueItem } from "@based/brain/home";
import type { CallsQuery } from "./calls.js";
import type { CustomersQuery } from "./customers.js";
import { APART_TAKE_MS, type ApartEdit, type MeetingListItem, type UnlinkedMentionInfo } from "./protocol.js";
import type { AgentSnapshot, ChatInfo, ChatMeta, StoredChatEvent, ToolResult } from "@based/brain";
import type { LiveText } from "@based/sync";
import { withEdit } from "./apart.js";
import type { AgentAction } from "./agents.js";
import type { DriveAction } from "./drive.js";
import type { RichText, DriveSnapshot, HybridContentResult, HybridPageContent, HybridPendingPage, HybridStructureResult, HybridStructureWire, JSONValue, SearchFilters, SearchSort } from "@based/core";
import type { ChatDeleted, ChatLoaded, ToolCatalog } from "./chat.js";
import type { AssetGetResult, AssetInfo, Command, LocalModelAction, LocalModelInfo, LocalModelPurpose, DatabaseInfo, Endpoint, Event, GraphResult, HistoryContent, HistoryList, HistoryRestoreResult, InitResult, PageInfo, ConnectedItem, LinkObjectsResult, PageRecords, RelationCandidates, Request, RequestMessage, SearchResult, StatusInfo, SyncConfig, SyncedRecords } from "./protocol.js";

export interface ShellState {
  ready: boolean;
  outline: Outline | undefined;
  titles: ReadonlyMap<string, string>;
  status: StatusInfo;
  error?: string;
  /** Chats, zuletzt geänderte zuerst (`undefined`: noch nicht geladen). */
  chats?: readonly ChatInfo[];
  /** Aufträge, Runs, Projekte, Zeitpläne (`undefined`: noch nicht geladen). */
  agents?: AgentSnapshot;
  /** Drive: alle Dateien und Ordner, sobald der Bereich einmal geöffnet war. */
  drive?: DriveSnapshot;
  /** BSD-163: letzter Hinweis aus dem Worker (`id` zählt hoch, damit derselbe Text erneut erscheint). */
  notice?: { id: number; message: string };
}

const INITIAL: ShellState = { ready: false, outline: undefined, titles: new Map(), status: { state: "starting", persistent: false, canUndo: false, canRedo: false } };

export class RequestCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "RequestCancelled";
  }
}

/** BSD-336: Anfragen, die etwas speichern (Lesen, Suchen, Öffnen zählen nicht). */
const WRITE_TYPES = new Set(["command", "applyLocal", "commitImport", "importAsset", "assetPut", "ydocSave", "discardImport", "linkObjects", "unlinkObjects", "undoUnlink"]);
const READ_COMMANDS = new Set(["pageAncestors"]);
const READ_CALLS = new Set<CallsQuery["op"]>(["list", "get", "search", "contacts", "followUpSource"]);
const receiptWrites = new Set<AgentAction["op"]>(["calendarImport", "calendarChange", "saveCapture"]);
function isWrite(req: Request): boolean {
  if (req.type === "agents") return receiptWrites.has(req.action.op);
  // eventNotes can create a page, even though opening an existing occurrence is a read.
  if (req.type === "calls") return !READ_CALLS.has(req.q.op);
  if (!WRITE_TYPES.has(req.type)) return false;
  const op = (req as { op?: unknown; command?: { op?: unknown } }).command?.op ?? (req as { op?: unknown }).op;
  return !(req.type === "command" && typeof op === "string" && READ_COMMANDS.has(op));
}

const SLOW_REQUEST_MS = 1000;
const now = () => globalThis.performance?.now() ?? Date.now();
/** BSD-418: Name einer Anfrage für die Hänger-Analyse – Art und Operation, nie Inhalte. */
export function requestName(req: Request): string {
  const r = req as { type: string; op?: unknown; command?: { op?: unknown }; action?: { op?: unknown } };
  const op = r.command?.op ?? r.action?.op ?? r.op;
  return typeof op === "string" && /^[A-Za-z][\w-]{0,40}$/.test(op) ? `${r.type} ${op}` : r.type;
}

/** BSD-416: Teil von localStorage, den das Journal braucht (Tests: Map-basiert). */
export interface JournalStorage {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
export const JOURNAL_PREFIX = "based.unsavedJournal.";
const JOURNAL_MAX_CHARS = 2_000_000;

export class StoreClient {
  private nextID = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; t0: number; req: Request }>();
  private listeners = new Set<() => void>();
  private state: ShellState = INITIAL;
  /** Stand von `state.titles` (gleiches Objekt), auf den die nächsten Titeländerungen aufsetzen. */
  private titleMap = LayeredMap.of<string, string>();
  private replicas = new Map<string, PageReplica>();
  private lastSearch: number | undefined;
  /** Neue Gerätekennung (der Hauptthread speichert sie). */
  onDevice: ((node: string) => void) | undefined;
  /** BSD-418: Anfrage brauchte über 1 s (Operationsname ohne Inhalte, monotone Zeiten) – Hänger-Analyse. */
  onSlowRequest: ((op: string, t0: number, t1: number) => void) | undefined;
  /** Feedback 20. 11.: der Worker war lange mit `op` beschäftigt (`at` = Ende, Date.now()). */
  onBusy: ((op: string, ms: number, at: number) => void) | undefined;
  /** BSD-596: jede Nachricht des Workers (Antwort oder Ereignis) – Anlass für die Hänger-Messung. */
  onWorkerMessage: (() => void) | undefined;

  constructor(private readonly endpoint: Endpoint<Event, RequestMessage>) {
    endpoint.addEventListener("message", this.onMessage);
  }

  dispose() {
    this.endpoint.removeEventListener("message", this.onMessage);
    for (const p of this.pending.values()) p.reject(new RequestCancelled());
    this.pending.clear();
    this.writes.clear();
    this.checkSettled();
  }

  private settleWaiters: { upTo: number; resolve: () => void }[] = [];
  /** BSD-336: abgeschickte schreibende Anfragen ohne Antwort (noch nicht im Store-Tab gespeichert). */
  private writes = new Set<number>();

  /** BSD-336: Wie viele Änderungen noch unterwegs sind. Solange > 0, fragt das Fenster beim Neuladen/Schließen nach. */
  get unsavedWrites(): number {
    return this.writes.size;
  }

  /**
   * BSD-416: Beim Verlassen (pagehide) noch unbestätigte Editor-Änderungen (`applyLocal`) synchron sichern. WebKit
   * arbeitet die Warteschlange des Store-Workers langsamer ab; nach „sofort neu laden“ (und in der Tauri-Hülle, die
   * nicht nachfragt) gingen die letzten getippten Zeichen mit dem Worker unter. Die Records tragen ihre Stempel – der
   * nächste Start holt sie per `replayJournal` nach (nur wo neuer). Befehle (Seite anlegen …) kommen nicht ins
   * Journal; sie doppelt auszuführen wäre schlimmer. Gibt die Zahl der gesicherten Records zurück.
   */
  journalUnsaved(storage: JournalStorage | undefined, key = `${JOURNAL_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`): number {
    if (!storage) return 0;
    const byKey = new Map<string, WireRecord>();
    for (const id of [...this.writes].sort((a, b) => a - b)) {
      const req = this.pending.get(id)?.req;
      if (req?.type !== "applyLocal" || req.derived) continue;
      for (const r of req.upserts) byKey.set(recordKey(r), r);
    }
    if (byKey.size === 0) return 0;
    const text = JSON.stringify({ v: 1, at: Date.now(), upserts: [...byKey.values()] });
    if (text.length > JOURNAL_MAX_CHARS) return 0;
    try { storage.setItem(key, text); } catch { return 0; }
    return byKey.size;
  }

  /** BSD-416: Gesicherte Änderungen früherer Sitzungen nachholen (nach `init`), dann löschen. */
  async replayJournal(storage: JournalStorage | undefined): Promise<number> {
    if (!storage) return 0;
    let n = 0;
    const keys: string[] = [];
    try { for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k?.startsWith(JOURNAL_PREFIX)) keys.push(k); } } catch { return 0; }
    for (const k of keys.sort()) {
      let upserts: WireRecord[] = [];
      try {
        const v = JSON.parse(storage.getItem(k) ?? "null") as { v?: unknown; upserts?: unknown } | null;
        if (v?.v === 1 && Array.isArray(v.upserts)) upserts = v.upserts as WireRecord[];
      } catch { /* kaputt: verwerfen */ }
      if (upserts.length) {
        await this.request({ type: "applyLocal", pageID: "", upserts, deletions: [], lww: true });
        n += upserts.length;
      }
      try { storage.removeItem(k); } catch { /* gesperrt */ }
    }
    return n;
  }

  /**
   * BSD-335: Erfüllt, sobald jede bis jetzt abgeschickte Anfrage beantwortet ist. Der Store-Tab antwortet erst nach dem
   * (synchronen) Schreiben in SQLite/OPFS – danach übersteht die Änderung ein Neuladen. Vorher nicht: ein Befehl, der
   * beim Abbau der Seite noch in der Warteschlange des Workers liegt, geht mit dem Worker verloren (z. B. „Move to
   * Trash“ und sofort danach neu laden). Für Tests und für Stellen, die vor dem Verlassen auf den Speicherstand warten.
   */
  settled(): Promise<void> {
    const upTo = this.nextID - 1;
    if (![...this.pending.keys()].some((id) => id <= upTo)) return Promise.resolve();
    return new Promise((resolve) => this.settleWaiters.push({ upTo, resolve }));
  }

  private checkSettled() {
    if (!this.settleWaiters.length) return;
    const oldest = Math.min(Infinity, ...this.pending.keys());
    this.settleWaiters = this.settleWaiters.filter((w) => {
      if (oldest <= w.upTo) return true;
      w.resolve();
      return false;
    });
  }

  // MARK: Zustand für React

  getState = (): ShellState => this.state;

  /** Zählt hoch, wenn sich eine Zeile oder Aufnahme geändert hat – bewusst nicht im `ShellState`, damit nicht
   * jeder Zellwert die ganze App neu zeichnet (shell/useObjectRevision.ts). */
  objectRevision = 0;
  private readonly objectListeners = new Set<() => void>();
  subscribeObjects = (fn: () => void): (() => void) => {
    this.objectListeners.add(fn);
    return () => { this.objectListeners.delete(fn); };
  };

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<ShellState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Hinweis der Hülle an derselben Stelle wie die des Workers (components/Notice.tsx). */
  showNotice(message: string) { this.set({ notice: { id: (this.state.notice?.id ?? 0) + 1, message } }); }

  /** Hinweis schließen. */
  dismissNotice = () => { if (this.state.notice) { const { notice: _n, ...rest } = this.state; this.state = rest; for (const fn of this.listeners) fn(); } };

  title(id: string): string {
    return this.state.titles.get(id) ?? "Untitled";
  }

  // MARK: Nachrichten

  private onMessage = (e: { data: Event }) => {
    const ev = e.data;
    this.onWorkerMessage?.();
    switch (ev.type) {
      case "reply": {
        const p = this.pending.get(ev.id);
        if (!p) return;
        this.pending.delete(ev.id);
        this.writes.delete(ev.id);
        if (this.onSlowRequest) {
          const t1 = now();
          if (t1 - p.t0 >= SLOW_REQUEST_MS) this.onSlowRequest(requestName(p.req), p.t0, t1);
        }
        // A previous release in another tab can own the writer lock. Its older switch
        // replies with undefined for unknown actions. Never acknowledge a native transfer
        // or dismiss a write dialog without a receipt from the active workspace.
        if (ev.ok && p.req.type === "agents" && (receiptWrites.has(p.req.action.op) || p.req.action.op === "calendarTasks") && ev.result == null) {
          p.reject(new Error("An older Based window is managing this workspace. Save your work, close the other Based windows and reload."));
        } else if (ev.ok) p.resolve(ev.result);
        else p.reject(ev.cancelled ? new RequestCancelled() : new Error(ev.error));
        this.checkSettled();
        return;
      }
      case "outline": this.set({ outline: ev.outline }); return;
      case "titles": {
        // Nur die Änderungen kopieren, nicht alle Titel (LayeredMap; bei 120 000 Titeln ~20 ms je Taste im Titel).
        const changes = Object.entries(ev.titles).map(([id, t]) => [id, t || undefined] as const);
        this.titleMap = ev.full ? LayeredMap.of(changes.filter((c): c is readonly [string, string] => c[1] !== undefined)) : this.titleMap.with(changes);
        this.set({ titles: this.titleMap });
        return;
      }
      case "status": this.set({ status: ev.status }); return;
      case "busy": this.onBusy?.(ev.op, ev.ms, ev.at); return;
      case "device": this.onDevice?.(ev.node); return;
      case "apartEdits": for (const r of this.replicas.values()) void r.takeApart(ev.edits); return;
      case "liveText": this.onLiveText?.(ev.discard, ev.at); return;
      case "objects": this.objectRevision += 1; this.objectListeners.forEach((f) => f()); return;
      case "chats": this.set({ chats: ev.chats }); return;
      case "agents": this.set({ agents: ev.snapshot }); return;
      case "drive": this.set({ drive: ev.snapshot }); return;
      case "notice": this.set({ notice: { id: (this.state.notice?.id ?? 0) + 1, message: ev.message } }); return;
      case "pageChanges": this.replicas.get(ev.pageID)?.receive(ev.upserts, ev.deletions); return;
      case "localModelProgress": for (const f of this.modelProgress) f(ev); return;
    }
  };

  request<T>(req: Request): Promise<T> {
    const id = this.nextID++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, t0: now(), req });
      if (isWrite(req)) this.writes.add(id);
      this.endpoint.postMessage({ ...req, id } as RequestMessage);
    });
  }

  // MARK: API

  async init(opts: { device?: string; sync?: SyncConfig; opfs?: string } = {}): Promise<InitResult> {
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : undefined;
    const idea = params?.get("window") === "page" && params.get("capture") === "idea" && !params.has("guest");
    const shell = idea ? document.getElementById("root") : null;
    if (shell) { shell.inert = true; shell.hidden = true; }
    const mount = shell ? import("../capture/window.js") : undefined;
    const req: Request = { type: "init" };
    if (opts.device) req.device = opts.device;
    if (opts.sync) req.sync = opts.sync;
    if (opts.opfs) req.opfs = opts.opfs;
    try {
      const r = await this.request<InitResult>(req);
      this.set({ ready: true });
      if (shell && mount) (await mount).mountCapture(this, r.node);
      if (r.persistent && params && !params.has("guest") && !params.has("window") && typeof indexedDB !== "undefined") {
        void import("../capture/outbox.js").then(m => m.recoverIdeas(this, r.node)).catch(() => undefined);
      }
      return r;
    } catch (e) {
      if (shell) { shell.hidden = false; shell.inert = false; }
      this.set({ error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  command<T = unknown>(command: Command): Promise<T> {
    return this.request<T>({ type: "command", command });
  }

  /** Quick Find. Eine neuere Suche bricht die vorige ab (`undefined`). */
  async search(query: string, limit?: number, opts: { filters?: SearchFilters; sort?: SearchSort } = {}): Promise<SearchResult | undefined> {
    const req: Request = limit === undefined ? { type: "search", query } : { type: "search", query, limit };
    if (req.type === "search") {
      if (opts.filters && Object.keys(opts.filters).length) req.filters = opts.filters;
      if (opts.sort && opts.sort !== "bestMatch") req.sort = opts.sort;
    }
    const id = this.nextID;
    this.lastSearch = id;
    try {
      const r = await this.request<SearchResult>(req);
      return this.lastSearch === id ? r : undefined;
    } catch (e) {
      if (e instanceof RequestCancelled) return undefined;
      throw e;
    }
  }

  /** Laufende Suche abbrechen (Quick Find geschlossen). */
  cancelSearch() {
    this.lastSearch = undefined;
    void this.search("").catch(() => undefined);
  }

  warmSearch(): Promise<boolean> {
    return this.request<boolean>({ type: "warmSearch" });
  }

  declineServerChange(to: string): Promise<boolean> {
    return this.request<boolean>({ type: "setSync", decline: to });
  }

  setSync(sync: SyncConfig | undefined): Promise<boolean> {
    return this.request<boolean>(sync ? { type: "setSync", sync } : { type: "setSync" });
  }

  /**
   * Der Nutzer stimmt zu, dass der Stand dieses Geräts an den Server `to` übertragen und mit dessen Stand
   * zusammengeführt wird (`StatusInfo.serverChange`). `false`: Es wartet kein Wechsel zu dieser Adresse.
   */
  confirmServerChange(to: string): Promise<boolean> {
    return this.request<boolean>({ type: "confirmServerChange", to });
  }

  /** Versionsverlauf einer Seite (BSD-73): Liste (neueste zuerst), Inhalt einer Version, Wiederherstellen. */
  historyList(pageID: string): Promise<HistoryList> {
    return this.request<HistoryList>({ type: "history", action: { op: "list", pageID } });
  }

  historyContent(pageID: string, versionID: number): Promise<HistoryContent> {
    return this.request<HistoryContent>({ type: "history", action: { op: "content", pageID, versionID } });
  }

  historyRestore(pageID: string, versionID: number): Promise<HistoryRestoreResult> {
    return this.request<HistoryRestoreResult>({ type: "history", action: { op: "restore", pageID, versionID } });
  }

  /** Angaben zu Seiten für Erwähnungen (`null` = gibt es nicht). */
  pageInfo(ids: string[]): Promise<Record<string, PageInfo | null>> {
    return this.request({ type: "pageInfo", ids });
  }

  /** Seitensuche fürs @-Menü (nur Titel, im Worker). */
  findPages(query: string, limit?: number): Promise<PageInfo[]> {
    return this.request(limit === undefined ? { type: "findPages", query } : { type: "findPages", query, limit });
  }

  backlinks(pageID: string): Promise<PageInfo[]> {
    return this.request({ type: "backlinks", pageID });
  }

  /** Etappe 4: alles, was mit einem Ding verbunden ist (Relationen, Erwähnungen, Läufe …). */
  connected(id: string): Promise<ConnectedItem[]> {
    return this.request({ type: "connected", objectID: id });
  }

  /** Zwei Dinge von Hand verbinden (Connected-Panel). Gibt es die Verbindung schon, ändert sich nichts. */
  linkObjects(fromID: string, toID: string): Promise<LinkObjectsResult> {
    return this.request({ type: "linkObjects", fromID, toID });
  }

  /** Verbindung von Hand lösen; `false`, wenn es keine gab. Rückgängig mit „undo“. */
  unlinkObjects(fromID: string, toID: string): Promise<boolean> {
    return this.request({ type: "unlinkObjects", fromID, toID });
  }

  unlinkWithUndo(fromID: string, toID: string): Promise<string | undefined> {
    return this.request({ type: "unlinkObjects", fromID, toID, withUndo: true });
  }

  undoUnlink(token: string): Promise<boolean> {
    return this.request({ type: "undoUnlink", token });
  }

  /** Ein Synced-Block-Original in die offene Replik von `pageID` holen (für „Paste synced block“). */
  async includeSynced(pageID: string, source: string): Promise<boolean> {
    const r = await this.request<SyncedRecords>({ type: "includeSynced", pageID, source });
    if (r.records.length) this.replicas.get(pageID)?.receive(r.records, []);
    return r.found;
  }

  /** BSD-212: Datenbank für „Linked view of database“ in die Replik von `pageID` holen. */
  async includeDatabase(pageID: string, databaseID: string): Promise<boolean> {
    const r = await this.request<SyncedRecords>({ type: "includeDatabase", pageID, databaseID });
    if (r.records.length) this.replicas.get(pageID)?.receive(r.records, []);
    return r.found;
  }

  /**
   * BSD-666: Zeilen einer Relations-Ziel-Datenbank für den Picker (nach Titel). Die Zeilen kommen in die Replik von
   * `pageID`, bevor die IDs zurückkommen: Auswählen schreibt dort.
   */
  async relationCandidates(pageID: string, databaseID: string, query: string, limit?: number, exclude?: string[]): Promise<string[]> {
    const r = await this.request<RelationCandidates>({ type: "relationCandidates", pageID, databaseID, query, ...(limit === undefined ? {} : { limit }), ...(exclude?.length ? { exclude } : {}) });
    if (r.records.length) this.replicas.get(pageID)?.receive(r.records, []);
    return r.ids;
  }

  /** BSD-666: nur den Record einer Datenbank (neues Relationsziel) in die Replik von `pageID` holen, ohne ihre Zeilen. */
  async relationTarget(pageID: string, databaseID: string): Promise<boolean> {
    const r = await this.request<RelationCandidates>({ type: "relationCandidates", pageID, databaseID, query: "", limit: 0 });
    if (r.records.length) this.replicas.get(pageID)?.receive(r.records, []);
    return r.found;
  }

  /** BSD-212: Datenbanken nach Titel (Auswahl „Linked view of database“). */
  listDatabases(query: string, limit?: number): Promise<DatabaseInfo[]> {
    return this.request({ type: "listDatabases", query, ...(limit === undefined ? {} : { limit }) });
  }

  /** BSD-90: unverlinkte Erwähnungen einer Seite. */
  unlinkedMentions(pageID: string): Promise<UnlinkedMentionInfo[]> {
    return this.request({ type: "unlinkedMentions", pageID });
  }

  /** BSD-281: alle Meetings (Library-Reiter „Meetings“). */
  meetings(): Promise<MeetingListItem[]> {
    return this.request({ type: "meetings" });
  }

  /** Bereich Calls: Anfragen und Änderungen (worker/calls.ts). */
  calls<T>(q: CallsQuery): Promise<T> {
    return this.request({ type: "calls", q });
  }

  /** Bereich Customers: Anfragen und Änderungen (worker/customers.ts). */
  customers<T>(q: CustomersQuery): Promise<T> {
    return this.request({ type: "customers", q });
  }

  /** BSD-278: fällige Aufgaben aus den Datenbanken für den rechten Bogen der Startseite. */
  dueItems(fromMs: number, toMs: number, limit?: number): Promise<DueItem[]> {
    return this.request({ type: "dueItems", fromMs, toMs, ...(limit ? { limit } : {}) });
  }

  /** Kalender: Datenbanken mit Datum, deren Seiten dort stehen können, und ihre Seiten im Fenster. */
  datedSources(): Promise<DatedSource[]> {
    return this.request({ type: "datedSources" });
  }
  datedPages(fromMs: number, toMs: number, databaseIDs: string[]): Promise<DatedPage[]> {
    return this.request({ type: "datedPages", fromMs, toMs, databaseIDs });
  }

  /** Startseite: offene Aufgaben ohne Datum aus dem Tracker des Bereichs Tasks (Gruppe „No date“). */
  openTasks(): Promise<DueItem[]> {
    return this.request({ type: "openTasks" });
  }

  /** Startseite: fällige Zeile abhaken; `false`, wenn ihre Datenbank keinen Erledigt-Wert kennt. Rückgängig mit „undo“. */
  completeDue(rowID: string): Promise<boolean> {
    return this.request({ type: "completeDue", rowID });
  }

  /** Startseite (BSD-686): offene Kästchen aus allen Seiten, zuletzt geänderte zuerst. */
  openTodos(limit?: number): Promise<{ items: DueItem[]; total: number }> {
    return this.request(limit === undefined ? { type: "openTodos" } : { type: "openTodos", limit });
  }

  /** Startseite: ein Kästchen in seiner Seite abhaken. Rückgängig mit „undo“. */
  completeTodo(blockID: string): Promise<boolean> {
    return this.request({ type: "completeTodo", blockID });
  }

  /** Startseite: aus einem Kästchen eine Aufgabe im Bereich Tasks machen (mit der Seite verbunden, Kästchen abgehakt). */
  todoToTask(blockID: string): Promise<string> {
    return this.request({ type: "todoToTask", blockID });
  }

  // MARK: Agenten (BSD-195/196/160)

  /** Eine Anfrage an die Agenten-Records im Worker (worker/agents.ts). */
  agents<T>(action: AgentAction): Promise<T> {
    return this.request<T>({ type: "agents", action });
  }

  /** Stand laden; danach hält der Worker ihn über `agents`-Ereignisse aktuell. */
  async agentSnapshot(): Promise<AgentSnapshot> {
    const snapshot = await this.agents<AgentSnapshot>({ op: "snapshot" });
    this.set({ agents: snapshot });
    return snapshot;
  }

  // MARK: Drive (Dateien und Ordner, worker/drive.ts)

  drive<T>(action: DriveAction): Promise<T> {
    return this.request<T>({ type: "drive", action });
  }

  /** Stand laden; danach hält der Worker ihn über `drive`-Ereignisse aktuell. */
  async driveSnapshot(): Promise<DriveSnapshot> {
    const snapshot = await this.drive<DriveSnapshot>({ op: "snapshot" });
    this.set({ drive: snapshot });
    return snapshot;
  }

  // MARK: Chats (BSD-159)

  /** Chat-Liste laden; danach hält der Worker sie über `chats`-Ereignisse aktuell. */
  async chatList(): Promise<ChatInfo[]> {
    const chats = await this.request<ChatInfo[]>({ type: "chat", action: { op: "list" } });
    this.set({ chats });
    return chats;
  }

  chatCreate(title?: string): Promise<ChatInfo> {
    return this.request<ChatInfo>({ type: "chat", action: title ? { op: "create", title } : { op: "create" } });
  }

  searchChats(q: string, titlesOnly: boolean, limit?: number) {
    return this.request<import("../chat/search.js").ChatHit[]>({ type: "chat", action: { op: "searchChats", q, titlesOnly, ...(limit ? { limit } : {}) } });
  }

  chatLoad(id: string): Promise<ChatLoaded> {
    return this.request<ChatLoaded>({ type: "chat", action: { op: "load", id } });
  }

  chatSave(id: string, base: number, events: StoredChatEvent[], meta?: ChatMeta, expectedEvents?: number): Promise<{ events: number }> {
    return this.request<{ events: number }>({ type: "chat", action: { op: "save", id, base, events, ...(meta ? { meta } : {}), ...(expectedEvents !== undefined ? { expectedEvents } : {}) } });
  }

  chatRename(id: string, title: string): Promise<void> {
    return this.request<void>({ type: "chat", action: { op: "rename", id, title } });
  }

  chatPin(id: string, pinned: boolean): Promise<void> {
    return this.request<void>({ type: "chat", action: { op: "pin", id, pinned } });
  }

  chatFork(id: string, upTo: number, title?: string): Promise<ChatInfo> {
    return this.request<ChatInfo>({ type: "chat", action: title ? { op: "fork", id, upTo, title } : { op: "fork", id, upTo } });
  }

  chatDelete(id: string): Promise<ChatDeleted> {
    return this.request<ChatDeleted>({ type: "chat", action: { op: "delete", id } });
  }

  chatToolSpecs(): Promise<ToolCatalog> {
    return this.request<ToolCatalog>({ type: "chat", action: { op: "toolSpecs" } });
  }

  workspaceJob(job: import("../shell/workspaceJobs.js").Job, input: JSONValue, options: { preview?: boolean; undo?: string } = {}): Promise<ToolResult> {
    return this.request({ type: "chat", action: { op: "human", job, input, ...options } });
  }

  chatPreview(name: string, input: JSONValue): Promise<string | undefined> {
    return this.request({ type: "chat", action: { op: "preview", name, input } });
  }

  /** Ein Agent-Werkzeug im Worker ausführen (eine Transaktion auf dem echten Store). */
  chatTool(name: string, input: JSONValue): Promise<ToolResult> {
    return this.request<ToolResult>({ type: "chat", action: { op: "tool", name, input } });
  }

  /** „Undo“ an einer Agenten-Aktion: genau diesen Schritt zurücknehmen. */
  chatUndoTool(token: string): Promise<ToolResult> {
    return this.request<ToolResult>({ type: "chat", action: { op: "undoTool", token } });
  }

  /** BSD-245: Pfade einer Seite für Pfad-Regeln (worker/chat.ts). */
  chatPagePaths(id: string): Promise<string[]> {
    return this.request<string[]>({ type: "chat", action: { op: "pagePaths", id } });
  }

  chatImportLegacy(): Promise<ChatInfo[]> {
    return this.request<ChatInfo[]>({ type: "chat", action: { op: "importLegacy" } });
  }

  syncNow(): Promise<boolean> {
    return this.request<boolean>({ type: "syncNow" });
  }

  /** Vorbereiteten Import (Import-Worker) im Store schreiben. */
  /** BSD-254: eine Datei eines laufenden Imports ablegen (vor `commitImport`). */
  importAsset(a: { id: string; name: string; mime?: string; data: Uint8Array }): Promise<boolean> {
    return this.request<boolean>(a.mime ? { type: "importAsset", assetID: a.id, name: a.name, mime: a.mime, bytes: a.data } : { type: "importAsset", assetID: a.id, name: a.name, bytes: a.data });
  }

  /** BSD-283: abgebrochener Import – schon abgelegte, unbenutzte Dateien wieder entfernen. */
  discardImport(): Promise<number> {
    return this.request<number>({ type: "discardImport" });
  }

  /** BSD-317: Schritte des Hybrid-Notion-Imports im Store-Worker (Dateien vorher über `importAsset`). */
  hybridStructure(wire: HybridStructureWire, parent?: string): Promise<HybridStructureResult> {
    return this.request<HybridStructureResult>(parent ? { type: "hybridStructure", wire, parent } : { type: "hybridStructure", wire });
  }
  hybridPending(): Promise<HybridPendingPage[]> {
    return this.request<HybridPendingPage[]>({ type: "hybridPending" });
  }
  hybridContent(batch: HybridPageContent[]): Promise<HybridContentResult> {
    return this.request<HybridContentResult>({ type: "hybridContent", batch });
  }

  commitImport(payload: ImportPayload | PackedImportPayload, parent?: string): Promise<ImportSummary> {
    return this.request<ImportSummary>(parent ? { type: "commitImport", payload, parent } : { type: "commitImport", payload });
  }

  exportPage(pageID: string, format: PageExportFormat, html?: HTMLExportChoice): Promise<ExportFile> {
    return this.request<ExportFile>({ type: "exportPage", pageID, format, ...(html ? { html } : {}) });
  }

  exportWorkspace(format: WorkspaceExportFormat, html?: HTMLExportChoice): Promise<ExportFile> {
    return this.request<ExportFile>({ type: "exportWorkspace", format, ...(html ? { html } : {}) });
  }

  /** Druckansicht einer Seite (HTML mit eingebetteten Bildern und Druck-Regeln). */
  printPage(pageID: string, css?: string): Promise<PrintDocument> {
    return this.request<PrintDocument>({ type: "printPage", pageID, ...(css ? { css } : {}) });
  }

  /** Alle Einträge für die Library (Seiten, Datenbanken, Zeilen). */
  library(includeCRM = false): Promise<LibraryItem[]> {
    return this.request<LibraryItem[]>({ type: "library", includeCRM });
  }

  /** Seitengraph, im Worker gebaut und zugeschnitten. */
  graph(filter?: GraphFilter): Promise<GraphResult> {
    return this.request<GraphResult>({ type: "graph", ...(filter ? { filter } : {}) });
  }

  /** Datei speichern (BSD-78): liegt danach auf diesem Gerät und wird zum Sync-Server hochgeladen. */
  /** BSD-220: gespeicherter Y-Zustand einer Dokument-Wurzel (Editor). */
  /** BSD-252: hat die Seite lokale Änderungen, die noch nicht beim Server sind? */
  /** BSD-231: Fortschritt beim Laden lokaler Modelle (Einstellungen). */
  readonly modelProgress = new Set<(p: Extract<Event, { type: "localModelProgress" }>) => void>();

  /**
   * BSD-231 Teil 2c: lokale Modelle – Status, laden (nur mit Einwilligung für den Zweck; sonst keine Anfrage und ein
   * Fehler „… models are off“), abbrechen, entfernen. Antwort: Katalog mit Stand; Fortschritt über `modelProgress`.
   */
  localModels(action: LocalModelAction, consent: readonly LocalModelPurpose[]): Promise<LocalModelInfo[]> {
    return this.request<LocalModelInfo[]>({ type: "localModels", action, consent: [...consent] });
  }

  /** Vor einem Push: getrennten Echtzeit-Text abgleichen oder verwerfen (editorSlot.tsx). */
  onLiveText: ((discard: boolean, at: number) => void) | undefined;

  /** Texte, die über Echtzeit-Text hinausgingen (Ausgangsstand für das Zusammenführen). */
  liveTextSent(texts: readonly LiveText[], confirmed: boolean): Promise<boolean> {
    return this.request<boolean>({ type: "liveTextSent", texts, confirmed });
  }

  liveTextWaiting(tab: string, waiting: boolean): Promise<boolean> {
    return this.request<boolean>({ type: "liveTextWaiting", tab, waiting });
  }

  pendingLocal(rootID: string): Promise<boolean> {
    return this.request<boolean>({ type: "pendingLocal", rootID });
  }

  async ydocLoad(rootID: string): Promise<Uint8Array | undefined> {
    return (await this.request<Uint8Array | null>({ type: "ydocLoad", rootID })) ?? undefined;
  }

  ydocSave(rootID: string, state: Uint8Array): Promise<boolean> {
    return this.request<boolean>({ type: "ydocSave", rootID, state });
  }

  assetPut(name: string, bytes: ArrayBuffer, mime?: string): Promise<AssetInfo> {
    return this.request<AssetInfo>(mime ? { type: "assetPut", name, mime, bytes } : { type: "assetPut", name, bytes });
  }

  /** Bytes einer Datei: lokal, sonst vom Sync-Server geholt. */
  assetGet(id: string): Promise<AssetGetResult> {
    return this.request<AssetGetResult>({ type: "assetGet", asset: id });
  }

  /** Replik einer Seite öffnen; mehrfaches Öffnen teilt dieselbe Replik (Referenzzählung). */
  async openPage(pageID: string): Promise<PageReplica> {
    const existing = this.replicas.get(pageID);
    if (existing) {
      existing.refs += 1;
      return existing;
    }
    const data = await this.request<PageRecords>({ type: "openPage", pageID });
    const again = this.replicas.get(pageID);
    if (again) {
      again.refs += 1;
      return again;
    }
    const r = new PageReplica(this, data);
    this.replicas.set(pageID, r);
    return r;
  }

  /**
   * Nach einem Wechsel des Store-Tabs (tabs.ts): der neue Host kennt die offenen Seiten nicht. Jede Replik holt sich
   * ihre Seite neu; offene Anfragen schickt die Verbindung selbst noch einmal.
   */
  async resync(): Promise<void> {
    await Promise.all([...this.replicas.values()].map(async (r) => {
      try {
        const data = await this.request<PageRecords>({ type: "openPage", pageID: r.pageID });
        if (this.replicas.get(r.pageID) === r) r.reset(data.records);
      } catch {
        // Seite weg oder Store nicht bereit: die Replik behält ihren Stand
      }
    }));
  }

  /** Wann (ms) der Schritt entstand, den eine offene Seite als Nächstes zurücknähme bzw. wiederholte. */
  pageStepAt(kind: "undo" | "redo"): number | undefined {
    const at = [...this.replicas.values()].flatMap((r) => r.store.stepTime(kind) ?? []);
    // Uhr des Stores: Sekunden seit 2001
    return at.length ? ((kind === "undo" ? Math.max(...at) : Math.min(...at)) + 978_307_200) * 1000 : undefined;
  }

  /** @internal */
  _release(r: PageReplica) {
    if (this.replicas.get(r.pageID) !== r) return;
    this.replicas.delete(r.pageID);
    void this.request({ type: "closePage", pageID: r.pageID }).catch(() => undefined);
  }
}

/** Speicher der Replik: lädt die Records der Seite, schreibt nichts (der Worker speichert). */
class ReplicaPersistence implements Persistence {
  constructor(private records: WireRecord[]) {}
  loadAll(): WireRecord[] {
    const r = this.records;
    this.records = [];
    return r;
  }
  write(): void {}
  tombstone(): undefined {
    return undefined;
  }
}

/**
 * Replik einer Seite im Hauptthread: ein WorkspaceStore mit der Seite und allem darin (Zeilen, Datenbanken,
 * Ansichten). Editor und Datenbank-Ansicht arbeiten darauf wie auf dem echten Store; der Worker ist die Quelle.
 */
export class PageReplica {
  readonly pageID: string;
  readonly store: WorkspaceStore;
  refs = 1;
  /** Gesendet, aber noch nicht bestätigt: Echos davon überschreiben neuere Eingaben nicht. */
  // Records are immutable. Retain references, send only prior versions of edited records.
  private baseline = new Map<RecordKeyString, WireRecord>();
  private inflight = new Map<RecordKeyString, number>();
  private unobserve: () => void;
  /** Letzter Fehler beim Speichern (z. B. schreibgeschützt). */
  lastError: string | undefined;

  constructor(private readonly client: StoreClient, data: PageRecords) {
    this.pageID = data.pageID;
    for (const r of data.records) this.baseline.set(recordKey(r), r);
    // BSD-30: gleiche Form wie der Worker – so schickt eine Schema-Änderung nur die geänderte Property zurück
    this.store = new WorkspaceStore({ node: data.node, persistence: new ReplicaPersistence(data.records), propertyRecords: data.propertyRecords === true, resumeClock: false });
    this.unobserve = this.store.observe((c) => {
      if (c.origin !== "local" && c.origin !== "undo" && c.origin !== "redo" && c.origin !== "derived") return;
      const upserts: WireRecord[] = [];
      const deletions: RecordKeyString[] = [];
      // BSD-30: nur was wirklich geschrieben wurde (nicht die bloß benachrichtigte Datenbank einer Property)
      const sent = c.notified?.length ? c.keys.filter((k) => !c.notified!.includes(k)) : c.keys;
      for (const key of sent) {
        const r = this.store.record(key);
        // BSD-604: ohne structuredClone – Records im Store werden nie an Ort und Stelle geändert, und postMessage
        // kopiert ohnehin (bei 100 000 Zeilen kostete die doppelte Kopie ~150 ms am Stück)
        if (r) upserts.push(r);
        else deletions.push(key);
        this.inflight.set(key, (this.inflight.get(key) ?? 0) + 1);
      }
      const done = () => {
        for (const key of sent) {
          const n = (this.inflight.get(key) ?? 1) - 1;
          if (n <= 0) this.inflight.delete(key);
          else this.inflight.set(key, n);
        }
      };
      const expected = sent.flatMap(key => this.baseline.get(key) ?? []);
      for (const r of upserts) this.baseline.set(recordKey(r), r);
      for (const key of deletions) this.baseline.delete(key);
      const req: Request = { type: "applyLocal", pageID: this.pageID, upserts, deletions };
      if (this.applying) req.apart = this.applying;
      if (expected.length && c.origin !== "derived") req.expected = expected;
      if (c.origin === "derived") req.derived = true;
      if (c.origin !== "derived" && this.store.liveText.size > 0) {
        const live = upserts.flatMap((r) => (r.kind === "block" && [...this.store.liveText].some((writes) => writes(r.data.id)) ? [r.data.id] : []));
        if (live.length > 0) req.live = live;
      }
      this.client.request(req).then(
        () => {
          this.lastError = undefined;
          done();
        },
        (e: Error) => {
          this.lastError = e.message;
          // Nicht angenommen: die nächste Änderung geht wieder vom letzten gemeinsamen Stand aus. Sonst beriefe sie sich
          // auf eine Fassung, die es nur hier gibt, und bliebe für immer ungespeichert.
          for (const before of expected) {
            const key = recordKey(before);
            if (upserts.includes(this.baseline.get(key)!)) this.baseline.set(key, before);
          }
          done();
        },
      );
    });
  }

  private closed = false;
  /** Gerade läuft die Übernahme dieser Änderungen aus dem Worker. */
  private applying: number[] | undefined;

  /** Was ein Agent im Worker an einem Text geändert hat, den dieses Fenster über Echtzeit-Text schreibt. */
  async takeApart(offered: readonly { key: number; id: string }[]) {
    const mine = offered.filter((e) => [...this.store.liveText].some((writes) => writes(e.id))).map((e) => e.key);
    if (mine.length === 0) return;
    const asked = Date.now();
    const edits = await this.client.request<ApartEdit[]>({ type: "apartTake", keys: mine }).catch(() => []);
    // Inzwischen geschlossen: Der Worker bietet sie einem anderen Fenster an oder schreibt sie selbst.
    // Ebenso, wenn dieses Fenster so lange eingefroren war, dass sie schon weitergegeben sind.
    if (edits.length === 0 || this.closed || Date.now() - asked > APART_TAKE_MS - 1000) return;
    const texts = new Map<string, RichText | undefined>();
    for (const e of edits) {
      const text = texts.has(e.id) ? texts.get(e.id) : this.store.blocks.get(e.id)?.text;
      texts.set(e.id, withEdit(e, text));
    }
    const before = this.store.revision;
    this.applying = edits.map((e) => e.key);
    try {
      this.store.transact("Edit", (tx) => {
        for (const [id, text] of texts) tx.update(id, (b) => { if (text === undefined) delete b.text; else b.text = text; });
      }, { undoable: false });
    } finally {
      this.applying = undefined;
    }
    if (this.store.revision === before) await this.client.request({ type: "apartDone", keys: edits.map((e) => e.key) }).catch(() => undefined);
  }

  /** Änderungen aus dem Worker übernehmen (Sync, Seitenleiste, Bestätigung eigener Änderungen). */
  receive(upserts: WireRecord[], deletions: RecordKeyString[]) {
    const take = upserts.filter((r) => {
      const key = recordKey(r);
      if (!this.inflight.has(key)) return true;
      // eigenes Echo: nur den Stempel übernehmen, wenn der Inhalt schon stimmt; sonst kommt unsere neuere Fassung noch
      return WorkspaceStore.sameContent(this.store.record(key), r);
    });
    const del = deletions.filter((k) => !this.inflight.has(k));
    for (const r of take) this.baseline.set(recordKey(r), r);
    for (const key of del) this.baseline.delete(key);
    if (take.length || del.length) this.store.applyRemote(take, del);
  }

  /** Vollständiger Stand der Seite (nach einem Wechsel des Store-Tabs): übernehmen, Fehlendes entfernen. */
  reset(records: WireRecord[]) {
    const have = new Set(records.map(recordKey));
    const gone: RecordKeyString[] = [];
    const s = this.store;
    for (const b of s.blocks.values()) gone.push(recordKey({ kind: "block", data: b }));
    for (const d of s.databases.values()) gone.push(recordKey({ kind: "database", data: d }));
    for (const v of s.views.values()) gone.push(recordKey({ kind: "view", data: v }));
    for (const p of s.properties.values()) gone.push(recordKey({ kind: "property", data: p }));
    this.receive(records, gone.filter((k) => !have.has(k)));
  }

  close() {
    this.refs -= 1;
    if (this.refs > 0) return;
    // Erst nach dem aktuellen Abbau freigeben: React räumt die Seite vor dem Editor auf, und der Editor schreibt beim
    // Schließen seine gesammelten Änderungen (DocSession.close → flush). Ohne Aufschub gingen die verloren.
    setTimeout(() => {
      if (this.refs > 0) return;
      this.closed = true;
      this.unobserve();
      this.client._release(this);
    }, 0);
  }
}
