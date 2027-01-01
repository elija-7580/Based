// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Mails überleben Neuladen, Absturz und Neustart: je Server und Entwurf eine Zeile in der IndexedDB dieses
// Geräts, Anhänge getrennt, damit beim Tippen nicht jedes Mal die Dateien neu geschrieben werden. Auf andere Geräte
// kommt ein Entwurf über „Save draft“ (Ordner Drafts im Postfach).
import { workspaceKey } from "../shell/localWorkspace.js";
import { call } from "../shell/account.js";
import type { MailDraft } from "./store.js";

/** Ein Sendeauftrag ohne bekanntes Ende: seine Kennung und der Stand des Entwurfs, für den sie gilt. */
/** `undo`: „Undo“ gedrückt, Antwort des Servers steht aus; danach fragt Based auch nach einem Neustart. */
export interface SendOrder { id: string; content: string; undo?: true }
export interface KeptDraft {
  draft: MailDraft;
  /** Das Schreibfeld war offen. */
  open: boolean;
  /** Steht hier, bevor etwas hinausgeht: nach dem Neuladen fragt derselbe Entwurf nach demselben Auftrag, statt noch einmal hinauszugehen. */
  order?: SendOrder | undefined;
}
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

/** `at`: wann geschrieben. Fehlt an Zeilen von früher; deren `id` nennt außerdem nur Server und Platz. */
type Row = { id: string; server: string; key: string; draft: MailDraft; open: boolean; order?: SendOrder; at?: number };
/** Je Entwurf eine Zeile, nicht je Platz: zwei Tabs beginnen beide an „new“ und überschrieben sich sonst (Astra E7-001). */
const rowID = (server: string, key: string, uid: string | undefined) => JSON.stringify(uid ? [server, key, uid] : [server, key]);

/** Gesperrter Speicher meldet sich schon beim Öffnen; alles andere (kein Platz, Fehler beim Schreiben) kann wieder gehen. */
const refused = (e: unknown) => (e instanceof DOMException && (e.name === "SecurityError" || e.name === "InvalidStateError") ? new DraftsSessionOnly(e.message) : e);

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let r: IDBOpenDBRequest;
    try { r = indexedDB.open(workspaceKey("based-mail-drafts"), 1); } catch (e) { reject(refused(e)); return; }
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

export function deviceDrafts(): DraftKeeper | undefined {
  if (typeof indexedDB === "undefined") return undefined;
  /** Zeilen, die dieses Fenster an einem Platz geladen oder geschrieben hat. Nur sie nimmt es weg, nie die eines anderen Tabs. */
  const own = new Map<string, Set<string>>();
  /** Zeilen, deren Anhänge dieses Fenster schon abgelegt weiß. */
  const filed = new Set<string>();
  const placeOf = (server: string, key: string) => {
    const place = JSON.stringify([server, key]), ids = own.get(place) ?? new Set<string>();
    own.set(place, ids);
    return ids;
  };
  /** Eine Zeile gehört zu genau einem Platz. */
  const settle = (server: string, key: string, id: string) => { for (const ids of own.values()) ids.delete(id); placeOf(server, key).add(id); };

  const putAll = (server: string, changes: readonly DraftChange[]) => {
    const written = new Set<string>(), gone = new Set<string>(), rows: { row: Row; attached: readonly File[] | undefined }[] = [];
    const at = Date.now();
    for (const { key, kept, files } of changes) {
      for (const id of placeOf(server, key)) gone.add(id);
      if (!kept) continue;
      const { files: all, ...draft } = kept.draft, id = rowID(server, key, draft.uid);
      written.add(id);
      rows.push({ row: { id, server, key, draft, open: kept.open, at, ...(kept.order ? { order: kept.order } : {}) }, attached: files ?? (filed.has(id) ? undefined : all ?? []) });
      settle(server, key, id);
      filed.add(id);
    }
    for (const id of gone) if (!written.has(id)) filed.delete(id);
    return run("readwrite", (drafts, files) => {
      for (const id of gone) if (!written.has(id)) { drafts.delete(id); files.delete(id); }
      for (const { row, attached } of rows) {
        drafts.put(row);
        if (attached?.length) files.put({ id: row.id, files: [...attached] });
        else if (attached) files.delete(row.id);
      }
      return () => undefined;
    });
  };

  return {
    load: (server) => run("readonly", (drafts, files) => {
      const rows = drafts.getAll() as IDBRequest<Row[]>;
      const kept = files.getAll() as IDBRequest<{ id: string; files: File[] }[]>;
      return () => {
        const attached = new Map(kept.result.map((f) => [f.id, f.files])), found: Record<string, KeptDraft> = {}, places = new Map<string, string>();
        // Der jüngste behält den Platz, ältere aus anderen Tabs warten daneben (dieselbe Form wie `asideKey`).
        for (const r of rows.result.filter((x) => x.server === server).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
          const uid = r.draft.uid, again = uid && places.get(uid);
          if (again) { settle(server, again, r.id); continue; }
          const key = found[r.key] ? `${r.key.split("\n")[0]!}\n${uid ?? r.id}` : r.key, files = attached.get(r.id);
          found[key] = { open: r.open, draft: files?.length ? { ...r.draft, files } : r.draft, ...(r.order ? { order: r.order } : {}) };
          if (uid) places.set(uid, key);
          settle(server, key, r.id);
          filed.add(r.id);
        }
        return found;
      };
    }),
    put: (server, key, kept, files) => putAll(server, [{ key, kept, files }]),
    putAll,
  };
}

/**
 * Wem die Entwürfe auf diesem Gerät gehören: Server und angemeldetes Konto. Ein Admin hat am selben Server ein eigenes
 * Konto und darf nicht sehen, was der Besitzer hier angefangen hat (und umgekehrt). Der Besitzer behält die Adresse des
 * Servers allein, wie bisher; das Token zählt nicht, es wechselt mit jeder Anmeldung. `undefined`: gerade nicht zu klären.
 */
export async function draftScope(server: { url: string; token: string }, keeper: DraftKeeper | undefined, request: typeof call = call): Promise<string | undefined> {
  if (!keeper) return undefined;
  try {
    const r = await request(server.url, "/members/v1/me", { token: server.token });
    if (!r.ok && r.status !== 404 && r.status !== 405) return undefined; // 404: älterer Server, dort gibt es nur den Besitzer
    const me = r.ok ? await r.json() as { role?: unknown; login?: unknown } : {};
    const scope = me.role === "admin" && typeof me.login === "string" ? server.url + "\n" + me.login.toLowerCase() : server.url;
    // Der Besitzer behält seinen Platz: ist nur der Vermerk nicht zu schreiben (Speicher voll oder gesperrt), bleiben seine Entwürfe trotzdem auf dem Gerät.
    await claim(keeper, server.url, scope).catch((e: unknown) => { if (scope !== server.url) throw e; });
    return scope;
  } catch { return undefined; }
}

const CLAIMED = workspaceKey("based.mail.draftOwner:");
/** Entwürfe von vor dieser Trennung gehören dem, der nach dem Update zuerst hier angemeldet ist: einmal umziehen, dann nie wieder. */
async function claim(keeper: DraftKeeper, url: string, scope: string) {
  if (localStorage.getItem(CLAIMED + url) !== null) return;
  if (scope !== url) for (const [key, kept] of Object.entries(await keeper.load(url))) {
    await keeper.put(scope, key, kept, kept.draft.files ?? []);
    await keeper.put(url, key, undefined);
  }
  localStorage.setItem(CLAIMED + url, "1");
}
