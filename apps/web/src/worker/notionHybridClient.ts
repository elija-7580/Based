// BSD-317: Hauptthread-Seite des Hybrid-Notion-Imports. Der Import läuft länger als der Dialog, der ihn startet:
// deshalb hält ihn ein kleiner Verwalter (`hybridImport`), den Dialog, Seitenleiste und Seitenansicht abonnieren.
// Er startet den Worker, beantwortet dessen HTTP-Anfragen über den Transport der Hülle, reicht Schreibschritte und
// Dateien an den Store-Worker und legt den Stand lokal ab (damit ein Neustart dort weitermacht).
import { IMPORT_NOT_STARTED, onWorkerFailure } from "./importClient.js";
import type {
  HybridErrorKind, HybridImportReport, HybridImportState, HybridMode, HybridPageContent, HybridProgress, HybridStructureWire, NotionPreview, NotionTransport,
} from "@based/core";
import type { StreamedAsset } from "./importer.js";
import type { ImportRun, StoreClient } from "./client.js";
import { ImportStateSlot, importStorage, type ImportStateStorage } from "./importState.js";
import { activeSlot, type Slot } from "../shell/localWorkspace.js";

export type HybridWorkerRequest =
  | { type: "start"; token: string; mode: HybridMode; zips?: Blob[]; zipName?: string; baseURL?: string; downloadFiles?: boolean; requestsPerSecond?: number }
  | { type: "http"; id: number; status?: number; headers?: Record<string, string>; body?: Uint8Array; error?: string }
  | { type: "rpc"; id: number; result?: unknown; error?: string }
  | { type: "ack"; id: number; error?: string }
  | { type: "prioritize"; pageID: string }
  | { type: "confirm"; ok: boolean }
  | { type: "cancel" };

export type HybridWorkerEvent =
  | { type: "http"; id: number; method: string; url: string; headers: Record<string, string>; body?: string }
  | { type: "rpc"; id: number; method: "commitStructure" | "pending" | "commitContent" | "loadState" | "saveState"; arg?: unknown }
  | { type: "asset"; id: number; asset: StreamedAsset }
  | { type: "progress"; progress: HybridProgress }
  /** Struktur gelesen, nichts geschrieben: wartet auf `confirm`. */
  | { type: "preview"; preview: NotionPreview }
  | { type: "done"; report: HybridImportReport; diagnostic: string }
  | { type: "error"; message: string; kind?: HybridErrorKind; state?: HybridImportState; diagnostic?: string };

export interface HybridWorkerLike {
  postMessage(msg: HybridWorkerRequest, transfer?: Transferable[]): void;
  addEventListener(type: "message", fn: (e: { data: HybridWorkerEvent }) => void): void;
  addEventListener(type: "error" | "messageerror", fn: () => void): void;
  terminate(): void;
}

export const createHybridWorker = (): HybridWorkerLike =>
  new Worker(new URL("./notionHybrid.worker.ts", import.meta.url), { type: "module", name: "based-notion-hybrid" }) as unknown as HybridWorkerLike;

/** Der Stand liegt je Workspace lokal auf diesem Gerät; die Markierungen an den Seiten selbst syncen mit dem Workspace. */
export const HYBRID_STATE_KEY = "based:notion-hybrid:v2";
const HYBRID_OLD_KEY = "based:notion-hybrid:v1";

export interface HybridStatus {
  /** `idle`: nichts läuft. `paused`: ein früherer Lauf ist nicht fertig. `stopping`: Abbruch angefordert. */
  k: "idle" | "running" | "stopping" | "paused" | "done" | "error";
  progress?: HybridProgress;
  /** Wartet auf die Bestätigung (#898). */
  preview?: NotionPreview;
  /** Name des gewählten Exports. */
  zipName?: string;
  /** Die Struktur steht – man kann arbeiten. */
  structureReady: boolean;
  /** Seiten, die noch auf Inhalt warten. */
  remaining: number;
  waitingForZip: number;
  state?: HybridImportState;
  diagnostic?: string;
  error?: string;
  errorKind?: HybridErrorKind;
  /** Der Stand passte nicht aufs Gerät: Nach einem Neustart fehlen Bericht und Zeitmarke. */
  unsaved?: true;
  /** „Update from Notion“ wurde angehalten, bevor etwas geschrieben war. */
  updateStopped?: true;
}

export interface HybridStart {
  client: StoreClient;
  token: string;
  mode: HybridMode;
  /** Der Notion-Export: ein ZIP oder seine einzeln geladenen Teile (BSD-565). */
  zips?: Blob[] | undefined;
  zipName?: string | undefined;
  transport: NotionTransport;
  baseURL?: string | undefined;
  downloadFiles?: boolean | undefined;
  requestsPerSecond?: number | undefined;
  make?: (() => HybridWorkerLike) | undefined;
}

export class HybridImportManager {
  private listeners = new Set<() => void>();
  private worker: HybridWorkerLike | undefined;
  private abort: AbortController | undefined;
  /** Abgelegte Dateien aller Läufe dieser Sitzung. */
  private files: { client: StoreClient; run: ImportRun } | undefined;
  /** Zählt Starts und Verwerfen: Eine späte Antwort von davor gilt nicht mehr. */
  private turn = 0;
  status: HybridStatus = { k: "idle", structureReady: false, remaining: 0, waitingForZip: 0 };

  private readonly stored: ImportStateSlot;
  /** Der letzte Stand, falls er nicht aufs Gerät passte. */
  private unsaved: HybridImportState | undefined;

  constructor(storage: () => ImportStateStorage | undefined = importStorage, slot: Slot = activeSlot) {
    this.stored = new ImportStateSlot(storage, HYBRID_STATE_KEY, HYBRID_OLD_KEY, slot);
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getStatus = () => this.status;
  private set(next: HybridStatus) { this.status = this.unsaved && next.k !== "idle" ? { ...next, unsaved: true } : next; for (const fn of [...this.listeners]) fn(); }

  savedState(): HybridImportState | undefined {
    if (this.unsaved) return this.unsaved;
    try {
      const raw = this.stored.read();
      const s = raw ? (JSON.parse(raw) as HybridImportState) : undefined;
      return s && s.version === 1 ? s : undefined;
    } catch { return undefined; }
  }

  /** Hier liegt Importiertes, aber sein Stand ging mit der Trennung der Workspaces verloren: Ein Abgleich braucht erst wieder einen vollen Import. */
  async needsFullImport(client: StoreClient): Promise<boolean> {
    if (this.unsaved || !this.stored.unclaimed) return false;
    const found = await client.agents<{ pageIDs: string[]; rows: number }>({ op: "notionComments", call: { k: "pages" } });
    return found.pageIDs.length + found.rows > 0;
  }

  private saveState(s: HybridImportState) {
    this.unsaved = this.stored.write(JSON.stringify(s)) ? undefined : s;
  }

  /** Den gemerkten Stand vergessen (die Seiten bleiben; wartende Seiten bleiben gesperrt, bis ein Lauf sie lädt). */
  forget() {
    this.turn += 1;
    this.unsaved = undefined;
    this.stored.clear();
    if (!this.running) this.set({ k: "idle", structureReady: false, remaining: 0, waitingForZip: 0 });
  }

  get running() { return this.status.k === "running" || this.status.k === "stopping"; }

  /** Nach dem Start der App: gibt es einen unfertigen Lauf? Dann zeigt die Oberfläche „Continue“. */
  async restore(client: StoreClient): Promise<void> {
    if (this.running) return;
    const state = this.savedState(), turn = this.turn;
    const pending = await client.hybridPending().catch(() => undefined);
    if (turn !== this.turn) return;
    if (pending === undefined) {
      // Nicht zu erfahren, was fehlt: „Continue“ fragt noch einmal nach. Den Stand nie als fertig ablegen.
      if (state && state.phase === "content") this.set({ k: "paused", structureReady: true, remaining: Math.max(1, state.totals.content - state.done.fromZip - state.done.viaApi), waitingForZip: 0, state });
      return;
    }
    if (pending.length === 0) {
      if (state && state.phase !== "done" && state.phase !== "structure") this.saveState({ ...state, phase: "done" });
      return;
    }
    this.set({ k: "paused", structureReady: true, remaining: pending.length, waitingForZip: pending.filter((p) => p.source === "zip").length, ...(state ? { state } : {}) });
  }

  start(s: HybridStart): void {
    if (this.running) return;
    this.turn += 1;
    if (this.files?.client !== s.client) this.files = { client: s.client, run: s.client.importRun() };
    const files = this.files.run;
    const worker = (s.make ?? createHybridWorker)();
    const abort = new AbortController();
    this.worker = worker;
    this.abort = abort;
    this.set({ k: "running", structureReady: s.mode === "resume" && this.savedState()?.phase === "content", remaining: this.status.remaining, waitingForZip: 0, ...(s.zipName ? { zipName: s.zipName } : {}),
      progress: { phase: "structure", fraction: 0, message: "Connecting to Notion…", done: 0, total: 0 } });
    const end = (next: HybridStatus) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.abort = undefined;
      abort.abort();
      worker.terminate();
      this.set(next);
    };
    const reply = (id: number, p: Promise<unknown>) => {
      void p.then(
        (result) => { if (this.worker === worker) worker.postMessage({ type: "rpc", id, result }); },
        (err: unknown) => { if (this.worker === worker) worker.postMessage({ type: "rpc", id, error: err instanceof Error ? err.message : String(err) }); },
      );
    };
    // Nur was dieser Lauf erreicht hat: Der abgelegte Stand kann von einem früheren Import sein.
    const failed = (error: string, more: Pick<HybridStatus, "errorKind" | "diagnostic" | "state"> = {}) => {
      const state = more.state ?? this.status.state;
      end({ k: "error", structureReady: state ? state.phase !== "structure" : this.status.structureReady, remaining: this.status.remaining, waitingForZip: 0, error, ...more, ...(state ? { state } : {}) });
    };
    onWorkerFailure(worker, () => failed(IMPORT_NOT_STARTED));
    worker.addEventListener("message", (e) => {
      const m = e.data;
      if (this.worker !== worker) return;
      switch (m.type) {
        case "http":
          void s.transport.send(m.method, m.url, m.headers, m.body, abort.signal).then(
            (r) => {
              if (this.worker !== worker) return;
              const body = r.body.byteOffset === 0 && r.body.byteLength === r.body.buffer.byteLength ? r.body : r.body.slice();
              worker.postMessage({ type: "http", id: m.id, status: r.status, headers: r.headers, body }, [body.buffer as ArrayBuffer]);
            },
            (err: unknown) => { if (this.worker === worker) worker.postMessage({ type: "http", id: m.id, error: err instanceof Error ? err.message : String(err) }); },
          );
          break;
        case "rpc":
          switch (m.method) {
            case "commitStructure": reply(m.id, files.structure(m.arg as HybridStructureWire)); break;
            case "pending": reply(m.id, s.client.hybridPending()); break;
            case "commitContent": reply(m.id, files.content(m.arg as HybridPageContent[])); break;
            case "loadState": reply(m.id, Promise.resolve(this.savedState())); break;
            case "saveState": {
              const state = m.arg as HybridImportState;
              this.saveState(state);
              if (this.status.k === "running" || this.status.k === "stopping") this.set({ ...this.status, state, structureReady: this.status.structureReady || state.phase !== "structure" });
              reply(m.id, Promise.resolve(null));
              break;
            }
          }
          break;
        case "asset":
          // Erst bestätigen, wenn die Datei abgelegt ist – der Schritt, der auf sie zeigt, wartet darauf. Ging es nicht,
          // hält der Import an: Die Seite wartet weiter und kommt mit „Continue“ samt Datei.
          void files.asset(m.asset).then(() => undefined, (e: unknown) => `“${m.asset.name}” couldn’t be saved (${e instanceof Error ? e.message : String(e)}). Free up some space, then continue.`)
            .then((error) => { if (this.worker === worker) worker.postMessage({ type: "ack", id: m.id, ...(error ? { error } : {}) }); });
          break;
        case "progress":
          if (this.status.k === "running" || this.status.k === "stopping") {
            this.set({ ...this.status, progress: m.progress, structureReady: this.status.structureReady || m.progress.phase === "content", ...(m.progress.phase === "content" ? { remaining: Math.max(0, m.progress.total - m.progress.done) } : {}) });
          }
          break;
        case "preview":
          if (this.status.k === "running") this.set({ ...this.status, preview: m.preview });
          break;
        case "done": {
          const r = m.report;
          // Vor dem ersten Schreiben abgebrochen: kein Bericht, und der frühere Stand gilt weiter.
          if (r.cancelled && r.state.phase === "structure") {
            this.files = undefined;
            void files.discard().catch(() => undefined);
            end({ k: "idle", structureReady: false, remaining: 0, waitingForZip: 0, ...(r.state.mode === "delta" ? { updateStopped: true } : {}) });
            break;
          }
          const left = r.remaining > 0;
          end({ k: left ? "paused" : "done", structureReady: true, remaining: r.remaining, waitingForZip: r.waitingForZip, state: r.state, diagnostic: m.diagnostic });
          // Wie viele der wartenden Seiten das ZIP brauchen, weiß nur der Store.
          if (left) void s.client.hybridPending().then((p) => { if (this.status.k === "paused") this.set({ ...this.status, remaining: p.length, waitingForZip: p.filter((x) => x.source === "zip").length }); }, () => undefined);
          break;
        }
        case "error":
          failed(m.message, { ...(m.kind ? { errorKind: m.kind } : {}), ...(m.state ? { state: m.state } : {}), ...(m.diagnostic ? { diagnostic: m.diagnostic } : {}) });
          break;
      }
    });
    worker.postMessage({ type: "start", token: s.token, mode: s.mode, ...(s.zips?.length ? { zips: s.zips } : {}), ...(s.zipName ? { zipName: s.zipName } : {}), ...(s.baseURL ? { baseURL: s.baseURL } : {}),
      ...(s.downloadFiles !== undefined ? { downloadFiles: s.downloadFiles } : {}), ...(s.requestsPerSecond !== undefined ? { requestsPerSecond: s.requestsPerSecond } : {}) });
  }

  /** Anhalten: der laufende Schritt wird noch geschrieben, der Rest bleibt vorgemerkt („Continue“). */
  cancel() {
    if (this.status.k !== "running" || !this.worker) return;
    this.set({ ...this.status, k: "stopping" });
    this.worker.postMessage({ type: "cancel" });
    this.abort?.abort();
  }

  /** Antwort auf die Vorschau. */
  confirm(ok: boolean) {
    if (this.status.preview === undefined || !this.worker) return;
    const { preview: _seen, ...rest } = this.status;
    this.set({ ...rest, k: ok ? "running" : "stopping" });
    this.worker.postMessage({ type: "confirm", ok });
  }

  /** Eine geöffnete Seite vorziehen. */
  prioritize(pageID: string) {
    if (this.running) this.worker?.postMessage({ type: "prioritize", pageID });
  }

  /** Die Meldung zum angehaltenen Abgleich ist gelesen. */
  seen() {
    if (this.status.updateStopped) this.set({ k: "idle", structureReady: false, remaining: 0, waitingForZip: 0 });
  }

  /** Den Abschluss- oder Fehlerhinweis wegklicken. */
  dismiss() {
    if (this.status.k === "done" || this.status.k === "error") this.set({ k: "idle", structureReady: false, remaining: 0, waitingForZip: 0 });
  }
}

export const hybridImport = new HybridImportManager();
