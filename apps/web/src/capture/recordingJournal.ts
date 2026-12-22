// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Abnahme Runde 2 (22.12.2026): Eine Sprachaufnahme lag bis „Stop“ nur im Arbeitsspeicher. Wurde die App mitten in
// der Aufnahme beendet (Anruf, Akku, weggewischt, Absturz), war sie weg. Hier wird jedes Stück, das der
// MediaRecorder liefert (jede Sekunde), sofort in eine eigene IndexedDB auf dem Gerät geschrieben. Nach dem
// nächsten Start setzt `recoverRecordings` die Stücke wieder zusammen: die Aufnahme bis zum letzten gesicherten
// Stück. webm und fragmentiertes mp4 (Safari) bleiben abspielbar, wenn das Ende fehlt.
// Nur lokal, an den Geräteknoten gebunden; nichts davon gehört zum Workspace oder zum Sync. Gesichert wird nach
// bestem Können: ein Fehler der Datenbank darf die Aufnahme selbst nie stören.

const DB = "based-recording-journal-v1";
const lockName = (id: string) => "based-recording:" + id;

interface Meta { id: string; device: string; at: number; mime: string }
interface Chunk { id: string; seq: number; data: ArrayBuffer; seconds: number }
export interface RecoveredRecording { id: string; at: number; file: File; duration: number }

let opened: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("meta", { keyPath: "id" });
      req.result.createObjectStore("chunks", { keyPath: ["id", "seq"] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = undefined; reject(req.error ?? new Error("IndexedDB")); };
  }));
}

async function run<T>(mode: IDBTransactionMode, body: (meta: IDBObjectStore, chunks: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  const db = await database();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(["meta", "chunks"], mode);
    const req = body(tx.objectStore("meta"), tx.objectStore("chunks"));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB"));
  });
}

const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
const extension = (mime: string) => (mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm");

/** Aufnahmen, die in diesem Fenster gerade laufen (für Browser ohne Web Locks). */
const live = new Set<string>();

/**
 * Beginnt das Mitschreiben einer Aufnahme. `append` kehrt sofort zurück und schreibt der Reihe nach; `discard`
 * löscht alles, sobald die Aufnahme an anderer Stelle sicher ist (im Workspace oder vom Nutzer verworfen).
 * Ohne `device` (Gast) oder ohne IndexedDB wird nichts geschrieben.
 */
export function journalRecording(device: string | undefined, id: string, at: number) {
  const usable = !!device && typeof indexedDB !== "undefined";
  let seq = 0, started = false;
  let chain: Promise<unknown> = Promise.resolve();
  let release: (() => void) | undefined;
  if (usable) {
    live.add(id);
    // Solange die Aufnahme läuft, hält dieses Fenster eine Sperre: ein zweites Fenster stellt sie nicht „wieder her“.
    void navigator.locks?.request(lockName(id), () => new Promise<void>(resolve => { release = resolve; })).catch(() => undefined);
  }
  const done = () => { live.delete(id); release?.(); release = undefined; };
  return {
    append(data: Blob, seconds: number) {
      if (!usable || !data.size) return;
      const n = seq++;
      const mime = (data.type || "audio/webm").split(";")[0]!;
      chain = chain.then(async () => {
        const bytes = await data.arrayBuffer();
        await run("readwrite", (meta, chunks) => {
          if (!started) meta.put({ id, device: device!, at, mime } satisfies Meta);
          chunks.put({ id, seq: n, data: bytes, seconds } satisfies Chunk);
          return undefined;
        });
        started = true;
      }).catch(() => undefined);
    },
    /** Die Aufnahme ist zu Ende; die Stücke bleiben, bis `discardRecording` sie löscht. */
    async close() { await chain; done(); },
    async discard() { await chain; done(); await discardRecording(id); },
  };
}

export async function discardRecording(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await run("readwrite", (meta, chunks) => { meta.delete(id); chunks.delete(range(id)); return undefined; }).catch(() => undefined);
}

async function idle(id: string): Promise<boolean> {
  if (live.has(id)) return false;
  if (!navigator.locks) return true;
  return navigator.locks.request(lockName(id), { ifAvailable: true }, async lock => lock !== null);
}

/** Unterbrochene Aufnahmen dieses Geräts, älteste zuerst. Laufende Aufnahmen (auch anderer Fenster) fehlen. */
export async function recoverRecordings(device: string | undefined): Promise<RecoveredRecording[]> {
  if (!device || typeof indexedDB === "undefined") return [];
  const metas = (await run<Meta[]>("readonly", meta => meta.getAll() as IDBRequest<Meta[]>).catch(() => undefined)) ?? [];
  const out: RecoveredRecording[] = [];
  for (const m of metas.filter(m => m.device === device).sort((a, b) => a.at - b.at)) {
    if (!(await idle(m.id).catch(() => false))) continue;
    const chunks = (await run<Chunk[]>("readonly", (_, c) => c.getAll(range(m.id)) as IDBRequest<Chunk[]>).catch(() => undefined)) ?? [];
    const bytes = chunks.reduce((n, c) => n + c.data.byteLength, 0);
    if (!bytes) { await discardRecording(m.id); continue; }
    const stamp = new Date(m.at).toLocaleTimeString();
    const file = new File(chunks.map(c => c.data), "Voice note · " + stamp + "." + extension(m.mime), { type: m.mime, lastModified: m.at });
    out.push({ id: m.id, at: m.at, file, duration: Math.max(chunks[chunks.length - 1]!.seconds, 0.01) });
  }
  return out;
}
