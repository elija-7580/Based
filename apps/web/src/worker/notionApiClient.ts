// BSD-217 Teil 2: Hauptthread-Seite des Notion-API-Imports. Startet den Worker, beantwortet seine HTTP-Anfragen über
// den Transport der Hülle (Tauri-HTTP in der Desktop-App, sonst fetch), reicht Dateien einzeln an den Store-Worker
// und liefert am Ende die `ImportPayload` für `StoreClient.commitImport`. `cancel()` bricht laufende Anfragen ab und
// beendet den Worker.
import type { NotionAPIImportOptions as NotionImportOptions, NotionPreview, NotionTransport } from "@based/core";
import { ImportCancelledError, IMPORT_NOT_STARTED, onWorkerFailure } from "./importClient.js";
import type { ImportPayload, PackedImportPayload, StreamedAsset } from "./importer.js";

export type NotionWorkerRequest =
  | { type: "start"; token: string; targets: string[]; options: Partial<NotionImportOptions>; baseURL?: string; requestsPerSecond?: number }
  | { type: "confirm" }
  | { type: "http"; id: number; status?: number; headers?: Record<string, string>; body?: Uint8Array; error?: string };

export type NotionWorkerEvent =
  | { type: "http"; id: number; method: string; url: string; headers: Record<string, string>; body?: string }
  | { type: "progress"; fraction: number; message: string }
  /** Gelesen, aber noch nichts übersetzt oder geschrieben: wartet auf `confirm`. */
  | { type: "preview"; preview: NotionPreview }
  | { type: "asset"; asset: StreamedAsset }
  | { type: "done"; payload: ImportPayload | PackedImportPayload; report: string; /** Seiten dieses Imports (für die Kommentare danach). */ pageIDs: string[] }
  | { type: "error"; message: string; report: string };

export interface NotionWorkerLike {
  postMessage(msg: NotionWorkerRequest, transfer?: Transferable[]): void;
  addEventListener(type: "message", fn: (e: { data: NotionWorkerEvent }) => void): void;
  addEventListener(type: "error" | "messageerror", fn: () => void): void;
  terminate(): void;
}

export const createNotionWorker = (): NotionWorkerLike =>
  new Worker(new URL("./notionApi.worker.ts", import.meta.url), { type: "module", name: "based-notion-import" }) as unknown as NotionWorkerLike;

/** Fehler des Imports mit dem Diagnosebericht (ohne Token und Inhalte) zum Kopieren. */
export class NotionImportError extends Error {
  constructor(message: string, readonly report: string) {
    super(message);
    this.name = "NotionImportError";
  }
}

export interface NotionImportResult { payload: ImportPayload | PackedImportPayload; report: string; pageIDs: string[] }

export interface NotionImportJob {
  result: Promise<NotionImportResult>;
  /** Die Vorschau bestätigen; ablehnen heißt `cancel`. */
  confirm(): void;
  cancel(): void;
}

export interface NotionImportStart {
  token: string;
  targets: string[];
  options?: Partial<NotionImportOptions>;
  baseURL?: string | undefined;
  /** Nur für Tests mit eigener Adresse; sonst gilt die Grenze von Notion (3 je Sekunde). */
  requestsPerSecond?: number | undefined;
  transport: NotionTransport;
  onProgress?: (fraction: number, message: string) => void;
  onPreview: (p: NotionPreview) => void;
  /** Dateien einzeln ablegen (Store-Worker); das Ergebnis wartet, bis alle angekommen sind. */
  onAsset?: (a: StreamedAsset) => Promise<unknown>;
  make?: () => NotionWorkerLike;
}

export function runNotionImport(s: NotionImportStart): NotionImportJob {
  const worker = (s.make ?? createNotionWorker)();
  const abort = new AbortController();
  let settle: { resolve: (r: NotionImportResult) => void; reject: (e: Error) => void } | undefined;
  const result = new Promise<NotionImportResult>((resolve, reject) => (settle = { resolve, reject }));
  const finish = (fn: () => void) => {
    if (!settle) return;
    fn();
    settle = undefined;
    abort.abort();
    worker.terminate();
  };
  const forwarded: Promise<boolean>[] = [];
  onWorkerFailure(worker, () => finish(() => settle!.reject(new Error(IMPORT_NOT_STARTED))));
  worker.addEventListener("message", (e) => {
    const m = e.data;
    switch (m.type) {
      case "http":
        void s.transport.send(m.method, m.url, m.headers, m.body, abort.signal).then(
          (r) => {
            if (!settle) return;
            // Eigene Kopie, damit der Puffer übertragen werden kann (der Transport darf seinen behalten).
            const body = r.body.byteOffset === 0 && r.body.byteLength === r.body.buffer.byteLength ? r.body : r.body.slice();
            worker.postMessage({ type: "http", id: m.id, status: r.status, headers: r.headers, body }, [body.buffer as ArrayBuffer]);
          },
          (err: unknown) => {
            if (settle) worker.postMessage({ type: "http", id: m.id, error: err instanceof Error ? err.message : String(err) });
          },
        );
        break;
      case "progress": if (settle) s.onProgress?.(m.fraction, m.message); break;
      case "preview": if (settle) s.onPreview(m.preview); break;
      case "asset": if (settle && s.onAsset) forwarded.push(s.onAsset(m.asset).then(() => true, () => false)); break;
      case "done": {
        const { payload, report, pageIDs } = m;
        void Promise.all(forwarded).then((ok) => {
          const failed = ok.filter((x) => !x).length;
          if (failed > 0) payload.notes.push(`${failed} attached file${failed === 1 ? "" : "s"} couldn't be saved (storage full or blocked) and will show as missing.`);
          finish(() => settle!.resolve({ payload, report, pageIDs }));
        });
        break;
      }
      case "error": finish(() => settle!.reject(new NotionImportError(m.message, m.report))); break;
    }
  });
  worker.postMessage({ type: "start", token: s.token, targets: s.targets, options: s.options ?? {}, ...(s.baseURL ? { baseURL: s.baseURL } : {}), ...(s.baseURL && s.requestsPerSecond !== undefined ? { requestsPerSecond: s.requestsPerSecond } : {}) });
  return { result, confirm: () => { if (settle) worker.postMessage({ type: "confirm" }); }, cancel: () => finish(() => settle!.reject(new ImportCancelledError())) };
}
