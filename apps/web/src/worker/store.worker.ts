/// <reference lib="webworker" />
// BSD-153: Dedicated Worker mit dem Store. SQLite-WASM auf OPFS (opfs-sahpool); geht das nicht (kein OPFS, privates
// Fenster, Datei schon in einem anderen Tab offen), läuft der Workspace im Speicher und der Status sagt es.
import { slots, workspaceFiles } from "../shell/localWorkspace.js";
import { openBlockedMessage, openWorkspace, SqliteHistoryStorage, SqliteYDocStorage, type SqlDatabase } from "@based/sync";
import { openWasmDatabase, preloadWasm, storageInUse, StorageNoAnswer, wasmReady } from "@based/sync/wasm";
import { IDBAssetStore } from "./assets.js";
import { answerWithin, bootSteps, NoAnswer } from "./bootSteps.js";
import { workspaceMode } from "./workspaceMode.js";
import { StoreHost } from "./host.js";
import { openOpfsAssets } from "./opfsAssets.js";
import { openOpfsModels } from "./opfsModels.js";
import type { Event, RequestMessage } from "./protocol.js";

declare const self: DedicatedWorkerGlobalScope;

// SQLite-WASM lädt und übersetzt schon, während der Tab die Startwerte für `init` zusammensucht.
preloadWasm();

const post = (e: Event) => self.postMessage(e);
// Schritte, die auf den Browser warten: dauert einer lange, erfährt es das Diagnose-Log (leader.ts).
const step = bootSteps((wait) => post({ type: "boot", wait }));
/** Zweiter Anlauf: der erste Worker kam nicht hoch und ist beendet (leader.ts). */
const again = self.name.endsWith(" again");
/**
 * Ein Schritt antwortet nicht. Beim ersten Mal hilft oft ein neuer Worker: darum bitten und stehen bleiben (leader.ts
 * beendet diesen hier). Beim zweiten Mal den Fehler weitergeben.
 */
function noAnswer(name: string, e: unknown): Promise<never> {
  if (again) return Promise.reject(e as Error);
  post({ type: "boot", wait: { step: name, state: "failed", ms: 0, detail: "no answer" }, restart: true });
  return new Promise<never>(() => undefined);
}
/** Mehr Geduld im zweiten Anlauf: eine nur langsame Platte soll nicht als Fehler enden. */
const patience = (ms: number) => (again ? ms * 4 : ms);

/** Dateien des Workspaces öffnen. Gehalten vom Worker einer Seite, die gerade endet, werden sie gleich frei. */
async function openFile(opfs: string) {
  await step("storage engine", answerWithin("storage engine", wasmReady(), patience(30_000)))
    .catch((e: unknown) => { if (e instanceof NoAnswer) return noAnswer("storage engine", e); throw e; });
  // Ohne Web Locks (alter Browser) kann ein zweiter Tab die Datei dauerhaft halten: dann nicht lange warten.
  const waitMs = self.navigator.locks ? 20_000 : 5000;
  return step("workspace files", openWasmDatabase({ opfs, waitMs, answerMs: patience(12_000) }))
    .catch((e: unknown) => { if (e instanceof StorageNoAnswer) return noAnswer("workspace files", e); throw e; });
}

/** Gibt es hier schon Workspace-Dateien? Dann ist „gerade nicht zu öffnen“ kein Grund, leer im Speicher zu beginnen. */
async function hasFiles(): Promise<boolean> {
  try {
    return await answerWithin("workspace files", (async () => {
      const dir = await (await self.navigator.storage.getDirectory()).getDirectoryHandle(".based-sahpool");
      return !(await (dir as unknown as { keys(): AsyncIterator<string> }).keys().next()).done;
    })(), 5000);
  } catch (e) {
    // Nur „gibt es nicht“ heißt leer. Lässt sich nicht nachsehen, können Daten da sein: dann nicht leer beginnen.
    return (e as { name?: unknown } | null)?.name !== "NotFoundError";
  }
}

const workerName = self.name.split(" ")[0];
const files = slots.map(workspaceFiles).find(f => f.channel === workerName);
const host = new StoreHost({
  post,
  online: () => self.navigator.onLine,
  ...(files ? { importedAssets: new IDBAssetStore(self.indexedDB, files.imports) } : {}),
  filesThere: hasFiles,
  // BSD-231: lokale Modelle im OPFS-Ordner `models` (geladen wird nur mit Einwilligung)
  openModels: () => openOpfsModels(),
  async open({ device, opfs, propertyRecords, lazy, syncURL }) {
    // BSD-30: nur einschalten, nie ausschalten – eine umgestellte Datei bleibt es (openWorkspace)
    // BSD-569: ohne Angabe entscheidet die Datei (neu und leer → neues Format); `false` hält ein neues Gerät an
    // einem noch nicht umgestellten Server im alten Format.
    if (opfs) {
      if (!files || files.database !== opfs) throw new Error("Workspace file does not match this window.");
      try {
        // Übernahme von einem geschlossenen Tab (tabs.ts): dessen Worker gibt die Datei erst kurz nach dem Lock frei.
        const db = await openFile(opfs);
        const newFile = db.all("SELECT 1 FROM sqlite_master LIMIT 1").length === 0;
        const storageWarnings: string[] = [];
        const opened = { ...openWorkspace(db, { device, ...await workspaceMode(db, syncURL, propertyRecords), lazy: lazy === true }), persistent: true, newFile, ...(await openHistory(storageWarnings, files.history)), ...(await openAssets(storageWarnings, files.assets)), ...(await openYDocs(storageWarnings, files.ydocs)) };
        return storageWarnings.length ? { ...opened, storageWarnings } : opened;
      } catch (e) {
        // Eine Datei aus einer neueren Version (oder eine, deren Umstellung scheiterte) wird nicht durch einen leeren
        // Workspace im Speicher ersetzt – das sähe aus wie Datenverlust und legte eine Willkommensseite an. Die Datei
        // bleibt unberührt; die App sagt, was zu tun ist („Based couldn't open your workspace“).
        const blocked = openBlockedMessage(e);
        if (blocked) throw new Error(blocked);
        // Dasselbe, wenn die Dateien da sind, aber gerade nicht zu öffnen: noch in Gebrauch, oder der Speicher schweigt.
        if (storageInUse(e) && self.navigator.locks && await hasFiles()) throw new Error("Your workspace is still in use by another Based window or by one that is closing. Close the other windows and reload this one. Your data is safe and unchanged.");
        // Antwortet SQLite selbst nicht, ginge auch der Workspace im Speicher nicht auf.
        if (e instanceof NoAnswer || (e instanceof StorageNoAnswer && await hasFiles())) throw new Error("The storage on this device isn't answering, so Based couldn't open your workspace. Quit Based (or the browser) and open it again. Your data is safe and unchanged.");
        const note = `Not saved on this device: ${e instanceof Error ? e.message : String(e)}`;
        const db = await openWasmDatabase();
        return { ...openWorkspace(db, { device, ...await workspaceMode(db, syncURL, propertyRecords) }), persistent: false, note };
      }
    }
    const db = await openWasmDatabase();
    return { ...openWorkspace(db, { device, ...await workspaceMode(db, syncURL, propertyRecords) }), persistent: false, note: "In memory only" };
  },
});

// BSD-330: Geht eine Nebendatei nicht dauerhaft auf, läuft sie im Speicher – aber nie still: `warnings` bekommt einen
// Satz, den Status, Einstellungen und ein Hinweis zeigen (vorher fielen history.sqlite/ydocs.sqlite unbemerkt zurück).
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);
/** Test-Haken (main.tsx, ?based-fail-store=…): diese Datei absichtlich nicht öffnen. */
const forced = (name: string) => self.name.replace(/ again$/, "") === `${workerName} fail-${name}`;

/** Legt die Tabellen einer neuen Datei in einem Zug an: jede Anweisung für sich kostet auf OPFS rund fünf fsync. */
function created<T>(db: SqlDatabase, make: (db: SqlDatabase) => T): T {
  db.exec("BEGIN");
  try {
    const made = make(db);
    db.exec("COMMIT");
    return made;
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* der ursprüngliche Fehler zählt */ }
    throw e;
  }
}

/** Versionsverlauf in history.sqlite neben dem Workspace (wie die Swift-App); geht das nicht, im Speicher. */
async function openHistory(warnings: string[], opfs: string) {
  try {
    if (forced("history")) throw new Error("forced by test");
    return { history: created(await openWasmDatabase({ opfs, answerMs: patience(12_000) }), (db) => new SqliteHistoryStorage(db)) };
  } catch (e) {
    warnings.push(`Version history is kept in memory only (history.sqlite: ${reason(e)}).`);
    return {};
  }
}

/** BSD-220: Y-Zustände in ydocs.sqlite neben dem Workspace (nie gesynct); geht das nicht, im Speicher. */
async function openYDocs(warnings: string[], opfs: string) {
  try {
    if (forced("ydocs")) throw new Error("forced by test");
    return { ydocs: new SqliteYDocStorage(await openWasmDatabase({ opfs, answerMs: patience(12_000) })) };
  } catch (e) {
    warnings.push(`Live editing state is kept in memory only (ydocs.sqlite: ${reason(e)}).`);
    return {};
  }
}

/** Dateien im OPFS-Ordner `assets/` (BSD-78); geht das nicht, im Speicher (bis zum Neuladen). */
async function openAssets(warnings: string[], opfs: string) {
  try {
    return { assets: await step("file storage", answerWithin("file storage", openOpfsAssets(opfs), patience(8000)))
      .catch((e: unknown) => { if (e instanceof NoAnswer) return noAnswer("file storage", e); throw e; }) };
  } catch (e) {
    warnings.push(`Files you add are kept in memory only (assets: ${reason(e)}).`);
    return {};
  }
}

// Nachrichten der Reihe nach: `init` ist asynchron, alles danach wartet darauf.
let queue: Promise<void> = Promise.resolve();
self.addEventListener("message", (e: MessageEvent<RequestMessage>) => {
  const msg = e.data;
  // Ein Fehler nach der Antwort (beim Melden der Änderungen) darf die Schlange nicht anhalten: Danach käme nichts mehr dran.
  queue = queue.then(() => host.handle(msg)).catch((e: unknown) => console.error("store worker:", e));
});
// Lebenszeichen: Skript geladen, Nachrichten kommen an (leader.ts startet sonst einen neuen Worker).
post({ type: "boot" });
self.addEventListener("online", () => void host.handle({ id: -1, type: "syncNow" }));
