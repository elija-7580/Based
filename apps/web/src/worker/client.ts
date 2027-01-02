// BSD-153: Gegenstück zum Store-Host im Hauptthread. Anfragen mit Antwort (Promise), Ereignisse als Zustand für
// React (`subscribe`/`getState`, passend zu useSyncExternalStore) und Seiten-Repliken: ein kleiner WorkspaceStore
// pro offener Seite, auf dem Editor und Lese-Ansicht arbeiten. Lokale Änderungen der Replik gehen an den Worker
// (der sie speichert und synct), Änderungen aus dem Worker kommen als `pageChanges` zurück.
import { workspaceKey } from "../shell/localWorkspace.js";
import { isIdeaWindow } from "../capture/ideaWindow.js";
import { AwayClock } from "./awayClock.js";
import {
  type GraphFilter,
  type LibraryItem,
  type Outline,
  type WireRecord,
  type RecordKeyString,
} from "@based/core";
import type { ImportPayload, PackedImportPayload } from "./importer.js";
import type { PageReplica } from "./pageReplica.js";
export type { PageReplica } from "./pageReplica.js";
import { LayeredMap } from "./titleMap.js";
import { reuse } from "./reuse.js";
import type { ExportFile, PageExportFormat, HTMLExportChoice, ImportSummary, PrintDocument, WorkspaceExportFormat } from "./interop.js";
import type { DatedPage, DatedSource, DueItem } from "@based/brain/home";
import type { CallsQuery } from "./calls.js";
import type { CustomersQuery } from "./customers.js";
import type { MeetingListItem, UnlinkedMentionInfo } from "./protocol.js";
import type { AgentSnapshot, ChatInfo, ChatMeta, StoredChatEvent, ToolResult } from "@based/brain";
import type { LiveText } from "@based/sync";
import type { AgentAction } from "./agents.js";
import type { DriveAction } from "./drive.js";
import type { DriveSnapshot, HybridContentResult, HybridPageContent, HybridPendingPage, HybridStructureResult, HybridStructureWire, ImportPlace, JSONValue, ResolvedPlace, SearchFilters, SearchSort } from "@based/core";
import type { WorkspaceStore } from "@based/core";
import type { ChatDeleted, ChatLoaded, ToolCatalog } from "./chat.js";
import type { AssetGetResult, AssetInfo, Command, LocalModelAction, LocalModelInfo, LocalModelPurpose, DatabaseInfo, Endpoint, Event, GraphResult, HistoryContent, HistoryList, HistoryRestoreResult, InitResult, PageInfo, ConnectedItem, LinkObjectsResult, PageRecords, RelationCandidates, Request, RequestMessage, SearchHabits, SearchResult, StatusInfo, SyncConfig, SyncedRecords } from "./protocol.js";

import { EditSetAside, keptNotice, packEdits, recordKeyOf, unpackEdits, writtenOnly, unsavedEdits, type Kept, type UnsavedEdit } from "./unsavedEdits.js";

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
  notice?: ShellNotice | undefined;
}
/** `lasting`: bleibt stehen, bis ihn jemand schließt. `page`: die Seite, die er nennt. */
export interface ShellNotice { id: number; message: string; lasting?: boolean; page?: string }

const INITIAL: ShellState = { ready: false, outline: undefined, titles: new Map(), status: { state: "starting", persistent: false, canUndo: false, canRedo: false } };

export class RequestCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "RequestCancelled";
  }
}

/** BSD-336: Anfragen, die etwas speichern (Lesen, Suchen, Öffnen zählen nicht). */
const WRITE_TYPES = new Set(["command", "applyLocal", "commitImport", "importAsset", "assetPut", "ydocSave", "discardImport", "linkObjects", "unlinkObjects", "undoUnlink",
  "completeDue", "completeTodo", "todoToTask", "hybridStructure", "hybridContent", "importTemplates"]);
const READ_COMMANDS = new Set(["pageAncestors", "pageDeleted", "unsentText", "templates", "templatePreview", "templateEntries"]);
const READ_CALLS = new Set<CallsQuery["op"]>(["list", "get", "search", "contacts", "followUpSource"]);
const receiptWrites = new Set<AgentAction["op"]>(["calendarImport", "calendarChange", "saveCapture"]);
/** Was Agenten, Chat, Drive und Brain nur lesen. Alles andere zählt als Änderung: Eine neue Aktion fragt lieber einmal zu viel nach (C18-7). */
const AGENT_READS = new Set<AgentAction["op"]>(["snapshot", "finishedSince", "runBrainSpecs", "calendarRange", "calendarTasks", "calendarIndex", "taskEvents", "calendarEvent",
  "tasks", "task", "planningContext", "runs", "run", "taskAssignees", "searchTasks", "searchRuns", "pendingReviews", "requests", "main", "agents", "company", "runActivity", "scheduleActivity",
  "conversation", "runOfRow", "rowOfRun", "runWritten", "projects", "projectTasks", "projectsWork", "projectViews", "projectLinks", "projectRoadmap", "briefingScope", "readBriefing", "contextPack", "plans", "schedules", "taskActivity", "codingTask", "codingBrief", "workflow",
  "taskSubtasks", "callTasks", "databaseProperties", "connections", "homePriorities",
  // Läuft von selbst alle paar Minuten und kommt beim nächsten Start wieder.
  "inboxSync", "routinesFlush", "reconcileDelegations", "suggestionsRefresh"]);
const CHAT_WRITES = new Set(["create", "save", "rename", "pin", "fork", "delete", "undoTool", "importLegacy", "tool"]);
const BRAIN_WRITES = new Set(["saveSkill", "setSkillEnabled", "importSkills", "saveMemory", "correctMemory", "saveOwn", "undoOwn", "saveStyle", "forgetLearned", "importMemories", "ensure", "tool"]);
function isWrite(req: Request): boolean {
  if (req.type === "agents") return req.action.op === "pageDiscussion" ? !!req.action.message : req.action.op === "notionComments" ? req.action.call.k === "write" : !AGENT_READS.has(req.action.op);
  if (req.type === "chat") return req.action.op === "human" ? !req.action.preview : CHAT_WRITES.has(req.action.op);
  if (req.type === "brain") return BRAIN_WRITES.has(req.action.op);
  if (req.type === "drive") return req.action.op !== "snapshot";
  if (req.type === "history") return req.action.op === "restore";
  // eventNotes can create a page, even though opening an existing occurrence is a read.
  if (req.type === "calls") return !READ_CALLS.has(req.q.op);
  if (!WRITE_TYPES.has(req.type)) return false;
  const op = (req as { op?: unknown; command?: { op?: unknown } }).command?.op ?? (req as { op?: unknown }).op;
  return !(req.type === "command" && typeof op === "string" && READ_COMMANDS.has(op));
}

/**
 * BSD-254: Import mit vorab abgelegten Dateien. Welche Datei wohin gehört, merkt sich das Fenster: Mehrere Importe zugleich
 * stören sich nicht, und ein Wechsel des Store-Tabs verliert keine Zuordnung.
 */
export class ImportRun {
  private readonly id = crypto.randomUUID();
  private readonly hashes = new Map<string, string>();
  constructor(private readonly request: <T>(req: Request) => Promise<T>) {}

  /** Eine Datei ablegen; danach dürfen Seiten auf sie zeigen. */
  async asset(a: { id: string; name: string; mime?: string; data: Uint8Array }): Promise<void> {
    this.hashes.set(a.id, await this.request<string>({ type: "importAsset", run: this.id, name: a.name, ...(a.mime ? { mime: a.mime } : {}), bytes: a.data }));
  }
  /** BSD-283: abgebrochen – schon abgelegte, unbenutzte Dateien wieder entfernen. */
  discard(): Promise<number> {
    this.hashes.clear();
    return this.request<number>({ type: "discardImport", run: this.id });
  }
  /** Vorbereiteten Import (Import-Worker) schreiben. */
  commit(payload: ImportPayload | PackedImportPayload): Promise<ImportSummary> {
    return this.request<ImportSummary>({ type: "commitImport", payload, run: this.id, assets: this.hashes });
  }
  /** BSD-317: Schritte des Hybrid-Notion-Imports. */
  structure(wire: HybridStructureWire): Promise<HybridStructureResult> {
    return this.request<HybridStructureResult>({ type: "hybridStructure", wire, assets: this.hashes });
  }
  content(batch: HybridPageContent[]): Promise<HybridContentResult> {
    return this.request<HybridContentResult>({ type: "hybridContent", batch, assets: this.hashes });
  }
}

/** Die Einträge mit Titel, ohne Zwischenliste (beim Start sind es alle des Workspace). */
function* titled(titles: Record<string, string>): Generator<[string, string]> {
  for (const id in titles) if (titles[id]) yield [id, titles[id]];
}

const SLOW_REQUEST_MS = 1000;
/** So lange sammelt der Client beim Öffnen Meldungen für ein gemeinsames Zeichnen (`ready` wartet nicht darauf). */
const OPENING_MS = 50;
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
export const JOURNAL_PREFIX = workspaceKey("based.unsavedJournal.");
const JOURNAL_MAX_CHARS = 2_000_000;

/** Ein Journal (`journalUnsaved`), auch das einer älteren Version ohne `edits` oder ohne Kennungen. Kaputtes ist leer. */
function readJournal(storage: JournalStorage, key: string): { at: number | undefined; edits: UnsavedEdit[] } {
  try {
    const v = JSON.parse(storage.getItem(key) ?? "null") as { v?: unknown; at?: unknown; upserts?: unknown; edits?: unknown } | null;
    const at = typeof v?.at === "number" ? v.at : undefined;
    if (v?.v !== 1 || !Array.isArray(v.upserts)) return { at, edits: [] };
    const upserts = v.upserts as WireRecord[];
    return { at, edits: Array.isArray(v.edits)
      ? unpackEdits(upserts, v.edits as Parameters<typeof unpackEdits>[1]).map((e, i) => ({ ...e, id: e.id ?? `${key}-${i}` }))
      : upserts.length ? [{ expected: [], upserts, deletions: [], seen: [] }] : [] };
  } catch {
    return { at: undefined, edits: [] };
  }
}

export class StoreClient {
  private nextID = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; t0: number; away: number; req: Request }>();
  private readonly awayClock = new AwayClock(now, () => this.pending.size > 0);
  private listeners = new Set<() => void>();
  private state: ShellState = INITIAL;
  /** Stand von `state.titles` (gleiches Objekt), auf den die nächsten Titeländerungen aufsetzen. */
  private titleMap = LayeredMap.of<string, string>();
  private replicas = new Map<string, PageReplica>();
  private lastSearch: number | undefined;
  /** Neue Gerätekennung (der Hauptthread speichert sie). */
  onDevice: ((node: string) => void) | undefined;
  /**
   * BSD-418: Anfrage brauchte über 1 s (Operationsname ohne Inhalte, monotone Zeiten) – Hänger-Analyse. `away`: Zeit
   * dazwischen, in der dieser Tab nicht lief (Ruhezustand); sie zählt nicht als Wartezeit.
   */
  onSlowRequest: ((op: string, t0: number, t1: number, away: number) => void) | undefined;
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
    if (this.soon !== undefined) clearTimeout(this.soon);
    this.soon = undefined;
    this.checkSettled();
  }

  private settleWaiters: { upTo: number; resolve: () => void }[] = [];
  /** BSD-336: abgeschickte schreibende Anfragen ohne Antwort (noch nicht im Store-Tab gespeichert). */
  private writes = new Set<number>();
  /** Abgelehnte Eingaben, auf denen noch unbeantwortete aufbauen: Im Journal fehlte sonst deren Ausgangsstand (pageReplica.ts räumt auf). */
  readonly refused = new Map<number, Request>();

  /** BSD-336: Wie viele Änderungen noch unterwegs sind. Solange > 0, fragt das Fenster beim Neuladen/Schließen nach. */
  get unsavedWrites(): number {
    return this.writes.size;
  }

  /**
   * BSD-416: Beim Verlassen (pagehide) noch unbestätigte Editor-Änderungen (`applyLocal`) synchron sichern. WebKit
   * arbeitet die Warteschlange des Store-Workers langsamer ab; nach „sofort neu laden“ (und in der Tauri-Hülle, die
   * nicht nachfragt) gingen die letzten getippten Zeichen mit dem Worker unter. Die Records tragen ihre Stempel – der
   * nächste Start holt sie per `replayJournal` nach (unsaved.ts: nur wo inzwischen nichts anderes geschah). Befehle (Seite anlegen …) kommen nicht ins
   * Journal; sie doppelt auszuführen wäre schlimmer. Gibt die Zahl der gesicherten Records zurück.
   */
  journalUnsaved(storage: JournalStorage | undefined, key = `${JOURNAL_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`): number {
    if (!storage) return 0;
    const edits = unsavedEdits([...this.writes, ...this.refused.keys()].sort((a, b) => a - b).flatMap((id) => {
      const req = this.refused.get(id) ?? this.pending.get(id)?.req;
      return req?.type === "applyLocal" && !req.derived && !req.lww ? [req] : [];
    }));
    const packed = packEdits(edits), { upserts } = packed, n = upserts.length + edits.reduce((sum, e) => sum + e.deletions.length, 0);
    if (n === 0) return 0;
    // Passt der Ausgangsstand nicht mehr dazu, wenigstens das Geschriebene.
    for (const saved of [{ v: 1, at: Date.now(), ...packed }, { v: 1, at: Date.now(), upserts: writtenOnly(edits) }]) {
      const text = JSON.stringify(saved);
      if (text.length <= JOURNAL_MAX_CHARS) try { storage.setItem(key, text); return n; } catch { /* kein Platz */ }
    }
    return 0;
  }

  /** BSD-416: Gesicherte Änderungen früherer Sitzungen nachholen (nach `init`), dann löschen. */
  async replayJournal(storage: JournalStorage | undefined): Promise<number> {
    if (!storage) return 0;
    let n = 0;
    const keys: string[] = [];
    try { for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k?.startsWith(JOURNAL_PREFIX)) keys.push(k); } } catch { return 0; }
    const journals = new Map(keys.sort().map((k) => [k, readJournal(storage, k)] as const));
    // Zurückgenommene Aufgaben zuletzt, über alle Journale: Erst dann steht da, was ein anderes Fenster in sie geschrieben hat.
    for (const discarding of [false, true]) for (const [k, { at, edits }] of journals) {
      let left = edits;
      for (const edit of edits.filter((e) => !!e.discards === discarding)) {
        const { seen, versions, expected, upserts, deletions, restored, discards, id } = edit;
        // Scheitert es (auch: der Store-Tab hat inzwischen keinen dauerhaften Speicher), bleibt der Rest für den nächsten Start.
        const kept = await this.request<Kept | true | undefined>({ type: "applyLocal", pageID: "", upserts, deletions, lww: true, ...(discards ? { discards } : {}), ...(seen.length || expected.length ? { expected, seen, ...(versions ? { versions } : {}), ...(restored ? { restored: upserts.filter((r) => restored.includes(recordKeyOf(r))) } : {}), ...(id === undefined ? {} : { edit: id }), ...(at !== undefined && deletions.length ? { at } : {}) } : {}) });
        // Vor dem Aufräumen: Bricht das Fenster hier ab, sagt es der nächste Start noch einmal.
        if (typeof kept === "object" && kept.page) this.showNotice(keptNotice(kept.title ?? ""), kept.page);
        n += upserts.length + deletions.length;
        left = left.filter((e) => e !== edit);
        if (left.length) try { storage.setItem(k, JSON.stringify({ v: 1, at: at ?? Date.now(), ...packEdits(left) })); } catch { /* bleibt vollständig; zweimal nachholen schadet nicht */ }
      }
      journals.set(k, { at, edits: left });
      if (!left.length) try { storage.removeItem(k); } catch { /* gesperrt */ }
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
    const opening = !this.state.ready && !patch.ready && patch.error === undefined;
    this.state = { ...this.state, ...patch };
    if (opening) this.notifySoon();
    else this.notify();
  }

  private notify() {
    if (this.soon !== undefined) clearTimeout(this.soon);
    this.soon = undefined;
    for (const fn of this.listeners) fn();
  }

  private soon: ReturnType<typeof setTimeout> | undefined;
  /**
   * Beim Öffnen schickt der Worker Struktur, Titel, Status und die Antwort auf `init` direkt hintereinander. Jede
   * Nachricht einzeln gemeldet zeichnete die ganze Hülle vier- bis fünfmal neu, bevor sie zu gebrauchen ist. Bis
   * `ready` wartet die Meldung deshalb einen Augenblick auf die nächsten (`getState` hat jede sofort); `ready` und
   * Fehler melden gleich.
   */
  private notifySoon() {
    this.soon ??= setTimeout(() => { this.soon = undefined; this.notify(); }, OPENING_MS);
  }

  /** Stand der Agenten übernehmen; was gleich geblieben ist, behält seine Objekte, ein gleicher Stand meldet nichts. */
  private setAgents(snapshot: AgentSnapshot): AgentSnapshot {
    const agents = reuse(this.state.agents, snapshot);
    if (agents !== this.state.agents) this.set({ agents });
    return agents;
  }

  /** Hinweis der Hülle an derselben Stelle wie die des Workers (components/Notice.tsx). Nennt er eine Seite, bleibt er, bis ihn jemand schließt. */
  showNotice(message: string, page?: string) { this.addNotice(message, !!page, page); }

  /** Der gezeigte Hinweis zuerst, dahinter ältere, die eine Seite nennen: Ein neuer verdrängt sie nicht, sie kommen danach wieder. */
  private notices: ShellNotice[] = [];
  private addNotice(message: string, lasting = false, page?: string) {
    this.notices = [{ id: ++this.lastNotice, message, ...(lasting ? { lasting } : {}), ...(page ? { page } : {}) }, ...this.notices.filter((n) => n.page && n.page !== page)];
    this.set({ notice: this.notices[0]! });
  }
  private lastNotice = 0;

  /** Hinweis schließen. */
  dismissNotice = () => { if (this.notices.length === 0) return; this.notices = this.notices.slice(1); this.set({ notice: this.notices[0] }); };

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
        if (!ev.ok && p.req.type === "applyLocal" && !p.req.lww) this.refused.set(ev.id, p.req);
        if (this.onSlowRequest) {
          const t1 = now();
          if (t1 - p.t0 >= SLOW_REQUEST_MS) {
            const away = this.awayClock.since(p.away);
            if (t1 - p.t0 - away >= SLOW_REQUEST_MS) this.onSlowRequest(requestName(p.req), p.t0, t1, away);
          }
        }
        // A previous release in another tab can own the writer lock. Its older switch
        // replies with undefined for unknown actions. Never acknowledge a native transfer
        // or dismiss a write dialog without a receipt from the active workspace.
        if (ev.ok && p.req.type === "agents" && (receiptWrites.has(p.req.action.op) || p.req.action.op === "calendarTasks") && ev.result == null) {
          p.reject(new Error("An older Based window is managing this workspace. Save your work, close the other Based windows and reload."));
        } else if (ev.ok) p.resolve(ev.result);
        else p.reject(ev.cancelled ? new RequestCancelled() : ev.aside ? new EditSetAside(ev.aside) : new Error(ev.error));
        this.checkSettled();
        return;
      }
      case "outline": this.set({ outline: ev.outline }); return;
      case "titles": {
        // Nur die Änderungen kopieren, nicht alle Titel (LayeredMap; bei 120 000 Titeln ~20 ms je Taste im Titel).
        this.titleMap = ev.full ? LayeredMap.of(titled(ev.titles)) : this.titleMap.with(Object.entries(ev.titles).map(([id, t]) => [id, t || undefined] as const));
        this.set({ titles: this.titleMap });
        return;
      }
      case "status": {
        const status = reuse(this.state.status, ev.status);
        if (status !== this.state.status) this.set({ status });
        return;
      }
      case "busy": this.onBusy?.(ev.op, ev.ms, ev.at); return;
      case "device": this.onDevice?.(ev.node); return;
      case "apartEdits": for (const r of this.replicas.values()) void r.takeApart(ev.edits); return;
      case "liveText": this.onLiveText?.(ev.discard, ev.at); return;
      case "objects": this.objectRevision += 1; this.objectListeners.forEach((f) => f()); return;
      case "chats": this.set({ chats: ev.chats }); return;
      case "agents": {
        // Der Worker meldet sich nur, wenn sich etwas geändert hat – auch etwas, das nicht im Stand steht (Antwort auf
        // einen Kommentar). Wer nur auf den Stand hört, um nachzufragen, braucht deshalb immer ein neues Objekt; die
        // Teile darin bleiben, soweit sie gleich sind.
        const agents = reuse(this.state.agents, ev.snapshot);
        this.set({ agents: agents === this.state.agents ? { ...agents } : agents });
        return;
      }
      case "drive": this.set({ drive: ev.snapshot }); return;
      case "notice": this.addNotice(ev.message, ev.lasting); return;
      case "pageChanges": this.replicas.get(ev.pageID)?.receive(ev.upserts, ev.deletions, ev.corrected, ev.waiting); return;
      case "localModelProgress": for (const f of this.modelProgress) f(ev); return;
    }
  };

  request<T>(req: Request): Promise<T> {
    const id = this.nextID++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, t0: now(), away: this.awayClock.start(), req });
      if (isWrite(req)) this.writes.add(id);
      this.endpoint.postMessage({ ...req, id } as RequestMessage);
    });
  }

  // MARK: API

  async init(opts: { device?: string; sync?: SyncConfig; opfs?: string } = {}): Promise<InitResult> {
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : undefined;
    const idea = !!params && isIdeaWindow(window.location.search);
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
  async search(query: string, limit?: number, opts: { filters?: SearchFilters; sort?: SearchSort; habits?: SearchHabits; early?: boolean } = {}): Promise<SearchResult | undefined> {
    const req: Request = limit === undefined ? { type: "search", query } : { type: "search", query, limit };
    if (req.type === "search") {
      if (opts.filters && Object.keys(opts.filters).length) req.filters = opts.filters;
      if (opts.sort && opts.sort !== "bestMatch") req.sort = opts.sort;
      if (opts.habits) req.habits = opts.habits;
      if (opts.early) req.early = true;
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

  /** Behalten oder löschen, was am Server fehlt (`StatusInfo.goneOnServer`). */
  decideGone(keys: RecordKeyString[], keep: boolean): Promise<boolean> {
    return this.request<boolean>({ type: "decideGone", keys, keep });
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
  async includeSynced(pageID: string, source: string, store?: WorkspaceStore): Promise<boolean> {
    // Eine Zeile im Peek steht in der Replik ihrer Datenbank.
    const replica = [...this.replicas.values()].find((x) => x.store === store) ?? this.replicas.get(pageID);
    const r = await this.request<SyncedRecords>({ type: "includeSynced", pageID: replica?.pageID ?? pageID, source });
    if (r.records.length) replica?.receive(r.records, []);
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

  /** Eigene Apps: lesen (geändert wird über den Befehl `app`, damit ⌘Z es zurücknimmt). */
  apps<T>(q: import("@based/brain/apps").AppsQuery): Promise<T> {
    return this.request({ type: "apps", q });
  }

  /** Bereich Customers: Anfragen und Änderungen (worker/customers.ts). */
  customers<T>(q: CustomersQuery): Promise<T> {
    return this.request({ type: "customers", q });
  }

  /** BSD-278: fällige Aufgaben aus den Datenbanken für den rechten Bogen der Startseite. */
  dueItems(fromMs: number, toMs: number, limit?: number, cuts?: readonly number[], exclude?: ReadonlySet<string>): Promise<DueItem[]> {
    return this.request({ type: "dueItems", fromMs, toMs, ...(limit ? { limit } : {}), ...(cuts ? { cuts } : {}), ...(exclude?.size ? { exclude: [...exclude] } : {}) });
  }

  /** Kalender: Datenbanken mit Datum, deren Seiten dort stehen können, und ihre Seiten im Fenster. */
  datedSources(): Promise<DatedSource[]> {
    return this.request({ type: "datedSources" });
  }
  datedPages(fromMs: number, toMs: number, databaseIDs: string[]): Promise<DatedPage[]> {
    return this.request({ type: "datedPages", fromMs, toMs, databaseIDs });
  }

  /** Startseite: offene Aufgaben ohne Datum aus dem Tracker des Bereichs Tasks (Gruppe „No date“). */
  openTasks(exclude?: ReadonlySet<string>): Promise<DueItem[]> {
    return this.request({ type: "openTasks", ...(exclude?.size ? { exclude: [...exclude] } : {}) });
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
    return this.setAgents(await this.agents<AgentSnapshot>({ op: "snapshot" }));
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

  chatSave(id: string, base: number, events: StoredChatEvent[], meta?: ChatMeta, expectedEvents?: number, revision?: string): Promise<{ events: number; revision?: string }> {
    return this.request<{ events: number; revision?: string }>({ type: "chat", action: { op: "save", id, base, events, ...(meta ? { meta } : {}), ...(expectedEvents !== undefined ? { expectedEvents } : {}), ...(revision !== undefined ? { revision } : {}) } });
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
  /** Ein Import dieses Fensters: Dateien vorab ablegen, dann schreiben oder verwerfen. */
  importRun(): ImportRun {
    return new ImportRun((req) => this.request(req));
  }

  /** #898: Ziele der Zeilen eines Importberichts. */
  importPlaces(places: ImportPlace[][]): Promise<ResolvedPlace[][]> {
    return this.request<ResolvedPlace[][]>({ type: "importPlaces", places });
  }

  hybridPending(): Promise<HybridPendingPage[]> {
    return this.request<HybridPendingPage[]>({ type: "hybridPending" });
  }

  commitImport(payload: ImportPayload | PackedImportPayload, parent?: string): Promise<ImportSummary> {
    return this.request<ImportSummary>(parent ? { type: "commitImport", payload, parent } : { type: "commitImport", payload });
  }

  /** Vorlage als Datei (`.based.zip`), ohne Personen und ohne Verweise auf andere Seiten. */
  exportTemplate(id: string): Promise<ExportFile> {
    return this.request<ExportFile>({ type: "exportTemplate", template: id });
  }

  /** Vorlagen aus einer Datei zu den eigenen legen; Antwort: ihre Kennungen. */
  importTemplates(bytes: ArrayBuffer): Promise<string[]> {
    return this.request<string[]>({ type: "importTemplates", bytes });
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

  /** Text, den der Server noch nicht hat. Antwortet der Store-Tab nicht, wartet niemand auf ihn. */
  unsentText(): Promise<string> {
    return Promise.race([this.command<string>({ op: "unsentText" }).catch(() => ""), new Promise<string>((r) => setTimeout(() => r(""), 3000))]);
  }

  /** Vor einem Push: getrennten Echtzeit-Text abgleichen oder verwerfen (editorSlot.tsx). */
  onLiveText: ((discard: boolean, at: number) => void) | undefined;
  /** Die Verbindung des Echtzeit-Texts ist abgebrochen, oder der Server hat sie beendet. */
  onLiveTextLost: (() => void) | undefined;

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
  /** Seiten, die gerade geholt werden, samt der Zahl derer, die darauf warten. */
  private opening = new Map<string, { waiting: number; page: Promise<PageReplica> }>();
  async openPage(pageID: string): Promise<PageReplica> {
    const existing = this.replicas.get(pageID);
    if (existing) {
      existing.refs += 1;
      return existing;
    }
    // Schon unterwegs (A, B, wieder A): dieselbe Antwort teilen. Mit einer zweiten Anfrage meldete der Worker die Seite
    // beim Schließen der ersten Ansicht ab, und die zweite bekäme keine Änderungen mehr (C18-2).
    const under = this.opening.get(pageID);
    if (under) {
      under.waiting += 1;
      return under.page;
    }
    const entry = { waiting: 1, page: this.fetchPage(pageID) };
    // Alle Wartenden zählen, bevor der Erste von ihnen schließen kann.
    entry.page = entry.page.then((r) => { r.refs += entry.waiting - 1; return r; }).finally(() => { if (this.opening.get(pageID) === entry) this.opening.delete(pageID); });
    this.opening.set(pageID, entry);
    return entry.page;
  }

  private async fetchPage(pageID: string): Promise<PageReplica> {
    // Vor der Anfrage: zwischen Antwort und Replik darf nichts liegen, sonst ginge ein `pageChanges` dazwischen verloren.
    const { PageReplica } = await loadReplicas();
    const data = await this.request<PageRecords>({ type: "openPage", pageID, flat: true });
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
        // Ohne `flat`: `reset` nimmt weg, was fehlt – hier geschriebener oder nachgeholter Zeileninhalt ginge aus der Replik verloren.
        const data = await this.request<PageRecords>({ type: "openPage", pageID: r.pageID });
        if (this.replicas.get(r.pageID) === r) r.reset(data);
      } catch {
        // Seite weg oder Store nicht bereit: die Replik behält ihren Stand
      }
    }));
    // Geladene Listen hält der neue Host erst wieder aktuell, wenn er einmal gefragt wurde.
    await Promise.all([this.state.drive && this.driveSnapshot(), this.state.chats && this.chatList()]).catch(() => undefined);
  }

  /** Wann (ms) der Schritt entstand, den eine offene Seite als Nächstes zurücknähme bzw. wiederholte. */
  pageStepAt(kind: "undo" | "redo"): number | undefined {
    const at = [...this.replicas.values()].flatMap((r) => r.store.stepTime(kind) ?? []);
    // Uhr des Stores: Sekunden seit 2001
    return at.length ? ((kind === "undo" ? Math.max(...at) : Math.min(...at)) + 978_307_200) * 1000 : undefined;
  }

  /** @internal */
  /** Eine offene Seite offen halten, bis eine Arbeit an ihr fertig ist (Hochladen, Suche). */
  holdPage(pageID: string): () => void {
    return this.replicas.get(pageID)?.hold() ?? (() => undefined);
  }

  _release(r: PageReplica) {
    if (this.replicas.get(r.pageID) !== r) return;
    this.replicas.delete(r.pageID);
    void this.request({ type: "closePage", pageID: r.pageID }).catch(() => undefined);
  }
}

let replicas: Promise<typeof import("./pageReplica.js")> | undefined;
/** Code der Seiten-Repliken, einmal geladen (main.tsx holt ihn schon beim Start). Ein Fehlschlag wird nicht gemerkt. */
export const loadReplicas = () => (replicas ??= import("./pageReplica.js").catch((e: unknown) => { replicas = undefined; throw e; }));
