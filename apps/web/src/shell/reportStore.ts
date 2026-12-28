// BSD-319: Ablage der Fehlerberichte („Problem melden“). Ein Bündel ist ein Ordner mit `report.json` und, wenn gewählt,
// `screenshot.png`.
// - Mac-App (Tauri): ~/.config/based/reports/<id>/ – dort liest sie auch `based reports` (CLI), Nachtschicht und Fable.
// - Browser: IndexedDB „based-reports“ (kein Dateisystem); „Save as file…“ lädt das Bündel als eine JSON-Datei herunter.
import { parseBugBundle, summarizeBundle, type BugBundle, type BugBundleSummary } from "@based/core";
import { isTauri } from "../desktop.js";
import { idbMissing } from "./idbMissing.js";

export const REPORTS_DIR = ".config/based/reports";
/** BSD-632: Marke im Bericht-Ordner – noch nicht an Based gesendet. */
const OUTBOX = "outbox";

export interface SavedReport extends BugBundleSummary {
  /** Ort für Menschen (Pfad im Dateisystem oder „this browser“). */
  where: string;
  /** Der Ordner ist da, sein Inhalt lässt sich nicht lesen. */
  broken?: true;
}

export interface ReportStore {
  readonly kind: "files" | "browser";
  /** `send`: gleich in die Warteschlange, damit ein Neuladen vor dem ersten Versuch den Wunsch nicht verliert. */
  save(bundle: BugBundle, screenshot?: Blob, send?: boolean): Promise<SavedReport>;
  list(): Promise<SavedReport[]>;
  load(id: string): Promise<{ bundle: BugBundle; screenshot?: Blob } | undefined>;
  remove(id: string): Promise<void>;
  /** Finder öffnen (nur Mac-App). */
  reveal?(id: string): Promise<void>;
  /** BSD-632: Bericht in die Warteschlange für „Send to Based“ (an) oder heraus (aus). */
  queue(id: string, on: boolean): Promise<void>;
  /** BSD-632: IDs der Berichte, die noch gesendet werden sollen. */
  queued(): Promise<string[]>;
}

const sortNewest = (a: SavedReport[]) => a.sort((x, y) => y.createdAt.localeCompare(x.createdAt));
const safeID = (id: string) => {
  if (!/^[\w-]{1,80}$/.test(id)) throw new Error("Invalid report id");
  return id;
};

// MARK: Mac-App

async function fileStore(): Promise<ReportStore> {
  const fs = await import("@tauri-apps/plugin-fs");
  const { BaseDirectory, homeDir, join } = await import("@tauri-apps/api/path");
  const baseDir = BaseDirectory.Home;
  const home = await homeDir();
  const dir = (id: string) => `${REPORTS_DIR}/${safeID(id)}`;
  const where = async (id: string) => join(home, dir(id));
  return {
    kind: "files",
    async save(bundle, screenshot, send) {
      await fs.mkdir(dir(bundle.id), { baseDir, recursive: true });
      if (screenshot) await fs.writeFile(`${dir(bundle.id)}/screenshot.png`, new Uint8Array(await screenshot.arrayBuffer()), { baseDir });
      await fs.writeTextFile(`${dir(bundle.id)}/report.json`, JSON.stringify(bundle, null, 1), { baseDir });
      // Ging nur die Marke nicht, ist der Bericht trotzdem gesichert; das Senden merkt ihn noch einmal vor.
      if (send) await fs.writeTextFile(`${dir(bundle.id)}/${OUTBOX}`, "", { baseDir }).catch(() => undefined);
      return { ...summarizeBundle(bundle), where: await where(bundle.id) };
    },
    async list() {
      if (!(await fs.exists(REPORTS_DIR, { baseDir }))) return [];
      const out: SavedReport[] = [];
      for (const e of await fs.readDir(REPORTS_DIR, { baseDir })) {
        if (!e.isDirectory || !/^[\w-]{1,80}$/.test(e.name)) continue;
        try {
          const b = parseBugBundle(JSON.parse(await fs.readTextFile(`${dir(e.name)}/report.json`, { baseDir })));
          if (b) { out.push({ ...summarizeBundle(b), where: await where(e.name) }); continue; }
        } catch { /* halbes Bündel */ }
        // Zeigen statt verschweigen: Er lässt sich ansehen und löschen (Astra, E16-019).
        out.push({ id: e.name, createdAt: "", note: "", events: 0, issues: 0, screenshot: false, realText: false, where: await where(e.name), broken: true });
      }
      return sortNewest(out);
    },
    async load(id) {
      const b = parseBugBundle(JSON.parse(await fs.readTextFile(`${dir(id)}/report.json`, { baseDir })));
      if (!b) return undefined;
      let screenshot: Blob | undefined;
      if (b.screenshot) {
        try {
          screenshot = new Blob([await fs.readFile(`${dir(id)}/screenshot.png`, { baseDir })], { type: "image/png" });
        } catch { /* fehlt */ }
      }
      return { bundle: b, ...(screenshot ? { screenshot } : {}) };
    },
    async remove(id) {
      await fs.remove(dir(id), { baseDir, recursive: true });
    },
    async reveal(id) {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(await join(await where(id), "report.json"));
    },
    // BSD-632: Warteschlange = leere Datei `outbox` im Bericht-Ordner (bleibt beim Neustart, liest sich ohne App).
    async queue(id, on) {
      const marker = `${dir(id)}/${OUTBOX}`;
      if (on && !(await fs.exists(dir(id), { baseDir }))) return; // inzwischen gelöscht
      if (on) await fs.writeTextFile(marker, "", { baseDir });
      else if (await fs.exists(marker, { baseDir })) await fs.remove(marker, { baseDir });
    },
    async queued() {
      if (!(await fs.exists(REPORTS_DIR, { baseDir }))) return [];
      const out: string[] = [];
      for (const e of await fs.readDir(REPORTS_DIR, { baseDir })) {
        if (e.isDirectory && /^[\w-]{1,80}$/.test(e.name) && (await fs.exists(`${dir(e.name)}/${OUTBOX}`, { baseDir }))) out.push(e.name);
      }
      return out.sort();
    },
  };
}

// MARK: Browser

const DB = "based-reports", STORE = "reports";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

interface Row { id: string; bundle: BugBundle; screenshot?: Blob; /** BSD-632: noch zu senden. */ outbox?: true }

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      // A successful request can still be rolled back when WebKit navigates away.
      // Only advertise a report as saved/queued once the transaction has committed.
      const transaction = db.transaction(STORE, mode);
      const req = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(req.result);
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
      req.onerror = () => reject(req.error ?? new Error("IndexedDB error"));
    });
  } finally {
    db.close();
  }
}

function browserStore(): ReportStore {
  const where = "this browser";
  return {
    kind: "browser",
    async save(bundle, screenshot, send) {
      const row: Row = { id: bundle.id, bundle, ...(screenshot ? { screenshot } : {}), ...(send ? { outbox: true } : {}) };
      await tx("readwrite", (s) => s.put(row));
      return { ...summarizeBundle(bundle), where };
    },
    async list() {
      const rows = await tx<Row[]>("readonly", (s) => s.getAll() as IDBRequest<Row[]>);
      return sortNewest(rows.flatMap((r) => (parseBugBundle(r.bundle) ? [{ ...summarizeBundle(r.bundle), where }] : [])));
    },
    async load(id) {
      const r = await tx<Row | undefined>("readonly", (s) => s.get(safeID(id)) as IDBRequest<Row | undefined>);
      return r ? { bundle: r.bundle, ...(r.screenshot ? { screenshot: r.screenshot } : {}) } : undefined;
    },
    async remove(id) {
      await tx("readwrite", (s) => s.delete(safeID(id)));
    },
    async queue(id, on) {
      // Lesen und Schreiben in einem Zug: Ein Bericht, den ein anderes Fenster gerade löscht, kommt nicht wieder (Astra, E16-005).
      await tx<Row | undefined>("readwrite", (s) => {
        const read = s.get(safeID(id)) as IDBRequest<Row | undefined>;
        read.onsuccess = () => {
          if (!read.result) return;
          const { outbox: _old, ...rest } = read.result;
          s.put(on ? { ...rest, outbox: true } : rest);
        };
        return read;
      });
    },
    async queued() {
      if (await idbMissing(DB)) return [];
      const rows = await tx<Row[]>("readonly", (s) => s.getAll() as IDBRequest<Row[]>);
      return rows.filter((r) => r.outbox).map((r) => r.id).sort();
    },
  };
}

let store: Promise<ReportStore> | undefined;

/** Die Ablage dieser Hülle (einmal angelegt). */
export function reportStore(): Promise<ReportStore> {
  store ??= isTauri() ? fileStore().catch(() => browserStore()) : Promise.resolve(browserStore());
  return store;
}

// Liste beobachten (Einstellungen): nach Speichern und Löschen neu laden.
const listeners = new Set<() => void>();
export const onReportsChanged = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };
export const reportsChanged = () => { for (const l of listeners) l(); };

/** Ein Bündel als eine JSON-Datei (Bildschirmfoto als data:-URL darin) – zum Herunterladen im Browser. */
export async function bundleFile(bundle: BugBundle, screenshot?: Blob): Promise<Blob> {
  let png: string | undefined;
  if (screenshot) {
    png = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error ?? new Error("read failed"));
      r.readAsDataURL(screenshot);
    });
  }
  return new Blob([JSON.stringify({ ...bundle, ...(png ? { screenshotData: png } : {}) }, null, 1)], { type: "application/json" });
}
