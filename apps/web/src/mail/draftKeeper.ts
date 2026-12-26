// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Mails überleben Neuladen, Absturz und Neustart: je Server und Entwurf eine Zeile in der IndexedDB dieses
// Geräts, Anhänge getrennt, damit beim Tippen nicht jedes Mal die Dateien neu geschrieben werden. Auf andere Geräte
// kommt ein Entwurf über „Save draft“ (Ordner Drafts im Postfach).
import type { MailDraft } from "./store.js";

export interface KeptDraft { draft: MailDraft; /** Das Schreibfeld war offen. */ open: boolean }
export interface DraftKeeper {
  load(server: string): Promise<Record<string, KeptDraft>>;
  /** `undefined` löscht; `files` nur angeben, wenn sich die Anhänge geändert haben. */
  put(server: string, key: string, kept: KeptDraft | undefined, files?: readonly File[]): Promise<void>;
  /** Mehrere auf einmal, alle oder keiner: ein Entwurf, der zur Seite geht, und der neue an seinem Platz. */
  putAll?(server: string, changes: readonly DraftChange[]): Promise<void>;
}
export interface DraftChange { key: string; kept: KeptDraft | undefined; files?: readonly File[] | undefined }

/** Dieses Gerät behält gerade gar nichts (privater Modus, gesperrter Speicher): Entwürfe gelten nur für die Sitzung. */
export class DraftsSessionOnly extends Error {}

type Row = { id: string; server: string; key: string; draft: MailDraft; open: boolean };
const rowID = (server: string, key: string) => JSON.stringify([server, key]);

/** Gesperrter Speicher meldet sich schon beim Öffnen; alles andere (kein Platz, Fehler beim Schreiben) kann wieder gehen. */
const refused = (e: unknown) => (e instanceof DOMException && (e.name === "SecurityError" || e.name === "InvalidStateError") ? new DraftsSessionOnly(e.message) : e);

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let r: IDBOpenDBRequest;
    try { r = indexedDB.open("based-mail-drafts", 1); } catch (e) { reject(refused(e)); return; }
    r.onupgradeneeded = () => {
      r.result.createObjectStore("drafts", { keyPath: "id" });
      r.result.createObjectStore("files", { keyPath: "id" });
    };
    r.onerror = () => reject(refused(r.error));
    r.onsuccess = () => resolve(r.result);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (drafts: IDBObjectStore, files: IDBObjectStore) => () => T): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["drafts", "files"], mode);
      let result: () => T;
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
      // Lässt sich etwas nicht ablegen, gilt auch das davor nicht.
      try { result = work(tx.objectStore("drafts"), tx.objectStore("files")); } catch (e) { reject(e); tx.abort(); }
    });
  } finally {
    db.close();
  }
}

const putAll = (server: string, changes: readonly DraftChange[]) => run("readwrite", (drafts, files) => {
  for (const { key, kept, files: attached } of changes) {
    const id = rowID(server, key);
    if (!kept) {
      drafts.delete(id);
      files.delete(id);
    } else {
      const { files: _, ...draft } = kept.draft;
      drafts.put({ id, server, key, draft, open: kept.open } satisfies Row);
      if (attached?.length) files.put({ id, files: [...attached] });
      else if (attached) files.delete(id);
    }
  }
  return () => undefined;
});

export const deviceDrafts = (): DraftKeeper | undefined => typeof indexedDB === "undefined" ? undefined : {
  load: (server) => run("readonly", (drafts, files) => {
    const rows = drafts.getAll() as IDBRequest<Row[]>;
    const kept = files.getAll() as IDBRequest<{ id: string; files: File[] }[]>;
    return () => {
      const attached = new Map(kept.result.map((f) => [f.id, f.files]));
      return Object.fromEntries(rows.result.filter((r) => r.server === server).map((r) => {
        const own = attached.get(r.id);
        return [r.key, { open: r.open, draft: own?.length ? { ...r.draft, files: own } : r.draft }];
      }));
    };
  }),
  put: (server, key, kept, files) => putAll(server, [{ key, kept, files }]),
  putAll,
};
